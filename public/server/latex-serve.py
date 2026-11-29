# -*- coding: utf-8 -*-
"""
ZENTEX 本地 LaTeX 编译服务

用本机 MiKTeX 真实编译 .tex，返回 PDF 与编译日志，同时静态托管 public/ 目录，
让页面与接口同源（避开 file:// 下 fetch 被禁的问题）。

启动:
    python latex-serve.py            # 默认 127.0.0.1:8123
    python latex-serve.py 9000

接口:
    GET  /api/env                 引擎与 tex2word 可用性、MiKTeX 版本
    POST /api/compile             {tex, engine, passes, mainfile, format, docx_zh}
    GET  /pdf?key=<key>           取编译产物 PDF
    GET  /docx?key=<key>          取转换产物 DOCX
"""

import os
import re
import io
import sys
import json
import time
import uuid
import shutil
import threading
import subprocess
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, urlsplit, parse_qs

_SERVER_DIR = os.path.dirname(os.path.abspath(__file__))
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

from tex2word_adapter import (
    convert_command,
    process_environment,
    read_report,
    resolve_runtime,
    runtime_info,
    validate_command,
    validate_external_root,
)

try:  # Desktop shell only; absent on the public website.
    import omm_shared  # type: ignore
    import omm_share  # type: ignore
except Exception:  # pragma: no cover
    omm_shared = None  # type: ignore
    omm_share = None  # type: ignore

ROOT = os.environ.get("OMM_PLUGIN_ROOT") or os.path.dirname(os.path.abspath(__file__))
if not os.environ.get("OMM_PLUGIN_ROOT"):
    _SOURCE_ROOT = os.path.dirname(os.path.abspath(__file__))
    if os.path.isfile(os.path.join(os.path.dirname(_SOURCE_ROOT), "omm-latex.html")):
        ROOT = os.path.dirname(_SOURCE_ROOT)
# 编译工作目录可通过环境变量覆盖。源码树位于 D/E/F 盘时默认放在项目 build 下，
# 避免把源码、DOCX 与 PyInstaller helper 的临时解包目录写到 C 盘。
def _default_build_dir():
    configured = os.environ.get("OMM_LATEX_BUILD_DIR")
    if configured:
        return os.path.normpath(configured)
    shared = os.environ.get("OMM_SHARED_DIR") or os.environ.get("OMM_DATA_DIR")
    if shared:
        return os.path.join(shared, "latex-build")
    exe_drive = os.path.splitdrive(sys.executable)[0].upper()
    if exe_drive in ("D:", "E:", "F:"):
        return os.path.join(os.path.dirname(sys.executable), "OMM-LaTeX", "work")
    drive = os.path.splitdrive(ROOT)[0].upper()
    if drive in ("D:", "E:", "F:"):
        return os.path.join(ROOT, "build", "latex-build")
    return os.path.join(tempfile.gettempdir(), "zentex-build")


BUILD_DIR = _default_build_dir()

_ENGINE_EXT = ".exe" if os.name == "nt" else ""
ENGINE_FILES = {
    "xelatex": "xelatex" + _ENGINE_EXT,
    "pdflatex": "pdflatex" + _ENGINE_EXT,
    "lualatex": "lualatex" + _ENGINE_EXT,
}

# 自动探测的 TeX 安装目录（用户可在前端设置里覆盖并持久化）
if os.name == "nt":
    DEFAULT_MIKTEX_BINS = [
        r"D:\MiKTeX\miktex\bin\x64",
        r"C:\Program Files\MiKTeX\miktex\bin\x64",
        r"C:\Program Files\MiKTeX 2.9\miktex\bin\x64",
        os.path.expandvars(r"%LOCALAPPDATA%\Programs\MiKTeX\miktex\bin\x64"),
        os.path.expandvars(r"%ProgramFiles%\MiKTeX\miktex\bin\x64"),
    ]
else:
    # macOS: MacTeX installs the stable symlink at /Library/TeX/texbin.
    DEFAULT_MIKTEX_BINS = [
        "/Library/TeX/texbin",
        "/usr/local/texlive/2026/bin/universal-darwin",
        "/usr/local/texlive/2025/bin/universal-darwin",
        "/usr/local/texlive/2024/bin/universal-darwin",
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ]


def config_dir():
    """Shared, writable folder for user settings (survives EXE rebuilds)."""
    for key in ("OMM_SHARED_DIR", "OMM_DATA_DIR"):
        value = os.environ.get(key)
        if value:
            return value
    return os.path.join(os.path.expanduser("~"), ".omm-zen")


def config_path():
    return os.path.join(config_dir(), "miktex.json")


def load_config():
    try:
        with open(config_path(), "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_config(**updates):
    path = config_path()
    data = load_config()
    data.update(updates)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)
    return data


def valid_miktex_bin(path):
    if not path or not os.path.isdir(path):
        return False
    return any(os.path.isfile(os.path.join(path, exe)) for exe in ENGINE_FILES.values())


def miktex_bin():
    """Configured path first, then env var, then common install locations."""
    candidates = [load_config().get("miktex_bin"), os.environ.get("MIKTEX_BIN")]
    candidates += DEFAULT_MIKTEX_BINS
    for candidate in candidates:
        if valid_miktex_bin(candidate):
            return os.path.normpath(candidate)
    for name in ENGINE_FILES.values():
        found = shutil.which(name)
        if found:
            return os.path.dirname(found)
    return ""


