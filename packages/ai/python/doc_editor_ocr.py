"""OCR scanned pages into an invisible text layer for the PDF editor.

Args: {"input", "output", "password": str|null, "language": "eng", "dpi": 300,
"pages": [from, to]|null (0-based, inclusive)}. Result: {"pagesProcessed",
"wordCount"}. Errors: OCR_UNAVAILABLE (no tesseract or no traineddata for the
language), OCR_LANGUAGE (a code outside the supported list), PASSWORD_REQUIRED,
WRONG_PASSWORD, PAGE_OUT_OF_RANGE.

Only pages with no extractable text are read: a page that already has real or
invisible text is left alone, so running this twice never doubles a layer. Each
word is inserted with render mode 3 (invisible) sized so the span bbox that
inspect later reports matches the OCR word box, which keeps selection, search
highlights and OCR-aware text edits (pdfedit_redact) lined up with the scan.
The page image is never touched.

Once a page carries this layer, inspect no longer reports the document as
scanned: there is text to edit, so the "make editable" prompt goes away.

Rotated pages: OCR needs upright pixels, so the page is rendered as the viewer
sees it onto a scratch page and read there. Word boxes come back in that
displayed frame and are mapped to unrotated U-space with the page's
derotation matrix; the text is inserted on the rotation-0 page, turned so it
reads horizontally once /Rotate is applied again.

Availability rests on the traineddata files: TESSDATA_PREFIX, else PyMuPDF's own
lookup. PyMuPDF's bundled engine needs no tesseract binary on PATH. The language list mirrors SUPPORTED_TESSERACT_TRAINEDDATA in
packages/ai/src/tesseract-languages.ts.
"""

import os

from doc_editor_inspect import open_document, page_range
from pdfedit_common import InputError, load_fitz, run

SUPPORTED_LANGUAGES = ("eng", "deu", "fra", "spa", "chi_sim", "jpn")
DEFAULT_DPI = 300
MIN_DPI = 72
MAX_DPI = 600
# Base-14 Helvetica has no CJK glyphs; these built-in CJK fonts keep the text
# extractable. Everything else the supported languages need is in Latin-1.
CJK_FONTS = {"chi_sim": "china-s", "jpn": "japan"}
MIN_BOX_PT = 1.0


def find_tessdata(fitz):
    """The traineddata directory: TESSDATA_PREFIX, else PyMuPDF's lookup."""
    prefix = os.environ.get("TESSDATA_PREFIX")
    if prefix and os.path.isdir(prefix):
        return prefix
    try:
        found = fitz.get_tessdata()
    except Exception:  # noqa: BLE001
        found = None
    if not found or not os.path.isdir(found):
        raise InputError("Tesseract language data was not found.", "OCR_UNAVAILABLE")
    return found


def parse_language(value):
    codes = [part for part in str(value or "eng").split("+") if part]
    if not codes or any(code not in SUPPORTED_LANGUAGES for code in codes):
        raise InputError(f"unsupported OCR language: {value!r}", "OCR_LANGUAGE")
    return codes


def prepare_engine(fitz, language):
    """Validate the language and make sure its traineddata exists."""
    codes = parse_language(language)
    tessdata = find_tessdata(fitz)
    for code in codes:
        if not os.path.isfile(os.path.join(tessdata, f"{code}.traineddata")):
            raise InputError(f"No Tesseract data for language {code}.", "OCR_UNAVAILABLE")
    return "+".join(codes), tessdata


def has_text(page):
    return bool(page.get_text("text").strip())


def group_lines(words):
    """OCR words grouped per (block, line), each line left to right."""
    lines = {}
    for word in words:
        if word[4].strip():
            lines.setdefault((word[5], word[6]), []).append(word)
    return [sorted(line, key=lambda w: w[7]) for _key, line in sorted(lines.items())]


