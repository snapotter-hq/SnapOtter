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

    def test_loads_the_pymupdf_module(self):
        module = ocr_pdf_layer._pymupdf()

        self.assertTrue(hasattr(module, "open"))
        self.assertTrue(hasattr(module, "Font"))

    def test_ships_an_arabic_capable_text_layer_font(self):
        font_path = (
            Path(ocr_pdf_layer.__file__).resolve().parent
            / "models"
            / ocr_pdf_layer._ARABIC_FONT_FILE
        )

        self.assertTrue(font_path.is_file(), f"missing bundled font: {font_path}")
        font = pymupdf.Font(fontfile=str(font_path))
        for character in "مرحبا":
            self.assertTrue(font.has_glyph(ord(character)), f"no glyph for {character}")

    def test_writes_extractable_arabic_text(self):
        raster = self.root / "page.png"
        out = self.root / "page.pdf"
        _blank_page_png(raster, width=300, height=100)
        line = "مرحبا بالعالم"

        inserted, skipped = ocr_pdf_layer.write_searchable_page_pdf(
            raster,
            [{"text": line, "polygon": [[10, 30], [250, 30], [250, 55], [10, 55]]}],
            out,
            dpi=72,
        )

        self.assertEqual((inserted, skipped), (1, 0))
        # The page PDF embeds the font, so a missing subset call would put the
        # whole 324 KiB face into every page of a long document.
        self.assertLess(out.stat().st_size, 100_000)
        doc = pymupdf.open(str(out))
        try:
            page = doc[0]
            # The reported bug: every glyph came back as a bullet.
            self.assertEqual(page.get_text().strip(), line)
            self.assertGreater(len(page.search_for(line)), 0)
            self.assertIn(b"3 Tr", page.read_contents())
            pixmap = page.get_pixmap(dpi=72)
            self.assertEqual(set(pixmap.samples), {255})
        finally:
            doc.close()

    def test_keeps_arabic_after_latin_lines_on_the_same_page(self):
        raster = self.root / "page.png"
        out = self.root / "page.pdf"
        _blank_page_png(raster, width=300, height=200)

        inserted, skipped = ocr_pdf_layer.write_searchable_page_pdf(
            raster,
            [
                {
                    "text": "hello world",
                    "polygon": [[10, 30], [150, 30], [150, 50], [10, 50]],
                },
                {"text": "مرحبا", "polygon": [[10, 60], [150, 60], [150, 80], [10, 80]]},
            ],
            out,
            dpi=72,
        )

        self.assertEqual((inserted, skipped), (2, 0))
        doc = pymupdf.open(str(out))
        try:
            text = doc[0].get_text()
            self.assertIn("hello world", text)
            self.assertIn("مرحبا", text)
        finally:
            doc.close()
