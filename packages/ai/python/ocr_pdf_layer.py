"""Draw the invisible text layer for accurate PDF OCR (#5891).

The accurate tiers return line text with its polygon in raster pixels. This
module opens the same raster page, draws each line at its polygon with PDF text
render mode 3 (invisible), and writes a one-page PDF. The worker then stitches
the page PDFs with qpdf, the same way the Fast tier's Tesseract pages are
stitched.

PyMuPDF is part of the OCR runtime bundle, not the application venv. The import
is lazy so importing the adapter never requires it, and a runtime built before
text-layer support (no PyMuPDF) fails with a clear message instead of an
ImportError traceback.

Arabic needs its own embedded font (#6154). PyMuPDF's base-14 Helvetica has no
Arabic glyphs, so the line is written with no usable character mapping and
extraction returns bullets. The bundled font is Scheherazade New (SIL OFL 1.1),
declared as a local asset in ``docker/ocr-runtime-models.json``. Its cmap maps
the Arabic block and almost none of the Unicode presentation forms, which
matters because PyMuPDF derives each glyph's ToUnicode entry from the font's
cmap: a font that also maps U+FE70..U+FEFF extracts presentation forms instead
of the characters the OCR returned.

Arabic lines go through ``TextWriter`` with ``right_to_left=1``. ``insert_text``
writes the run left to right, and mupdf's extraction then returns the line
reversed.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Sequence

DEFAULT_DPI = 300.0
_ARABIC_FONT_FILE = "ScheherazadeNew-Regular.ttf"
# Arabic, Arabic Supplement, Arabic Extended-A, and both presentation-form
# blocks, so presentation-form OCR output also takes the Arabic font.
_ARABIC_SCRIPT = re.compile(
    "[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]"
)
_MISSING_PYMUPDF = (
    "PyMuPDF is missing from this OCR runtime. Update the Accurate OCR pack in "
    "Settings > AI Features, then run it again."
)
_MISSING_ARABIC_FONT = (
    "The OCR runtime is missing its Arabic text-layer font. Update the Accurate "
    "OCR pack in Settings > AI Features, then run it again."
)
# A line narrower than this is detector noise, not text worth placing.
_MIN_LINE_WIDTH_PT = 0.5
_MIN_FONT_SIZE_PT = 2.0


def _pymupdf() -> Any:
    try:
        import pymupdf  # type: ignore[import-not-found]

        return pymupdf
    except ModuleNotFoundError:
        try:
            import fitz  # type: ignore[import-not-found]

            return fitz
        except ModuleNotFoundError as error:
            raise RuntimeError(_MISSING_PYMUPDF) from error


def _bounds(polygon: Sequence[Sequence[float]]) -> tuple[float, float, float, float] | None:
    if not polygon:
        return None
    xs = [float(point[0]) for point in polygon]
    ys = [float(point[1]) for point in polygon]
    return min(xs), min(ys), max(xs), max(ys)


def _single_line(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _arabic_font(pymupdf: Any) -> Any:
    font_path = Path(__file__).resolve().parent / "models" / _ARABIC_FONT_FILE
    if not font_path.is_file():
        raise RuntimeError(_MISSING_ARABIC_FONT)
    return pymupdf.Font(fontfile=str(font_path))


def write_searchable_page_pdf(
    raster_path: Path | str,
    lines: Sequence[dict[str, Any]],
    out_path: Path | str,
    *,
    dpi: float = DEFAULT_DPI,
) -> tuple[int, int]:
    """Write one page image plus its invisible text layer.

    Returns ``(inserted, skipped)``. A line whose characters cannot be encoded
    is skipped rather than failing the whole page; the caller surfaces the count
    as a warning. Raises RuntimeError when PyMuPDF, or its Arabic font, is not
    installed.
    """
    pymupdf = _pymupdf()
    if not isinstance(dpi, (int, float)) or not dpi > 0:
        raise ValueError("Searchable PDF page resolution must be a positive number")

    pixmap = pymupdf.Pixmap(str(raster_path))
    pixel_width = int(pixmap.width)
    pixel_height = int(pixmap.height)
    if pixel_width <= 0 or pixel_height <= 0:
        raise RuntimeError("Searchable PDF raster page has invalid dimensions")
    # Points per raster pixel, so the page keeps its physical size and the
    # text layer shares the image's coordinate space.
    scale = 72.0 / float(dpi)
    page_width = pixel_width * scale
    page_height = pixel_height * scale

    doc = pymupdf.open()
    try:
        page = doc.new_page(width=page_width, height=page_height)
        page.insert_image(page.rect, filename=str(raster_path))
        font = pymupdf.Font("helv")
        arabic_font = None
        inserted = 0
        skipped = 0
        for line in lines:
            text = _single_line(str(line.get("text", "")))
            box = _bounds(line.get("polygon") or ())
            if not text or box is None:
                skipped += 1
                continue
            left, top, right, bottom = (value * scale for value in box)
            line_width = right - left
            line_height = bottom - top
            if line_width < _MIN_LINE_WIDTH_PT or line_height <= 0:
                skipped += 1
                continue
            right_to_left = bool(_ARABIC_SCRIPT.search(text))
            if right_to_left and arabic_font is None:
                arabic_font = _arabic_font(pymupdf)
            line_font = arabic_font if right_to_left else font
            # Measured at 100pt: per-glyph rounding at 1pt made the fitted size
            # overshoot the line box by a few percent.
            natural = line_font.text_length(text, fontsize=100) / 100
            font_size = (
                min(line_height * 0.85, line_width / natural) if natural > 0 else 0
            )
            font_size = max(font_size, _MIN_FONT_SIZE_PT)
            baseline = bottom - line_height * 0.15
            try:
                if right_to_left:
                    # TextWriter lays the run out from its start point towards
                    # the right even for an RTL run, so start it at the
                    # polygon's right edge minus the width it really takes.
                    run_width = line_font.text_length(text, fontsize=font_size)
                    writer = pymupdf.TextWriter(page.rect)
                    writer.append(
                        (max(left, right - run_width), baseline),
                        text,
                        font=line_font,
                        fontsize=font_size,
                        right_to_left=1,
                    )
                    writer.write_text(page, render_mode=3)
                else:
                    page.insert_text(
                        (left, baseline),
                        text,
                        fontsize=font_size,
                        fontname="helv",
                        render_mode=3,
                    )
                inserted += 1
            except Exception:
                # A script neither bundled font can represent stays visible in
                # the image but not selectable; keep the rest of the page.
                skipped += 1
        if arabic_font is not None:
            # Every page PDF carries its own embedded copy of the font. Without
            # subsetting that is the whole 324 KiB face per page, which a long
            # Arabic document turns into tens of megabytes and a trip over the
            # 64 MiB searchable-PDF limit.
            doc.subset_fonts()
        doc.save(str(out_path), garbage=3, deflate=True)
    finally:
        doc.close()
    return inserted, skipped
