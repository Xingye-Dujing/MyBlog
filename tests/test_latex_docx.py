# -*- coding: utf-8 -*-
"""DOCX output integration tests for the LaTeX local service."""
from __future__ import annotations

import importlib.util
import json
import os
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
    def test_vendored_runtime_uses_project_worker(self):
        runtime, error = adapter.resolve_runtime()
        self.assertIsNotNone(runtime, error)
        self.assertEqual(runtime.kind, "vendored")
        self.assertEqual(runtime.root, PUBLIC / "vendor" / "tex2word")
        self.assertEqual(runtime.command[0], sys.executable)
        if not getattr(sys, "frozen", False):
            self.assertEqual(Path(runtime.command[1]), SERVER / "tex2word_worker.py")

    def test_packaged_launcher_reenters_worker_mode(self):
        desktop = PUBLIC / "desktop"
        if str(desktop) not in sys.path:
            sys.path.insert(0, str(desktop))
        import omm_launcher

        with mock.patch.dict(os.environ, {"OMM_TEX2WORD_WORKER": "1"}), mock.patch.object(
            sys, "argv", ["OMM-LaTeX.exe", "convert", "--input", "in.tex"]
        ), mock.patch("tex2word_worker.main", return_value=7) as worker:
            with self.assertRaises(SystemExit) as caught:
                omm_launcher._run_tex2word_worker()
        self.assertEqual(caught.exception.code, 7)
        worker.assert_called_once_with(["convert", "--input", "in.tex"])

    def test_convert_command_exposes_only_required_options(self):
        runtime = adapter.Tex2WordRuntime("vendored", Path("runtime"), ("python", "worker.py"), {})
        command = adapter.convert_command(runtime, "in.tex", "out.docx", "report.json", True, True)
        self.assertEqual(command[:2], ["python", "worker.py"])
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
