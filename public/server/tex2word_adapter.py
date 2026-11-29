# -*- coding: utf-8 -*-
"""Discovery and command construction for the bundled/external tex2word runtime."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

HELPER_NAME = "tex2word-helper.exe" if os.name == "nt" else "tex2word-helper"
HELPER_SCRIPT = Path(__file__).with_name("tex2word_helper.py")


@dataclass(frozen=True)
class Tex2WordRuntime:
    kind: str
    root: Path
    command: tuple[str, ...]
    env: dict[str, str]


def _external_runtime(root: Path) -> Tex2WordRuntime | None:
    python = root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    tex2word = root / ".venv" / ("Scripts/tex2word.exe" if os.name == "nt" else "bin/tex2word")
    tools = root / "tools"
    source = root / "upstream" / "tex2word" / "src"
    zh = tools / "zh_docx.py"
    if not (python.is_file() and tex2word.is_file() and zh.is_file() and (source / "tex2word" / "pipeline.py").is_file()):
        return None
    env = dict(os.environ)
    paths = [str(tools), str(source)]
    if env.get("PYTHONPATH"):
        paths.append(env["PYTHONPATH"])
    env["PYTHONPATH"] = os.pathsep.join(paths)
    return Tex2WordRuntime("external", root, (str(python), str(HELPER_SCRIPT)), env)


def _helper_runtime(path: Path) -> Tex2WordRuntime | None:
    if not path.is_file():
        return None
    return Tex2WordRuntime("bundled", path.parent, (str(path),), dict(os.environ))


def validate_external_root(root: str | Path) -> bool:
    return _external_runtime(Path(root).expanduser().resolve()) is not None


def resolve_runtime(configured: str = "", plugin_root: str | Path = "") -> tuple[Tex2WordRuntime | None, str]:
    """Resolve bundled helper first, then configured/external source checkout."""
    configured = str(configured or "").strip().strip('"')
    plugin_root = Path(plugin_root or ".").resolve()

    explicit_helper = str(os.environ.get("OMM_TEX2WORD_HELPER") or "").strip().strip('"')
    if explicit_helper:
        runtime = _helper_runtime(Path(explicit_helper))
        if runtime:
            return runtime, ""
        return None, "OMM_TEX2WORD_HELPER 指向的文件不存在：%s" % explicit_helper

    bundled_candidates = [
        plugin_root / "tex2word-runtime" / HELPER_NAME,
        Path(__file__).resolve().parent / "tex2word-runtime" / HELPER_NAME,
        plugin_root / "build" / "tex2word-helper" / "dist" / HELPER_NAME,
    ]
    for candidate in bundled_candidates:
        runtime = _helper_runtime(candidate)
        if runtime:
            return runtime, ""

    roots: list[Path] = []
    if configured:
        roots.append(Path(configured).expanduser())
    env_root = os.environ.get("OMM_TEX2WORD_ROOT") or os.environ.get("TEX2WORD_ROOT")
    if env_root:
        roots.append(Path(env_root).expanduser())
    if os.name == "nt":
        roots.append(Path(r"E:\tex2word"))
    for root in roots:
        runtime = _external_runtime(root.resolve())
        if runtime:
            return runtime, ""
    if configured:
        return None, "tex2word 根目录无效：%s（需要 .venv、upstream/tex2word/src 和 tools/zh_docx.py）" % configured
    return None, "未找到 tex2word helper 或外部运行环境"


def process_environment(runtime: Tex2WordRuntime, work: str, miktex_bin: str = "") -> dict[str, str]:
    env = dict(runtime.env)
    temp = Path(work) / "tex2word-tmp"
    temp.mkdir(parents=True, exist_ok=True)
    env["TMP"] = env["TEMP"] = str(temp)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    if runtime.kind == "external":
        cache = runtime.root / ".cache" / "uv"
        cache.mkdir(parents=True, exist_ok=True)
        env["UV_CACHE_DIR"] = str(cache)
    path_parts = []
    if miktex_bin:
        path_parts.append(miktex_bin)
    if env.get("PATH"):
        path_parts.append(env["PATH"])
    if path_parts:
        env["PATH"] = os.pathsep.join(path_parts)
    return env


def convert_command(
    runtime: Tex2WordRuntime,
    input_path: str,
    output_path: str,
    report_path: str,
    zh: bool,
    vector_figures: bool = True,
) -> list[str]:
    args = list(runtime.command) + [
        "convert",
        "--input", str(input_path),
        "--output", str(output_path),
        "--report", str(report_path),
    ]
    if vector_figures:
        args.append("--vector-figures")
    if zh:
        args.append("--zh")
    return args


def validate_command(runtime: Tex2WordRuntime, input_path: str) -> list[str]:
    return list(runtime.command) + ["validate", "--input", str(input_path)]


def read_report(path: str) -> list[dict[str, Any]]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return []
    entries = data.get("entries") if isinstance(data, dict) else None
    return [entry for entry in entries if isinstance(entry, dict)] if isinstance(entries, list) else []


def runtime_info(runtime: Tex2WordRuntime | None, error: str = "") -> dict[str, Any]:
    if not runtime:
        return {"available": False, "kind": "", "root": "", "error": error}
    return {
        "available": True,
        "kind": runtime.kind,
        "root": str(runtime.root),
        "error": "",
    }