def tex2word_runtime():
    return resolve_runtime(load_config().get("tex2word_root", ""), ROOT)


# 编译超时（秒）。首次编译时 MiKTeX 可能要联网装宏包，给足时间。
COMPILE_TIMEOUT = 300

# 串行化编译：MiKTeX 的包数据库不适合并发写
_compile_lock = threading.Lock()
_builds = {}          # key -> {"pdf": path, "ts": time, "tex": str}
_keep_builds = 24

# 当前正在运行的 MiKTeX 进程。单个服务只允许一个编译任务，取消接口可以从
# 另一个 HTTP 线程直接终止它，不必等待 /api/compile 自己释放编译锁。
_compile_state_lock = threading.Lock()
_active_job = None
_active_proc = None
_active_cancel = None


# ----------------------------------------------------------------- 工具
def log_line(msg):
    try:
        with open(os.path.join(ROOT, "latex-serve.log"), "a", encoding="utf-8") as f:
            f.write("%s  %s\n" % (time.strftime("%H:%M:%S"), msg))
    except Exception:
        pass


def engine_path(name):
    f = ENGINE_FILES.get(name)
    if not f:
        return None
    b = miktex_bin()
    if b:
        p = os.path.join(b, f)
        if os.path.isfile(p):
            return p
    return shutil.which(f) or None


def miktex_version():
    exe = engine_path("xelatex")
    if not exe:
        return ""
    try:
        r = subprocess.run(
            [exe, "--version"],
            capture_output=True,
            timeout=25,
            creationflags=0x08000000 if os.name == "nt" else 0,
        )
        txt = (r.stdout or b"").decode("utf-8", "replace")
        m = re.search(r"MiKTeX\s+([0-9.]+)", txt)
        if m:
            return m.group(1)
        return txt.splitlines()[0].strip() if txt else ""
    except Exception:
        return ""


def _level(msg):
    low = str(msg or '').lower()
    return 'warning' if 'warning' in low else 'error'


def _source_line_for_macro(tex, macro, around_line=0):
    """回溯结构性 TeX 错误对应的命令起始行。"""
    if not tex or not macro:
        return 0
    lines = str(tex).splitlines()
    try:
        pattern = re.compile(r'(?<![A-Za-z@])' + re.escape(macro) + r'(?![A-Za-z@])')
    except re.error:
        return 0
    limit = len(lines) if not around_line else min(len(lines), max(1, int(around_line)))
    for idx in range(limit - 1, -1, -1):
        if pattern.search(lines[idx]):
            return idx + 1
    return 0


def _infer_structural_error_line(msg, tex, reported_line):
    """将 TeX 的发现位置修正为更适合编辑器定位的实际问题起始行。"""
    msg = str(msg or '')
    line_no = int(reported_line or 0)

    # 典型：Paragraph ended before \\author was complete.
    # TeX 是在空段落处发现参数未闭合，真正需要修改的是 \\author{...} 的起始行。
    m = re.search(r'Paragraph ended before\s+(\\[A-Za-z@]+)\s+was complete', msg, re.I)
    if m:
        inferred = _source_line_for_macro(tex, m.group(1), line_no)
        if inferred:
            return inferred

    # 典型：Runaway argument? / while scanning use of \\foo
    m = re.search(r'while scanning use of\s*(\\[A-Za-z@]+)', msg, re.I)
    if m:
        inferred = _source_line_for_macro(tex, m.group(1), line_no)
        if inferred:
            return inferred

    # 没有宏名时，对“缺少右大括号/Runaway argument”做轻量向前回溯。
    if re.search(r'Missing\s+}\s+inserted|forgotten\s+a\s+[`\"]}\'|Runaway argument', msg, re.I):
        lines = str(tex or '').splitlines()
        end = min(len(lines), line_no if line_no > 0 else len(lines))
        balance = 0
        candidate = 0
        for idx in range(end - 1, -1, -1):
            code = lines[idx].split('%', 1)[0]
            balance += code.count('}') - code.count('{')
            if '{' in code:
                candidate = idx + 1
            if balance < 0:
                break
        if candidate:
            return candidate

    return line_no


