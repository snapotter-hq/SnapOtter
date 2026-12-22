import json
import io
import os
import shutil
import subprocess
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
SCRIPT = os.path.join(HERE, "..", "doc_editor_ocr.py")
INSPECT = os.path.join(HERE, "..", "doc_editor_inspect.py")
FIXTURE = os.path.join(HERE, "..", "..", "..", "..", "tests", "fixtures", "document", "valid", "ocr-scanned.pdf")

from pdfedit_fixtures import make_pdf, make_scanned_pdf  # noqa: E402
from test_doc_editor_apply import apply, base_ref, ops_doc, text_edit  # noqa: E402

needs_tesseract = pytest.mark.skipif(
    shutil.which("tesseract") is None, reason="tesseract is not installed"
)


def run_ocr(args, env=None):
    proc = subprocess.run(
        [sys.executable, SCRIPT, json.dumps(args)],
        capture_output=True,
        text=True,
        env={**os.environ, **(env or {})},
    )
    lines = proc.stdout.strip().splitlines()
    assert len(lines) == 1, (proc.stdout, proc.stderr)
    return json.loads(lines[0]), proc.returncode


def inspect_page(path, index=0):
    proc = subprocess.run(
        [sys.executable, INSPECT, json.dumps({"input": path, "includeDocument": True})],
        capture_output=True,
        text=True,
    )
    out = json.loads(proc.stdout)
    return out["pages"][index], out["document"]


def dark_pixels(pix, rect):
    count = 0
    for y in range(max(0, int(rect.y0)), min(pix.height, int(rect.y1) + 1)):
        for x in range(max(0, int(rect.x0)), min(pix.width, int(rect.x1) + 1)):
            if sum(pix.pixel(x, y)[:3]) < 3 * 128:
                count += 1
    return count


@needs_tesseract
def test_scanned_page_becomes_searchable_with_invisible_spans(tmp_path):
    src = make_scanned_pdf(tmp_path, text="Hello world")
    out = os.path.join(str(tmp_path), "ocr.pdf")
    result, code = run_ocr({"input": src, "output": out})
    assert code == 0 and result["ok"] is True
    assert result["pagesProcessed"] == 1 and result["wordCount"] >= 2

    doc = fitz.open(out)
    assert doc[0].search_for("Hello")
    assert len(doc[0].get_images()) == 1
    doc.close()

    page, document = inspect_page(out)
    assert page["spans"] and all(s["invisible"] for s in page["spans"])
    assert document["flags"]["scanned"] is False


@needs_tesseract
def test_span_bboxes_cover_the_visible_word_pixels(tmp_path):
    src = make_scanned_pdf(tmp_path, text="Hello world")
    out = os.path.join(str(tmp_path), "ocr.pdf")
    run_ocr({"input": src, "output": out})
    page, _ = inspect_page(out)
    doc = fitz.open(out)
    pix = doc[0].get_pixmap(dpi=144)
    scale = 2.0
    span = page["spans"][0]
    box = span["bbox"]
    inside = fitz.Rect(box["x0"], box["y0"], box["x1"], box["y1"]) * scale
    assert dark_pixels(pix, inside) > 50
    # The ink sits inside the box, not beside it: the box edges stay clear of the page edges.
    whole = dark_pixels(pix, fitz.Rect(0, 0, pix.width, pix.height))
    assert dark_pixels(pix, inside) / whole > 0.9
    doc.close()


@needs_tesseract
def test_real_scan_fixture_gets_a_text_layer(tmp_path):
    out = os.path.join(str(tmp_path), "ocr.pdf")
    result, code = run_ocr({"input": FIXTURE, "output": out, "pages": [0, 0]})
    assert code == 0
    assert result["pagesProcessed"] == 1 and result["wordCount"] > 20
    page, document = inspect_page(out)
    assert all(s["invisible"] for s in page["spans"])
    assert document["flags"]["scanned"] is False


