# -*- coding: utf-8 -*-
"""Runtime discovery and worker commands for the project-vendored tex2word."""
from __future__ import annotations

import importlib.util
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
VENDOR_ROOT = ROOT / "vendor" / "tex2word"
WORKER_SCRIPT = Path(__file__).with_name("tex2word_worker.py")
for _path in (VENDOR_ROOT / "src", VENDOR_ROOT / "tools"):
    if _path.is_dir() and str(_path) not in sys.path:
        sys.path.insert(0, str(_path))


@dataclass(frozen=True)
class Tex2WordRuntime:
    kind: str
    root: Path
    command: tuple[str, ...]
    env: dict[str, str]


def resolve_runtime() -> tuple[Tex2WordRuntime | None, str]:
    """Verify the vendored converter and return the correct worker command."""
    env = dict(os.environ)
    if getattr(sys, "frozen", False):
        command = (sys.executable,)
        env["OMM_TEX2WORD_WORKER"] = "1"
        return Tex2WordRuntime("vendored", VENDOR_ROOT, command, env), ""
    required = ("tex2word", "zh_docx", "lxml", "pylatexenc", "PIL", "pypdfium2", "latex2mathml")
    missing = [name for name in required if importlib.util.find_spec(name) is None]
    if missing:
        return None, "tex2word 依赖缺失：%s" % ", ".join(missing)
    command = (sys.executable, str(WORKER_SCRIPT))
    return Tex2WordRuntime("vendored", VENDOR_ROOT, command, env), ""


def process_environment(runtime: Tex2WordRuntime, work: str, miktex_bin: str = "") -> dict[str, str]:
    env = dict(runtime.env)
    temp = Path(work) / "tex2word-tmp"
    temp.mkdir(parents=True, exist_ok=True)
    env["TMP"] = env["TEMP"] = str(temp)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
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