def extract_errors(log, mainfile, tex=''):
    """从 MiKTeX 日志提取错误/警告，并定位到真正需要修改的源码行。"""
    out = []
    seen = set()
    pending = None
    lines = str(log or '').splitlines()

    def push(file_name, line_no, msg, level='error'):
        msg = str(msg or '').strip()
        if not msg:
            return None
        line_no = _infer_structural_error_line(msg, tex, line_no)
        key = (str(file_name or mainfile), line_no, msg, level)
        if key in seen:
            return None
        seen.add(key)
        item = {
            'file': str(file_name or mainfile),
            'line': line_no,
            'msg': msg,
            'level': level,
        }
        out.append(item)
        return item

    for raw in lines:
        s = raw.strip()

        # 典型 -file-line-error：./main.tex:23: Undefined control sequence.
        m = re.match(r'^\.?/?([^:\s]+\.(?:tex|sty|cls|def|cfg|clo)):(\d+):\s*(.+)$', s)
        if m:
            pending = push(m.group(1), int(m.group(2)), m.group(3), _level(m.group(3)))
            continue

        # Package / Class warning：... on input line 42.
        wm = re.match(
            r'^(?:Package|Class)\s+.*?Warning:\s*(.+?)\s+on input line\s+(\d+)\.?\s*$',
            s,
            re.I,
        )
        if wm:
            pending = push(mainfile, int(wm.group(2)), wm.group(1), 'warning')
            continue

        # TeX 错误正文。
        if s.startswith('!'):
            msg = s[1:].strip()
            if msg:
                pending = push(mainfile, 0, msg, _level(msg))
            continue

        # TeX 常在 ! 之后另起一行给出 l.N 诊断位置。
        lm = re.match(r'^l\.(\d+)\s*(.*)$', s, re.I)
        if lm and pending is not None:
            reported = int(lm.group(1))
            pending['line'] = _infer_structural_error_line(
                pending.get('msg', ''), tex, reported
            )
            continue

        # 其他常见位置提示。
        pm = re.search(r'\b(?:on input line|at line)\s+(\d+)\b', s, re.I)
        if pm and pending is not None:
            reported = int(pm.group(1))
            pending['line'] = _infer_structural_error_line(
                pending.get('msg', ''), tex, reported
            )

    return out[:40]

def prune_builds():
    """清掉超出保留数的旧构建，顺带清掉上次运行遗留的孤儿目录（每次只清少量）。"""
    for k in sorted(_builds, key=lambda x: _builds[x]["ts"])[: max(0, len(_builds) - _keep_builds)]:
        rec = _builds.pop(k, None)
        if not rec:
            continue
        d = rec.get("dir") or os.path.dirname(rec.get("pdf") or rec.get("docx") or "")
        if not d:
            continue
        try:
            inside = os.path.commonpath([os.path.abspath(d), os.path.abspath(BUILD_DIR)]) == os.path.abspath(BUILD_DIR)
        except ValueError:
            inside = False
        if inside:
            shutil.rmtree(d, ignore_errors=True)
    # 孤儿目录：不在内存索引里的一律是上次运行留下的
    try:
        live = set(rec["dir"] for rec in _builds.values())
        stale = []
        for n in os.listdir(BUILD_DIR):
            p = os.path.join(BUILD_DIR, n)
            if p in live or not os.path.isdir(p):
                continue
            try:
                stale.append((os.path.getmtime(p), p))
            except OSError:
                pass
        stale.sort()
        for _, p in stale[:2]:
            shutil.rmtree(p, ignore_errors=True)
    except Exception:
        pass


# ----------------------------------------------------------------- 编译
def _window_flags():
    return 0x08000000 if os.name == "nt" else 0


def _terminate_process(proc):
    if not proc:
        return
    try:
        if proc.poll() is not None:
            return
        if os.name == "nt":
            # MiKTeX 偶尔会再启动子进程；/T 确保整棵进程树一起结束。
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                creationflags=_window_flags(),
            )
        else:
            proc.kill()
    except Exception as e:
        log_line("CANCEL-KILL %r" % (e,))


def _register_compile_job(job_id, cancel_event):
    global _active_job, _active_proc, _active_cancel
    with _compile_state_lock:
        _active_job = job_id
        _active_proc = None
        _active_cancel = cancel_event


def _set_active_process(job_id, proc):
    global _active_proc
    terminate = False
    with _compile_state_lock:
        if _active_job != job_id:
            return
        _active_proc = proc
        if _active_cancel is None or _active_cancel.is_set():
            terminate = True
    if terminate:
        _terminate_process(proc)


def _clear_active_process(job_id, proc=None):
    global _active_proc
    with _compile_state_lock:
        if _active_job == job_id and (proc is None or _active_proc is proc):
            _active_proc = None


def _clear_compile_job(job_id):
    global _active_job, _active_proc, _active_cancel
    with _compile_state_lock:
        if _active_job == job_id:
            _active_job = None
            _active_proc = None
            _active_cancel = None


def cancel_active_compile(wait=True, timeout=15.0):
    with _compile_state_lock:
        job_id = _active_job
        proc = _active_proc
        cancel_event = _active_cancel
        if not job_id or cancel_event is None:
            return False
        cancel_event.set()

    # 先同步终止当前 MiKTeX 进程；compile_tex 会随后从 run_pass 返回并清理工作目录。
    if proc is not None:
        _terminate_process(proc)
    log_line("CANCEL %s" % job_id)

    # 关键：/api/cancel 不能在旧编译线程尚未彻底退出时立即返回。
    # 否则前端收到“取消成功”后马上发起新 /api/compile，新请求会撞上编译锁并得到 409。
    if wait:
        deadline = time.time() + max(0.0, float(timeout))
        while time.time() < deadline:
            if not is_compile_active():
                break
            time.sleep(0.03)
    return True


def is_compile_active():
    with _compile_state_lock:
        return bool(_active_job)


