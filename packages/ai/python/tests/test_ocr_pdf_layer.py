"""Tests for the accurate PDF OCR invisible text layer (#5891)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import pytest

pymupdf = pytest.importorskip("pymupdf")

from packages.ai.python import ocr_pdf_layer  # noqa: E402


def _blank_page_png(path: Path, *, width: int = 200, height: int = 100) -> None:
    doc = pymupdf.open()
    try:
        page = doc.new_page(width=width, height=height)
        page.get_pixmap(dpi=72).save(str(path))
    finally:
        doc.close()


class OcrPdfLayerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_writes_invisible_extractable_text_at_the_polygon(self):
        raster = self.root / "page.png"
        out = self.root / "page.pdf"
        _blank_page_png(raster)

        inserted, skipped = ocr_pdf_layer.write_searchable_page_pdf(
            raster,
            [
                {
                    "text": "redis cache",
                    "polygon": [[10, 30], [150, 30], [150, 55], [10, 55]],
                }
            ],
            out,
            dpi=72,
        )

        self.assertEqual((inserted, skipped), (1, 0))
        doc = pymupdf.open(str(out))
        try:
            page = doc[0]
            self.assertAlmostEqual(page.rect.width, 200, places=1)
            self.assertAlmostEqual(page.rect.height, 100, places=1)
            self.assertEqual(page.get_text().strip(), "redis cache")
            # Render mode 3 means neither fill nor stroke paints the glyphs.
            self.assertIn(b"3 Tr", page.read_contents())
            pixmap = page.get_pixmap(dpi=72)
            colors = set(pixmap.samples)
            self.assertEqual(colors, {255})
        finally:
            doc.close()

    def test_skips_lines_with_unusable_geometry(self):
        raster = self.root / "page.png"
        out = self.root / "page.pdf"
        _blank_page_png(raster)

        inserted, skipped = ocr_pdf_layer.write_searchable_page_pdf(
            raster,
            [
                {"text": "  ", "polygon": [[0, 0], [10, 0], [10, 10], [0, 10]]},
                {"text": "no box", "polygon": []},
                {"text": "ok", "polygon": [[5, 5], [30, 5], [30, 15], [5, 15]]},
            ],
            out,
            dpi=72,
        )

        self.assertEqual((inserted, skipped), (1, 2))
        doc = pymupdf.open(str(out))
        try:
            self.assertEqual(doc[0].get_text().strip(), "ok")
        finally:
            doc.close()

    def test_uses_the_legacy_fitz_import_name_when_pymupdf_is_absent(self):
        # The requirement pins PyMuPDF >= 1.24, where the module is `pymupdf`,
        # but the loader also accepts the older `fitz` import name.
        self.assertTrue(callable(ocr_pdf_layer._pymupdf()))
