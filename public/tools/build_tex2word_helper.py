# -*- coding: utf-8 -*-
"""Build the minimal tex2word helper used by the desktop LaTeX app.

Example (Windows)::

    python public/tools/build_tex2word_helper.py --tex2word-root E:\\tex2word

The output is written under ``public/build/tex2word-helper`` and is copied into
desktop/plugin bundles by ``desktop/offline.py``.  Source-tree development can
still use the external tex2word installation directly when the helper is absent.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT = ROOT / "build" / "tex2word-helper"


def _python(root: Path) -> Path:
    candidates = [
        root / ".venv" / "Scripts" / "python.exe",
        root / ".venv" / "bin" / "python",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise FileNotFoundError("tex2word virtual environment not found under %s" % root)


def _source(root: Path) -> Path:
    candidate = root / "upstream" / "tex2word" / "src"
    if not (candidate / "tex2word" / "pipeline.py").is_file():
        raise FileNotFoundError("tex2word source not found under %s" % candidate)
    return candidate


def build(root: Path, output: Path, rebuild: bool = False) -> Path:
    python = _python(root)
    source = _source(root)
    tools = root / "tools"
    helper = ROOT / "server" / "tex2word_helper.py"
    exe_name = "tex2word-helper.exe" if os.name == "nt" else "tex2word-helper"
    dist = output / "dist"
    artifact = dist / exe_name
    if artifact.is_file() and not rebuild:
        print("helper already exists: %s (%.1f MB)" % (artifact, artifact.stat().st_size / 1048576))
        return artifact

    probe = subprocess.run(
        [str(python), "-c", "import PyInstaller; print(PyInstaller.__version__)"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if probe.returncode:
        raise RuntimeError(
            "PyInstaller is missing from %s; install it with:\n"
            "  uv pip install --python \"%s\" pyinstaller" % (root, python)
        )

    output.mkdir(parents=True, exist_ok=True)
    work = output / "work" / ("%d_%d" % (int(time.time()), os.getpid()))
    spec = output / "spec"
    work.mkdir(parents=True, exist_ok=True)
    spec.mkdir(parents=True, exist_ok=True)

    env = dict(os.environ)
    temp = root / ".tmp"
    cache = root / ".cache" / "uv"
    temp.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    env["TMP"] = env["TEMP"] = str(temp)
    env["UV_CACHE_DIR"] = str(cache)
    pyinstaller_cache = root / ".cache" / "pyinstaller"
    pyinstaller_cache.mkdir(parents=True, exist_ok=True)
    env["PYINSTALLER_CONFIG_DIR"] = str(pyinstaller_cache)
    env["PYTHONDONTWRITEBYTECODE"] = "1"

    data_sep = ";" if os.name == "nt" else ":"
    styles = source / "tex2word" / "templates" / "styles.xml"
    args = [
        str(python), "-m", "PyInstaller",
        "--noconfirm",
        "--onefile",
        "--console",
        "--name", "tex2word-helper",
        "--distpath", str(dist),
        "--workpath", str(work),
        "--specpath", str(spec),
        "--paths", str(tools),
        "--paths", str(source),
        "--hidden-import", "zh_docx",
        "--hidden-import", "latex2mathml.converter",
        "--hidden-import", "pypdfium2",
        "--hidden-import", "PIL.Image",
        "--add-data", "%s%s%s" % (styles, data_sep, "tex2word/templates"),
        "--optimize", "2",
        "--strip",
        "--exclude-module", "tex2word.cli",
        "--exclude-module", "tex2word.benchmark",
        "--exclude-module", "tex2word.render_check",
        "--exclude-module", "tex2word.frontend.latexml",
        "--exclude-module", "tex2word.frontend.docx_reader",
        "--exclude-module", "tex2word.backend.latex_writer",
        "--exclude-module", "tex2word.mathml.imagemath",
        "--exclude-module", "citeproc",
        "--exclude-module", "matplotlib",
        "--exclude-module", "numpy",
        "--exclude-module", "pandas",
        "--exclude-module", "scipy",
        "--exclude-module", "tkinter",
        "--exclude-module", "IPython",
        "--exclude-module", "notebook",
        "--exclude-module", "pytest",
        str(helper),
    ]
    print("building minimal tex2word helper from %s" % root, flush=True)
    proc = subprocess.run(args, cwd=str(root), env=env)
    if proc.returncode or not artifact.is_file():
        raise RuntimeError("PyInstaller failed with exit code %s" % proc.returncode)
    print("helper built: %s (%.1f MB)" % (artifact, artifact.stat().st_size / 1048576))
    return artifact


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--tex2word-root",
        default=os.environ.get("OMM_TEX2WORD_ROOT") or os.environ.get("TEX2WORD_ROOT") or r"E:\tex2word",
    )
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT))
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()
    try:
        build(Path(args.tex2word_root).expanduser().resolve(), Path(args.output).resolve(), args.rebuild)
        return 0
    except Exception as exc:
        print("build_tex2word_helper: %s" % exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
