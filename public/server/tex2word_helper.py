# -*- coding: utf-8 -*-
"""Minimal tex2word desktop helper.

The helper deliberately exposes only the operations used by OMM-LaTeX:
``convert`` and ``validate``.  It is built from the local tex2word fork with
PyInstaller; the desktop app does not require Python or tex2word on the user
machine.
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
import sys
from pathlib import Path


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure:
            reconfigure(encoding="utf-8", errors="replace")


def _convert(args: argparse.Namespace) -> int:
    from tex2word.pipeline import convert_source

    source_path = Path(args.input).resolve()
    output_path = Path(args.output).resolve()
    if source_path == output_path:
        raise ValueError("input and output must be different files")
    source = source_path.read_text(encoding="utf-8")
    result = convert_source(
        source,
        str(source_path.parent),
        embed_manifest=False,
        number_by_section=False,
        citation_mode="static",
        columns=1,
        frontend="pure",
        math_image_fallback=False,
        vector_figures=bool(args.vector_figures),
        csl=None,
        reference_doc=None,
        language=None,
    )

    raw_path = output_path.with_name(output_path.stem + ".raw" + output_path.suffix)
    raw_path.write_bytes(result.docx)
    zh_output = ""
    if args.zh:
        # Reuse the exact post-processing implementation from E:\\tex2word.
        # The build script bundles zh_docx.py as a normal Python module.
        import zh_docx

        previous_argv = sys.argv
        captured = io.StringIO()
        try:
            sys.argv = ["zh_docx.py", str(raw_path), "-o", str(output_path), "--cn"]
            with contextlib.redirect_stdout(captured):
                rc = zh_docx.main()
        finally:
            sys.argv = previous_argv
        if rc:
            raise RuntimeError("zh_docx failed with exit code %s" % rc)
        zh_output = captured.getvalue().strip()
        raw_path.unlink(missing_ok=True)

    report_path = Path(args.report).resolve() if args.report else None
    if report_path:
        report_path.write_text(result.report.to_json(), encoding="utf-8")

    payload = {
        "ok": True,
        "output": str(output_path),
        "size": output_path.stat().st_size,
        "report": str(report_path) if report_path else "",
        "zh": bool(args.zh),
        "zh_output": zh_output,
        "coverage": result.report.coverage(),
        "warnings": len(result.report.warnings),
        "errors": len(result.report.errors),
    }
    print(json.dumps(payload, ensure_ascii=False))
    return 0


def _validate(args: argparse.Namespace) -> int:
    from tex2word.validate import validate_docx

    data = Path(args.input).read_bytes()
    problems = validate_docx(data)
    print(json.dumps({"ok": not problems, "problems": problems}, ensure_ascii=False))
    return 0 if not problems else 1


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    parser = argparse.ArgumentParser(prog="tex2word-helper")
    sub = parser.add_subparsers(dest="command", required=True)

    conv = sub.add_parser("convert", help="convert one .tex file to .docx")
    conv.add_argument("--input", required=True)
    conv.add_argument("--output", required=True)
    conv.add_argument("--report", default="")
    conv.add_argument("--vector-figures", action="store_true")
    conv.add_argument("--zh", action="store_true")
    conv.set_defaults(func=_convert)

    val = sub.add_parser("validate", help="validate a .docx package")
    val.add_argument("--input", required=True)
    val.set_defaults(func=_validate)

    ver = sub.add_parser("version", help="print the bundled tex2word version")
    ver.set_defaults(func=lambda _args: (print(__import__("tex2word").__version__) or 0))

    args = parser.parse_args(argv)
    try:
        return int(args.func(args) or 0)
    except Exception as exc:
        print("tex2word-helper: %s" % exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