def run_command(args, work, timeout=COMPILE_TIMEOUT, job_id=None, cancel_event=None, env=None):
    """Run one compiler/converter process under the shared cancellation registry."""
    env = dict(env or os.environ)
    t0 = time.time()
    proc = None
    try:
        if cancel_event is not None and cancel_event.is_set():
            return 130, "! 任务已中止\n", time.time() - t0, True

        proc = subprocess.Popen(
            args,
            cwd=work,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            creationflags=_window_flags(),
        )
        if job_id is not None:
            _set_active_process(job_id, proc)

        try:
            stdout, stderr = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            _terminate_process(proc)
            stdout, stderr = proc.communicate(timeout=10)
            out = (stdout or b"").decode("utf-8", "replace")
            err = (stderr or b"").decode("utf-8", "replace")
            return 124, out + ("\n" + err if err.strip() else "") + "\n! 任务超时（%d 秒）\n" % timeout, time.time() - t0, False

        out = (stdout or b"").decode("utf-8", "replace")
        err = (stderr or b"").decode("utf-8", "replace")
        cancelled = bool(cancel_event is not None and cancel_event.is_set())
        if cancelled:
            return 130, out + ("\n" + err if err.strip() else "") + "\n! 任务已中止\n", time.time() - t0, True
        return proc.returncode, out + ("\n" + err if err.strip() else ""), time.time() - t0, False
    except Exception as e:
        if cancel_event is not None and cancel_event.is_set():
            return 130, "! 任务已中止\n", time.time() - t0, True
        return 125, "! 无法启动任务：%r\n" % (e,), time.time() - t0, False
    finally:
        _clear_active_process(job_id, proc)


def run_pass(exe, work, mainfile, timeout=COMPILE_TIMEOUT, job_id=None, cancel_event=None):
    args = [
        exe,
        "-interaction=nonstopmode",
        "-file-line-error",
        # 禁止 \write18 执行 shell 命令：与 mdforge/compiler.py 保持一致。
        # 即使本机 MiKTeX 开启了 shell escape，也可避免恶意 .tex 触发命令执行。
        "-no-shell-escape",
        mainfile,
    ]
    env = dict(os.environ)
    bin_dir = miktex_bin()
    if bin_dir:
        env["PATH"] = bin_dir + os.pathsep + env.get("PATH", "")
    env["MIKTEX_AUTOINSTALL"] = "1"     # 缺宏包时自动安装
    env["max_print_line"] = "1000"
    return run_command(args, work, timeout, job_id, cancel_event, env)


def _cancelled_result(logs, started, message="任务已中止"):
    return {
        "ok": False,
        "cancelled": True,
        "status": "cancelled",
        "ms": int((time.time() - started) * 1000),
        "log": "\n".join(logs)[-60000:],
        "errors": [],
        "error": message,
    }


def _pdf_stage(tex, engine, passes, mainfile, work, key, cancel_event):
    exe = engine_path(engine)
    if not exe:
        return {"ok": False, "error": "找不到 %s，请确认 MiKTeX 安装路径" % engine, "log": "", "errors": []}

    pdf_name = os.path.splitext(mainfile)[0] + ".pdf"
    log_name = os.path.splitext(mainfile)[0] + ".log"
    logs = []
    codes = []
    started = time.time()
    for i in range(passes):
        if cancel_event.is_set():
            return _cancelled_result(logs, started, "PDF 编译已中止")
        code, out, _, cancelled = run_pass(
            exe, work, mainfile, job_id=key, cancel_event=cancel_event
        )
        codes.append(code)
        logs.append("===== 第 %d 遍 (%s) =====\n%s" % (i + 1, engine, out))
        if cancelled or cancel_event.is_set():
            return _cancelled_result(logs, started, "PDF 编译已中止")

    if cancel_event.is_set():
        return _cancelled_result(logs, started, "PDF 编译已中止")
    logtxt = "\n".join(logs)
    mainlog = os.path.join(work, log_name)
    if os.path.isfile(mainlog):
        try:
            with open(mainlog, "r", encoding="utf-8", errors="replace") as f:
                ml = f.read()
            if len(ml.strip()) > len(logtxt.strip()):
                logtxt = ml
        except Exception:
            pass

    pdf_src = os.path.join(work, pdf_name)
    if not os.path.isfile(pdf_src):
        errs = extract_errors(logtxt, mainfile, tex)
        if not errs:
            errs = [{
                "file": mainfile,
                "line": 0,
                "msg": "编译器没有生成 %s；请查看完整日志。" % pdf_name,
                "level": "error",
            }]
        return {
            "ok": False,
            "error": "编译未产出 PDF（退出码：%s）" % (codes[-1] if codes else "未知"),
            "log": logtxt[-60000:],
            "errors": errs,
            "exitCode": codes[-1] if codes else None,
        }

    with open(pdf_src, "rb") as f:
        head = f.read(5)
    if not head.startswith(b"%PDF"):
        return {
            "ok": False,
            "error": "输出不是有效的 PDF",
            "log": logtxt[-60000:],
            "errors": extract_errors(logtxt, mainfile, tex),
            "exitCode": codes[-1] if codes else None,
        }

    pages = 0
    m = re.search(r"Output written on [^\n]*?\((\d+) pages?", logtxt)
    if m:
        pages = int(m.group(1))
    return {
        "ok": True,
        "pdf": pdf_src,
        "size": os.path.getsize(pdf_src),
        "pages": pages,
        "log": logtxt[-60000:],
        "errors": extract_errors(logtxt, mainfile, tex),
        "exitCode": codes[-1] if codes else None,
    }