@needs_tesseract
def test_pages_with_text_are_left_alone(tmp_path):
    scan = fitz.open(make_scanned_pdf(tmp_path, text="Hello world"))
    text = fitz.open(make_pdf(tmp_path))
    scan.insert_pdf(text)
    src = os.path.join(str(tmp_path), "mixed.pdf")
    scan.save(src)
    out = os.path.join(str(tmp_path), "ocr.pdf")
    result, _ = run_ocr({"input": src, "output": out})
    assert result["pagesProcessed"] == 1
    doc = fitz.open(out)
    assert doc[1].get_text().strip() == "Hello"
    # A second run finds nothing left to do.
    again = os.path.join(str(tmp_path), "again.pdf")
    second, _ = run_ocr({"input": out, "output": again})
    assert second["pagesProcessed"] == 0 and second["wordCount"] == 0


@needs_tesseract
def test_existing_object_numbers_survive_ocr(tmp_path):
    # The editor keeps its edits across "Make editable", and those edits name
    # existing annotations, links and widgets by xref, so the save must not
    # renumber objects (garbage collection that compacts the xref table would).
    scan = fitz.open(make_scanned_pdf(tmp_path, text="Hello world"))
    text = fitz.open(make_pdf(tmp_path))
    # An unreferenced object numbered below the annotations: compaction would
    # close its gap and shift them.
    orphan = scan.get_new_xref()
    scan.update_object(orphan, "<< /Unused true >>")
    scan.insert_pdf(text)
    scan[0].add_rect_annot(fitz.Rect(10, 10, 50, 50))
    scan[1].add_highlight_annot(fitz.Rect(72, 60, 200, 80))
    src = os.path.join(str(tmp_path), "annotated.pdf")
    scan.save(src)
    scan.close()
    before = fitz.open(src)
    xrefs = [[annot.xref for annot in page.annots()] for page in before]
    before.close()

    out = os.path.join(str(tmp_path), "ocr.pdf")
    result, code = run_ocr({"input": src, "output": out})
    assert code == 0 and result["pagesProcessed"] == 1
    after = fitz.open(out)
    assert [[annot.xref for annot in page.annots()] for page in after] == xrefs
    assert after[0].search_for("Hello")
    after.close()


@needs_tesseract
def test_ocr_edit_repaints_the_scan_and_shows_the_new_word(tmp_path):
    src = make_scanned_pdf(tmp_path, text="Scanned text")
    ocr = os.path.join(str(tmp_path), "ocr.pdf")
    run_ocr({"input": src, "output": ocr})
    page, _ = inspect_page(ocr)
    span = next(s for s in page["spans"] if "Scanned" in s["text"])
    box = span["bbox"]
    old_rect = fitz.Rect(box["x0"], box["y0"], box["x1"], box["y1"])

    before = fitz.open(ocr)[0].get_pixmap(dpi=144)
    assert dark_pixels(before, old_rect * 2) > 100

    edit = text_edit("te", "p0", span, "Hi")
    edit["ocr"] = True
    out = os.path.join(str(tmp_path), "edited.pdf")
    apply(
        {
            "input": ocr,
            "output": out,
            "ops": ops_doc([base_ref("p0", 0)], [edit]),
            "author": "a",
            "date": "2026-12-22",
        }
    )
    doc = fitz.open(out)
    assert "Hi" in doc[0].get_text()
    assert "Scanned" not in doc[0].get_text()
    after = doc[0].get_pixmap(dpi=144)
    # New word is visible on the left of the span box; the old ink to its right is gone.
    left = fitz.Rect(old_rect.x0, old_rect.y0, old_rect.x0 + 60, old_rect.y1) * 2
    right = fitz.Rect(old_rect.x0 + old_rect.width * 0.5, old_rect.y0, old_rect.x1, old_rect.y1) * 2
    assert dark_pixels(after, left) > 50
    assert dark_pixels(after, right) == 0
    doc.close()