def insert_line(fitz, page, font, fontname, line, derotation, rotation):
    """Insert one invisible line whose span bbox equals the union of its word boxes.

    The word boxes are in the displayed frame. The line is laid out there, then
    its baseline origin is mapped to U-space with `derotation` and the text is
    turned by the page rotation, with the horizontal fit scale conjugated into
    U-space. `page` is at rotation 0 here.

    One insert per line, not per word: MuPDF fills the gap between separate
    inserts with a synthetic space span that is not in render mode 3, which
    inspect would report as visible text. The cost is that words inside a line
    follow Helvetica proportions scaled to the line width, so an inner word can
    sit a few points off its OCR box; the line ends match exactly.
    """
    x0 = min(w[0] for w in line)
    y0 = min(w[1] for w in line)
    x1 = max(w[2] for w in line)
    y1 = max(w[3] for w in line)
    text = " ".join(w[4] for w in line)
    height, width = y1 - y0, x1 - x0
    if height < MIN_BOX_PT or width < MIN_BOX_PT:
        return 0
    # The span bbox runs from baseline - ascender*size to baseline - descender*size.
    size = height / (font.ascender - font.descender)
    natural = font.text_length(text, fontsize=size)
    if natural <= 0:
        return 0
    origin = fitz.Point(x0, y0 + font.ascender * size) * derotation
    linear = fitz.Matrix(derotation.a, derotation.b, derotation.c, derotation.d, 0, 0)
    page.insert_text(
        origin,
        text,
        fontsize=size,
        fontname=fontname,
        render_mode=3,
        rotate=rotation,
        morph=(origin, ~linear * fitz.Matrix(width / natural, 1) * linear),
    )
    return len(line)


def displayed_words(fitz, page, language, dpi, tessdata):
    """OCR words in the displayed frame (what the viewer sees, rotation applied)."""
    scratch = fitz.open()
    try:
        upright = scratch.new_page(width=page.rect.width, height=page.rect.height)
        upright.insert_image(upright.rect, pixmap=page.get_pixmap(dpi=dpi))
        textpage = upright.get_textpage_ocr(
            language=language, dpi=dpi, full=True, tessdata=tessdata
        )
        return upright.get_text("words", textpage=textpage)
    finally:
        scratch.close()


def main(args):
    fitz = load_fitz()
    path = args.get("input")
    output = args.get("output")
    if not path or not output:
        raise InputError("missing input or output", "INVALID_SETTINGS")
    try:
        dpi = int(args.get("dpi") or DEFAULT_DPI)
    except (TypeError, ValueError):
        raise InputError("dpi must be a number", "INVALID_SETTINGS") from None
    if not MIN_DPI <= dpi <= MAX_DPI:
        raise InputError(f"dpi must be {MIN_DPI}..{MAX_DPI}", "INVALID_SETTINGS")
    language, tessdata = prepare_engine(fitz, args.get("language"))
    fontname = next((CJK_FONTS[c] for c in language.split("+") if c in CJK_FONTS), "helv")
    font = fitz.Font(fontname)

    doc, _encrypted = open_document(fitz, path, args.get("password"))
    processed = words = 0
    for index in page_range(args.get("pages"), doc.page_count):
        page = doc[index]
        if has_text(page):
            continue
        rotation = page.rotation
        lines = group_lines(displayed_words(fitz, page, language, dpi, tessdata))
        derotation = fitz.Matrix(page.derotation_matrix)
        page.set_rotation(0)
        try:
            words += sum(
                insert_line(fitz, page, font, fontname, line, derotation, rotation)
                for line in lines
            )
        finally:
            page.set_rotation(rotation)
        processed += 1
    # garbage=1 drops unused objects without renumbering the rest: the editor
    # keeps its edits across OCR, and they name annotations, links and widgets
    # by xref. Compaction (garbage >= 2) would point them at other objects.
    doc.save(output, garbage=1, deflate=True)
    return {"pagesProcessed": processed, "wordCount": words}


if __name__ == "__main__":
    run(main)