def _docx_stage(mainfile, work, key, cancel_event, zh=True):
    runtime, runtime_error = tex2word_runtime()
    if not runtime:
        return {"ok": False, "error": runtime_error, "log": "", "errors": []}

    input_path = os.path.join(work, mainfile)
    output_path = os.path.join(work, os.path.splitext(mainfile)[0] + ".docx")
    report_path = os.path.join(work, "tex2word-report.json")
    logs = []
    started = time.time()
    command = convert_command(runtime, input_path, output_path, report_path, zh, True)
    env = process_environment(runtime, work, miktex_bin())
    code, out, _, cancelled = run_command(
        command, work, COMPILE_TIMEOUT, key, cancel_event, env
    )
    logs.append("===== tex2word (%s) =====\n%s" % (runtime.kind, out))
    if cancelled or cancel_event.is_set():
        return _cancelled_result(logs, started, "DOCX 转换已中止")
    if code != 0 or not os.path.isfile(output_path):
        detail = out.strip() or "tex2word 未生成 DOCX（退出码：%s）" % code
        return {
            "ok": False,
            "error": "DOCX 转换失败：%s" % detail,
            "log": "\n".join(logs)[-60000:],
            "errors": [{"file": mainfile, "line": 0, "msg": detail, "level": "error", "stage": "docx"}],
        }

    validation_log = []
    vcode, vout, _, vcancelled = run_command(
        validate_command(runtime, output_path), work, 60, key, cancel_event, env
    )
    validation_log.append("===== tex2word validate =====\n%s" % vout)
    logs.extend(validation_log)
    if vcancelled or cancel_event.is_set():
        return _cancelled_result(logs, started, "DOCX 校验已中止")
    if vcode != 0:
        detail = vout.strip() or "DOCX OOXML 校验失败"
        return {
            "ok": False,
            "error": "DOCX 校验失败：%s" % detail,
            "log": "\n".join(logs)[-60000:],
            "errors": [{"file": mainfile, "line": 0, "msg": detail, "level": "error", "stage": "docx"}],
        }

    errors = []
    for entry in read_report(report_path):
        severity = str(entry.get("severity") or "warning")
        if severity not in ("warning", "error"):
            continue
        errors.append({
            "file": mainfile,
            "line": 0,
            "msg": "[%s] %s" % (entry.get("construct") or "tex2word", entry.get("message") or ""),
            "level": severity,
            "stage": "docx",
        })
    return {
        "ok": True,
        "docx": output_path,
        "size": os.path.getsize(output_path),
        "log": "\n".join(logs)[-60000:],
        "errors": errors,
    }


def compile_document(tex, engine="xelatex", passes=2, mainfile="main.tex", format="pdf", docx_zh=True):
    format = str(format or "pdf").lower()
    if format not in ("pdf", "docx", "both"):
        format = "pdf"
    try:
        n_passes = max(1, min(4, int(passes or 1)))
    except (TypeError, ValueError):
        n_passes = 2
    mainfile = os.path.basename(str(mainfile or "main.tex"))
    if not mainfile.lower().endswith(".tex"):
        mainfile = "main.tex"

    os.makedirs(BUILD_DIR, exist_ok=True)
    key = uuid.uuid4().hex[:12]
    work = os.path.join(BUILD_DIR, key)
    os.makedirs(work, exist_ok=True)
    cancel_event = threading.Event()
    _register_compile_job(key, cancel_event)
    logs = []
    errors = []
    started = time.time()

    try:
        with open(os.path.join(work, mainfile), "w", encoding="utf-8") as f:
            f.write(str(tex or ""))

        want_pdf = format in ("pdf", "both")
        want_docx = format in ("docx", "both")
        pdf_result = None
        docx_result = None
        if want_pdf:
            pdf_result = _pdf_stage(tex, engine, n_passes, mainfile, work, key, cancel_event)
            logs.append(pdf_result.get("log") or "")
            errors.extend(pdf_result.get("errors") or [])
            if pdf_result.get("cancelled"):
                return _cancelled_result(logs, started, "PDF 编译已中止")
        if want_docx:
            docx_result = _docx_stage(mainfile, work, key, cancel_event, bool(docx_zh))
            logs.append(docx_result.get("log") or "")
            errors.extend(docx_result.get("errors") or [])
            if docx_result.get("cancelled"):
                return _cancelled_result(logs, started, "DOCX 转换已中止")

        pdf_ok = bool(pdf_result and pdf_result.get("ok"))
        docx_ok = bool(docx_result and docx_result.get("ok"))
        outputs = {"pdf": pdf_ok, "docx": docx_ok}
        if not pdf_ok and not docx_ok:
            details = []
            if want_pdf:
                details.append(pdf_result.get("error") or "PDF 编译失败")
            if want_docx:
                details.append(docx_result.get("error") or "DOCX 转换失败")
            error = "；".join(details)
            log_line("FAIL %s format=%s %s" % (key, format, error))
            return {
                "ok": False,
                "partial": False,
                "status": "error",
                "ms": int((time.time() - started) * 1000),
                "log": "\n".join(logs)[-60000:],
                "errors": errors,
                "error": error,
                "outputs": outputs,
            }

        pdf_path = pdf_result.get("pdf") if pdf_ok else None
        docx_path = docx_result.get("docx") if docx_ok else None
        _builds[key] = {
            "pdf": pdf_path,
            "docx": docx_path,
            "ts": time.time(),
            "tex": tex,
            "dir": work,
        }
        prune_builds()
        all_ok = (not want_pdf or pdf_ok) and (not want_docx or docx_ok)
        elapsed = int((time.time() - started) * 1000)
        pages = int((pdf_result or {}).get("pages") or 0)
        size = int((pdf_result or {}).get("size") or (docx_result or {}).get("size") or 0)
        log_line("OK   %s format=%s pdf=%s docx=%s %dms" % (key, format, pdf_ok, docx_ok, elapsed))
        return {
            "ok": all_ok,
            "partial": not all_ok,
            "status": "success" if all_ok else "partial",
            "key": key,
            "outputs": outputs,
            "ms": elapsed,
            "size": size,
            "pages": pages,
            "log": "\n".join(logs)[-60000:],
            "errors": errors,
            "error": "" if all_ok else "；".join(
                [item for item in [
                    None if pdf_ok or not want_pdf else (pdf_result or {}).get("error"),
                    None if docx_ok or not want_docx else (docx_result or {}).get("error"),
                ] if item]
            ),
            "engine": engine,
            "miktex": miktex_version(),
        }
    except Exception as e:
        elapsed = int((time.time() - started) * 1000)
        detail = "编译异常：%s" % (e,)
        log_line("FAIL %s %r" % (key, e))
        return {
            "ok": False,
            "partial": False,
            "status": "error",
            "ms": elapsed,
            "log": "\n".join(logs)[-60000:],
            "errors": [{"file": mainfile, "line": 0, "msg": detail, "level": "error"}],
            "error": detail,
            "outputs": {"pdf": False, "docx": False},
        }
    finally:
        if key not in _builds:
            shutil.rmtree(work, ignore_errors=True)
        _clear_compile_job(key)