def test_unknown_language_is_ocr_language(tmp_path):
    src = make_pdf(tmp_path)
    result, code = run_ocr({"input": src, "output": os.path.join(str(tmp_path), "o.pdf"), "language": "xx"})
    assert code == 0 and result["code"] == "OCR_LANGUAGE"


def test_non_numeric_dpi_is_invalid_settings(tmp_path):
    src = make_pdf(tmp_path)
    result, code = run_ocr({"input": src, "output": os.path.join(str(tmp_path), "o.pdf"), "dpi": "high"})
    assert code == 0 and result["code"] == "INVALID_SETTINGS"


@needs_tesseract
def test_missing_language_data_is_ocr_unavailable(tmp_path):
    empty = os.path.join(str(tmp_path), "tessdata")
    os.mkdir(empty)
    src = make_pdf(tmp_path)
    result, code = run_ocr(
        {"input": src, "output": os.path.join(str(tmp_path), "o.pdf")},
        env={"TESSDATA_PREFIX": empty},
    )
    assert code == 0 and result["code"] == "OCR_UNAVAILABLE"


def test_page_range_out_of_bounds(tmp_path):
    src = make_pdf(tmp_path)
    if shutil.which("tesseract") is None:
        pytest.skip("tesseract is not installed")
    result, code = run_ocr({"input": src, "output": os.path.join(str(tmp_path), "o.pdf"), "pages": [0, 5]})
    assert code == 0 and result["code"] == "PAGE_OUT_OF_RANGE"


def make_rotated_scan(tmp_path, rotate):
    """A scan that looks upright to the viewer once /Rotate is applied: the
    stored image is the upright render turned counter-clockwise by `rotate`."""
    Image = pytest.importorskip("PIL.Image")
    upright = fitz.open(make_scanned_pdf(tmp_path, text="Hello world"))[0].get_pixmap(dpi=150)
    stored = Image.open(io.BytesIO(upright.tobytes("png"))).rotate(rotate, expand=True)
    buffer = io.BytesIO()
    stored.save(buffer, "png")
    doc = fitz.open()
    width, height = (400, 120) if rotate in (0, 180) else (120, 400)
    page = doc.new_page(width=width, height=height)
    page.insert_image(page.rect, stream=buffer.getvalue())
    page.set_rotation(rotate)
    path = os.path.join(str(tmp_path), f"rot{rotate}.pdf")
    doc.save(path)
    doc.close()
    return path


@needs_tesseract
@pytest.mark.parametrize("rotate", [90, 180, 270])
def test_rotated_scan_is_read_upright(tmp_path, rotate):
    src = make_rotated_scan(tmp_path, rotate)
    out = os.path.join(str(tmp_path), "ocr.pdf")
    result, code = run_ocr({"input": src, "output": out})
    assert code == 0 and result["wordCount"] >= 2

    doc = fitz.open(out)
    page = doc[0]
    assert page.rotation == rotate
    hits = page.search_for("Hello")
    assert hits
    # The hit, in the displayed frame, sits on the word's dark pixels.
    pix = page.get_pixmap(dpi=144)
    shown = hits[0] * page.rotation_matrix * 2
    assert dark_pixels(pix, shown) > 30
    assert dark_pixels(pix, shown) / dark_pixels(pix, fitz.Rect(0, 0, pix.width, pix.height)) > 0.3

    # The inspect frame is rotation 0: the line must run horizontally once /Rotate is applied.
    ispect, _ = inspect_page(out)
    span = ispect["spans"][0]
    assert span["invisible"] is True
    dx, dy = span["dir"]
    shown_dir = fitz.Point(dx, dy) * fitz.Matrix(page.rotation_matrix.a, page.rotation_matrix.b, page.rotation_matrix.c, page.rotation_matrix.d, 0, 0)
    assert abs(shown_dir.x) > 0.99 and abs(shown_dir.y) < 0.01 and shown_dir.x > 0
    doc.close()
