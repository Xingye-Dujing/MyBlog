# -*- coding: utf-8 -*-
"""DOCX output integration tests for the LaTeX local service."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
SERVER = PUBLIC / "server"

if str(SERVER) not in sys.path:
    sys.path.insert(0, str(SERVER))

import tex2word_adapter as adapter  # noqa: E402


def _load_latex():
    spec = importlib.util.spec_from_file_location("latex_docx_test_server", SERVER / "latex-serve.py")
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


class Tex2WordAdapterTests(unittest.TestCase):
    def test_bundled_helper_wins_over_external_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            helper = root / "tex2word-runtime" / adapter.HELPER_NAME
            helper.parent.mkdir(parents=True)
            helper.write_bytes(b"helper")
            runtime, error = adapter.resolve_runtime("", root)
            self.assertIsNotNone(runtime)
            self.assertEqual(error, "")
            self.assertEqual(runtime.kind, "bundled")
            self.assertEqual(runtime.command, (str(helper),))

    def test_external_root_requires_local_fork_and_zh_postprocessor(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertFalse(adapter.validate_external_root(root))
            python = root / ".venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
            tex2word = root / ".venv" / ("Scripts/tex2word.exe" if sys.platform == "win32" else "bin/tex2word")
            source = root / "upstream" / "tex2word" / "src" / "tex2word" / "pipeline.py"
            zh = root / "tools" / "zh_docx.py"
            for path in (python, tex2word, source, zh):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("", encoding="utf-8")
            self.assertTrue(adapter.validate_external_root(root))
            runtime, error = adapter.resolve_runtime(str(root), Path(tmp) / "empty-plugin")
            self.assertIsNotNone(runtime)
            self.assertEqual(error, "")
            self.assertEqual(runtime.kind, "external")
            self.assertIn("tex2word_helper.py", runtime.command[1])

    def test_convert_command_exposes_only_required_options(self):
        runtime = adapter.Tex2WordRuntime("bundled", Path("runtime"), ("helper",), {})
        command = adapter.convert_command(runtime, "in.tex", "out.docx", "report.json", True, True)
        self.assertEqual(command[:2], ["helper", "convert"])
        self.assertIn("--zh", command)
        self.assertIn("--vector-figures", command)
        self.assertNotIn("--frontend", command)
        self.assertNotIn("--reference-doc", command)

    def test_report_entries_are_normalized(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / "report.json"
            report.write_text(json.dumps({"entries": [
                {"severity": "warning", "construct": "math", "message": "fallback"},
                {"severity": "info", "construct": "x", "message": "ignored"},
            ]}), encoding="utf-8")
            self.assertEqual(adapter.read_report(str(report)), [
                {"severity": "warning", "construct": "math", "message": "fallback"},
                {"severity": "info", "construct": "x", "message": "ignored"},
            ])


class LatexDocumentOutputTests(unittest.TestCase):
    def setUp(self):
        self.module = _load_latex()

    def test_both_outputs_report_partial_success_and_keep_pdf(self):
        with tempfile.TemporaryDirectory() as tmp:
            pdf = Path(tmp) / "main.pdf"
            pdf.write_bytes(b"%PDF")
            self.module.BUILD_DIR = str(Path(tmp) / "build")
            self.module._builds.clear()
            with mock.patch.object(self.module, "_pdf_stage", return_value={
                "ok": True, "pdf": str(pdf), "size": 4, "pages": 1, "log": "pdf", "errors": [],
            }), mock.patch.object(self.module, "_docx_stage", return_value={
                "ok": False, "error": "converter missing", "log": "docx", "errors": [],
            }), mock.patch.object(self.module, "prune_builds"), mock.patch.object(self.module, "miktex_version", return_value="1"):
                result = self.module.compile_document("source", format="both")
            self.assertFalse(result["ok"])
            self.assertTrue(result["partial"])
            self.assertEqual(result["status"], "partial")
            self.assertEqual(result["outputs"], {"pdf": True, "docx": False})
            self.assertIn(result["key"], self.module._builds)
            self.assertEqual(self.module._builds[result["key"]]["pdf"], str(pdf))

    def test_docx_only_does_not_require_miktex_stage(self):
        with tempfile.TemporaryDirectory() as tmp:
            docx = Path(tmp) / "main.docx"
            docx.write_bytes(b"PK")
            self.module.BUILD_DIR = str(Path(tmp) / "build")
            self.module._builds.clear()
            with mock.patch.object(self.module, "_pdf_stage") as pdf_stage, mock.patch.object(
                self.module, "_docx_stage", return_value={
                    "ok": True, "docx": str(docx), "size": 2, "log": "docx", "errors": [],
                }
            ), mock.patch.object(self.module, "prune_builds"), mock.patch.object(self.module, "miktex_version", return_value=""):
                result = self.module.compile_document("source", format="docx")
            pdf_stage.assert_not_called()
            self.assertTrue(result["ok"])
            self.assertEqual(result["outputs"], {"pdf": False, "docx": True})
            self.assertEqual(result["pages"], 0)


if __name__ == "__main__":
    unittest.main()