# ----------------------------------------------------------------- HTTP
# 本机服务不应被任意网站跨域调用：否则恶意页面可提交 .tex（\input 读取本机文件）
# 并通过 CORS 读回 PDF、或调用 /__omm/fs/* 读写本地文件。只允许已知来源。
_ALLOWED_ORIGINS = {
    "https://xingye-blog.xyz",
    "https://my-blog-eight-dun.vercel.app",
}
for _entry in os.environ.get("OMM_LATEX_ALLOWED_ORIGINS", "").split(","):
    _entry = _entry.strip().rstrip("/")
    if _entry:
        _ALLOWED_ORIGINS.add(_entry)


def _origin_allowed(origin):
    """Origin 层面是否允许“处理”请求（决定是否进入路由，不是是否回显 CORS）。

    放行本机 loopback 来源与显式白名单来源；非浏览器客户端（无 Origin）也放行。
    ``null`` 是沙箱 iframe / file:// 的 opaque origin，一律拒绝。
    """
    if not origin:
        return True
    if origin == "null":
        return False
    try:
        parsed = urlparse(origin)
    except Exception:
        return False
    host = (parsed.hostname or "").lower()
    if host in ("127.0.0.1", "localhost", "::1"):
        return True
    return origin.rstrip("/") in _ALLOWED_ORIGINS


def _cors_reflect_allowed(origin):
    """仅对显式登记的来源回显 CORS 头。

    关键区别：loopback 来源可以“调用”本机服务，但绝不能因此获得跨域读取响应的
    权限。否则任意本机页面（含导入的插件，跑在别的 loopback 端口）都能 fetch
    ``/__omm/fs/ai-config`` 并读回完整 API 密钥。云端 LaTeX 页的来源是
    ``_ALLOWED_ORIGINS`` 里登记的域名，照常回显；桌面同源页根本不需要 CORS 头。
    """
    origin = (origin or "").strip()
    if not origin or origin == "null":
        return False
    return origin.rstrip("/") in _ALLOWED_ORIGINS


def _host_allowed(header_value):
    # 用 urlsplit 解析，正确处理 [::1]:8123 这类 IPv6 Host 头。
    try:
        host = (urlsplit("//" + (header_value or "").strip()).hostname or "").lower()
    except Exception:
        host = ""
    return host in ("127.0.0.1", "localhost", "::1")


class Handler(SimpleHTTPRequestHandler):
    server_version = "ZentexServe/1.0"
    app_id = "latex"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        pass

    # ---------- 响应助手 ----------
    def _cors(self):
        """仅对显式白名单来源回显 CORS 头，绝不使用通配符 `*`。"""
        origin = (self.headers.get("Origin") or "").strip()
        if not _cors_reflect_allowed(origin):
            return
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "600")
        # 浏览器本地网络访问（LNA）：公网页面访问 loopback 服务时可能经过权限检查
        if (self.headers.get("Access-Control-Request-Private-Network") or "").lower() == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")

    def _request_allowed(self):
        """拦截 DNS 重绑定与跨站请求（含不带 Origin 的简单 GET）。"""
        if not _host_allowed(self.headers.get("Host")):
            return False
        origin = (self.headers.get("Origin") or "").strip()
        site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        # 浏览器简单跨站 GET（<img>/<link>）不发 Origin，但会带
        # Sec-Fetch-Site: cross-site。白名单来源（云端 LaTeX 页）的跨域
        # fetch 虽也是 cross-site，但凭登记的 Origin 通过，不受此限。
        if not origin and site == "cross-site":
            return False
        return _origin_allowed(origin)

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def send_bytes(self, data, ctype, code=200, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(data)
        except Exception:
            pass

    def do_OPTIONS(self):
        if not self._request_allowed():
            return self.send_bytes(b"forbidden", "text/plain", 403)
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self._cors()
        self.end_headers()

    # ---------- 路由 ----------
    def do_GET(self):
        if not self._request_allowed():
            return self.send_bytes(b"forbidden", "text/plain", 403)
        u = urlparse(self.path)
        p = u.path
        if p.startswith("/__omm/share/"):
            if omm_share is None:
                return self.send_bytes(b"not found", "text/plain", 404)
            status, ctype, body = omm_share.handle_get(
                p, parse_qs(u.query), self.app_id
            )
            return self.send_bytes(body, ctype, status)
        if p.startswith("/__omm/fs/"):
            if omm_shared is None:
                return self.send_bytes(b"not found", "text/plain", 404)
            status, ctype, body = omm_shared.handle_get(
                p, parse_qs(u.query), self.app_id
            )
            return self.send_bytes(body, ctype, status)
        if p == "/api/env":
            eng = {}
            for k in ENGINE_FILES:
                eng[k] = bool(engine_path(k))
            runtime, runtime_error = tex2word_runtime()
            return self.send_json(
                {
                    "ok": True,
                    "engines": eng,
                    "miktex": miktex_version(),
                    "bin": miktex_bin(),
                    "tex2word": runtime_info(runtime, runtime_error),
                }
            )
        if p == "/api/config":
            runtime, runtime_error = tex2word_runtime()
            return self.send_json(
                {
                    "ok": True,
                    "miktex_bin": miktex_bin(),
                    "configured": load_config().get("miktex_bin") or "",
                    "defaults": DEFAULT_MIKTEX_BINS,
                    "tex2word_root": load_config().get("tex2word_root") or "",
                    "tex2word": runtime_info(runtime, runtime_error),
                }
            )
        if p == "/api/status":
            return self.send_json({"ok": True, "busy": is_compile_active()})
        if p == "/pdf":
            key = (parse_qs(u.query).get("key") or [""])[0]
            rec = _builds.get(key)
            path = rec.get("pdf") if rec else None
            if not path or not os.path.isfile(path):
                return self.send_bytes(b"not found", "text/plain", 404)
            try:
                with open(path, "rb") as f:
                    data = f.read()
            except Exception:
                return self.send_bytes(b"read error", "text/plain", 500)
            return self.send_bytes(
                data,
                "application/pdf",
                200,
                {"Content-Disposition": 'inline; filename="zentex-%s.pdf"' % key},
            )
        if p == "/docx":
            key = (parse_qs(u.query).get("key") or [""])[0]
            rec = _builds.get(key)
            path = rec.get("docx") if rec else None
            if not path or not os.path.isfile(path):
                return self.send_bytes(b"not found", "text/plain", 404)
            try:
                with open(path, "rb") as f:
                    data = f.read()
            except Exception:
                return self.send_bytes(b"read error", "text/plain", 500)
            return self.send_bytes(
                data,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                200,
                {"Content-Disposition": 'attachment; filename="zentex-%s.docx"' % key},
            )
        if p == "/api/log":
            lp = os.path.join(ROOT, "latex-serve.log")
            if os.path.isfile(lp):
                with open(lp, "rb") as f:
                    return self.send_bytes(f.read()[-20000:], "text/plain; charset=utf-8")
            return self.send_bytes(b"", "text/plain; charset=utf-8")
        return super().do_GET()

    def do_POST(self):
        if not self._request_allowed():
            return self.send_bytes(b"forbidden", "text/plain", 403)
        u = urlparse(self.path)
        if u.path.startswith("/__omm/share/"):
            if omm_share is None:
                return self.send_bytes(b"not found", "text/plain", 404)
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if n > omm_shared.MAX_BODY:
                return self.send_bytes(b"payload too large", "text/plain", 413)
            body = self.rfile.read(n) if n > 0 else b""
            status, ctype, payload = omm_share.handle_post(
                u.path, parse_qs(u.query), body, self.app_id
            )
            return self.send_bytes(payload, ctype, status)
        if u.path.startswith("/__omm/fs/"):
            if omm_shared is None:
                return self.send_bytes(b"not found", "text/plain", 404)
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if n > omm_shared.MAX_BODY:
                return self.send_bytes(b"payload too large", "text/plain", 413)
            body = self.rfile.read(n) if n > 0 else b""
            status, ctype, payload = omm_shared.handle_post(
                u.path, parse_qs(u.query), body, self.app_id
            )
            return self.send_bytes(payload, ctype, status)
        if u.path == "/api/config":
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            if n < 0 or n > 64 * 1024:
                return self.send_json({"ok": False, "error": "请求体过大或无效"}, 400)
            try:
                payload = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
            except Exception as e:
                return self.send_json({"ok": False, "error": "JSON 解析失败：%r" % (e,)}, 400)
            if not isinstance(payload, dict):
                return self.send_json({"ok": False, "error": "请求格式无效"}, 400)
            if "tex2word_root" in payload:
                raw = str(payload.get("tex2word_root") or "").strip().strip('"')
                if not raw:
                    save_config(tex2word_root="")
                    runtime, runtime_error = tex2word_runtime()
                    return self.send_json({
                        "ok": True,
                        "tex2word_root": "",
                        "tex2word": runtime_info(runtime, runtime_error),
                        "reset": True,
                    })
                candidate = os.path.normpath(raw)
                if not validate_external_root(candidate):
                    return self.send_json({
                        "ok": False,
                        "error": "该目录不是有效的 tex2word 根目录（需要 .venv、upstream/tex2word/src、tools/zh_docx.py）",
                    }, 400)
                save_config(tex2word_root=candidate)
                runtime, runtime_error = tex2word_runtime()
                return self.send_json({
                    "ok": True,
                    "tex2word_root": candidate,
                    "tex2word": runtime_info(runtime, runtime_error),
                })

            raw = str(payload.get("miktex_bin") or "").strip().strip('"')
            if not raw:
                save_config(miktex_bin="")
                detected = miktex_bin()
                return self.send_json(
                    {"ok": True, "miktex_bin": detected, "configured": "",
                     "miktex": miktex_version(), "reset": True}
                )
            candidate = os.path.normpath(raw)
            if not valid_miktex_bin(candidate):
                return self.send_json(
                    {"ok": False,
                     "error": "该目录里找不到 xelatex / pdflatex / lualatex，请选择 TeX 的 bin 目录"},
                    400,
                )
            save_config(miktex_bin=candidate)
            return self.send_json(
                {"ok": True, "miktex_bin": candidate, "configured": candidate,
                 "miktex": miktex_version()}
            )
        if u.path == "/api/cancel":
            cancelled = cancel_active_compile(wait=True, timeout=15.0)
            # 正常情况下这里已经彻底空闲；若极端情况下超时，明确告诉前端，
            # 前端会继续轮询 /api/status，而不是贸然提交下一次编译。
            return self.send_json(
                {
                    "ok": True,
                    "cancelled": cancelled,
                    "busy": is_compile_active(),
                }
            )
        if u.path != "/api/compile":
            return self.send_json({"ok": False, "error": "unknown endpoint"}, 404)

        # 不让多个前端请求在锁上排队。第二个请求直接得到 409，
        # 从根上避免“旧任务结束后又突然冒出一个过期编译”的情况。
        if not _compile_lock.acquire(blocking=False):
            return self.send_json(
                {"ok": False, "busy": True, "error": "已有编译任务正在进行"},
                409,
            )
        try:
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if n <= 0 or n > 4 * 1024 * 1024:
                return self.send_json({"ok": False, "error": "请求体过大或为空"}, 400)

            try:
                payload = json.loads(self.rfile.read(n).decode("utf-8"))
            except Exception as e:
                return self.send_json({"ok": False, "error": "JSON 解析失败：%r" % (e,)}, 400)
            if not isinstance(payload, dict):
                return self.send_json({"ok": False, "error": "请求格式无效"}, 400)

            tex = payload.get("tex") or ""
            engine = payload.get("engine") or "xelatex"
            passes = payload.get("passes") or 2
            mainfile = payload.get("mainfile") or "main.tex"
            output_format = str(payload.get("format") or "pdf").lower()
            if output_format not in ("pdf", "docx", "both"):
                output_format = "pdf"
            docx_zh = payload.get("docx_zh") is not False
            if engine not in ENGINE_FILES:
                engine = "xelatex"
            if not str(tex).strip():
                return self.send_json({"ok": False, "error": "源码为空"}, 400)

            res = compile_document(tex, engine, passes, mainfile, output_format, docx_zh)
            return self.send_json(res)
        finally:
            _compile_lock.release()


def main(port=None):
    port = int(port) if port is not None else (int(sys.argv[1]) if len(sys.argv) > 1 else 8123)
    os.makedirs(BUILD_DIR, exist_ok=True)
    avail = [k for k in ENGINE_FILES if engine_path(k)]
    print("ZENTEX 本地编译服务  http://127.0.0.1:%d/" % port)
    print("  MiKTeX: %s" % (miktex_bin() or "未检测到（可在页面设置里指定）"))
    print("  可用引擎: %s" % (", ".join(avail) if avail else "无（请检查 MiKTeX 路径）"))
    runtime, runtime_error = tex2word_runtime()
    print("  tex2word: %s" % (runtime.root if runtime else "不可用（%s）" % runtime_error))
    print("  本地打开: http://127.0.0.1:%d/omm-latex.html" % port)
    print("  云端页面: 在“编译 → 服务地址”填 http://127.0.0.1:%d" % port)
    print("  （仅允许白名单来源跨域调用；可用 OMM_LATEX_ALLOWED_ORIGINS 追加域名）")
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError as exc:
        print("[错误] 无法监听端口 %d：%s。请关闭占用端口的程序或换一个端口。" % (port, exc),
              file=sys.stderr)
        return 1
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
