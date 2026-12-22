import os
import re
import sys

import pytest

fitz = pytest.importorskip("fitz")
Image = pytest.importorskip("PIL.Image")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_common import InputError  # noqa: E402
from pdfedit_docops import (  # noqa: E402
    apply_attachments,
    draw_bates,
    draw_header_footer,
    draw_watermark,
    flatten,
    scrub,
    set_bookmarks,
    set_metadata,
    set_page_labels,
)
from pdfedit_fixtures import make_annot_pdf, make_form_pdf, make_pdf  # noqa: E402
from pdfedit_fonts import FontResolver  # noqa: E402

FONT = {"family": "noto-sans", "bold": False, "italic": False}
TRIPLE = {"left": "", "center": "", "right": ""}


def fonts():
    return FontResolver({})


def style(**kw):
    return {"font": FONT, "size": 12, "color": "#000000", **kw}


def hf_spec(header=None, footer=None, **kw):
    return {
        "header": {**TRIPLE, **(header or {})},
        "footer": {**TRIPLE, **(footer or {})},
        "margin": 24,
        "pages": "all",
        "skipFirst": False,
        **style(),
        **kw,
    }


def bates_spec(**kw):
    return {
        "prefix": "ABC",
        "suffix": "",
        "start": 1,
        "digits": 6,
        "position": "bottom-right",
        "margin": 24,
        "pages": "all",
        **style(),
        **kw,
    }


def wm_spec(**kw):
    return {
        "kind": "text",
        "text": "DRAFT",
        "assetId": None,
        "opacity": 1.0,
        "rotation": 0,
        "position": "center",
        "layer": "over",
        "pages": "all",
        **style(size=100, color="#ff0000"),
        **kw,
    }


def open_doc(tmp_path, n=3, **page):
    return fitz.open(make_pdf(tmp_path, [{"text": [(72, 100, f"Body {i + 1}", 11, "helv")], **page} for i in range(n)]))


def zeros(doc):
    return [0] * doc.page_count


def reopen(doc):
    data = doc.tobytes()
    doc.close()
    return fitz.open("pdf", data)


def _linear(m):
    return fitz.Matrix(m.a, m.b, m.c, m.d, 0, 0)


def dark_rows(pix, dark=lambda r, g, b: r + g + b < 300):
    rows = []
    for y in range(pix.height):
        for x in range(pix.width):
            if dark(*pix.pixel(x, y)[:3]):
                rows.append(y)
                break
    return rows


# bookmarks ---------------------------------------------------------------


def test_toc_round_trip_nested_and_targets_follow_page_map(tmp_path):
    doc = open_doc(tmp_path, 4)
    # output order was reversed by the orchestrator: pageId -> output index
    page_map = {"a": 3, "b": 2, "c": 1, "d": 0}
    tree = [
        {"title": "One", "pageId": "a", "children": [{"title": "One.1", "pageId": "b", "y": 100, "children": []}]},
        {"title": "Zwei ä你", "pageId": "d", "children": []},
    ]
    set_bookmarks(doc, tree, page_map)
    doc = reopen(doc)
    toc = doc.get_toc(simple=False)
    assert [(t[0], t[1], t[2]) for t in toc] == [(1, "One", 4), (2, "One.1", 3), (1, "Zwei ä你", 1)]
    assert toc[1][3]["to"].y == pytest.approx(100)
    assert toc[0][3]["to"].y == pytest.approx(0)


def test_bookmark_y_stays_in_u_space_after_a_user_crop(tmp_path):
    doc = open_doc(tmp_path, 1, w=300, h=500)
    # The orchestrator crops the page 50pt down before document ops run.
    doc[0].set_cropbox(fitz.Rect(0, 50, 300, 500))
    set_bookmarks(doc, [{"title": "x", "pageId": "p", "y": 100, "children": []}], {"p": 0}, {0: (0, 50)})
    doc = reopen(doc)
    xref = doc.get_toc(simple=False)[0][3]["xref"]
    raw = re.search(r"/XYZ ([\d.-]+) ([\d.-]+)", doc.xref_get_key(xref, "Dest")[1])
    # U y = 100 from the original top (PDF y 500): PDF y 400, not 350.
    assert float(raw.group(2)) == pytest.approx(400)


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_bookmark_lands_on_the_right_spot_for_cropped_rotated_pages(tmp_path, rotation):
    doc = open_doc(tmp_path, 1, w=300, h=500, cropbox=(20, 60, 220, 460))
    # U-space (crop-relative, y down, unrotated): x = 0, y = 100
    set_bookmarks(doc, [{"title": "x", "pageId": "p", "y": 100, "children": []}], {"p": 0})
    doc = reopen(doc)
    page = doc[0]
    xref = doc.get_toc(simple=False)[0][3]["xref"]
    raw = re.search(r"/XYZ ([\d.-]+) ([\d.-]+)", doc.xref_get_key(xref, "Dest")[1])
    px, py = float(raw.group(1)), float(raw.group(2))
    # PDF y-up user space: x = crop x0 + 0; y = crop top (500 - 60) - 100
    assert (px, py) == pytest.approx((20, 440 - 100))
    page.set_rotation(rotation)
    to = doc.get_toc(simple=False)[0][3]["to"]
    expected = fitz.Point(0, 100) * page.rotation_matrix
    assert (to.x, to.y) == pytest.approx((expected.x, expected.y))


def test_empty_bookmarks_clear_the_outline_and_unknown_page_is_refused(tmp_path):
    doc = open_doc(tmp_path, 2)
    set_bookmarks(doc, [{"title": "a", "pageId": "p", "children": []}], {"p": 0})
    set_bookmarks(doc, [], {"p": 0})
    assert doc.get_toc() == []
    with pytest.raises(InputError):
        set_bookmarks(doc, [{"title": "a", "pageId": "gone", "children": []}], {"p": 0})


# metadata, labels ---------------------------------------------------------


def test_metadata_sets_four_fields_and_keeps_the_rest(tmp_path):
    doc = open_doc(tmp_path, 1)
    doc.set_metadata({"producer": "Keep", "title": "old"})
    set_metadata(doc, {"title": "T", "author": "A", "subject": "S", "keywords": "k1, k2"})
    doc = reopen(doc)
    meta = doc.metadata
    assert (meta["title"], meta["author"], meta["subject"], meta["keywords"]) == ("T", "A", "S", "k1, k2")
    assert meta["producer"] == "Keep"


def test_page_labels_roman_then_decimal(tmp_path):
    doc = open_doc(tmp_path, 4)
    set_page_labels(
        doc,
        [
            {"startPageId": "p3", "style": "D", "prefix": "", "firstNumber": 1},
            {"startPageId": "p1", "style": "r", "prefix": "", "firstNumber": 1},
        ],
        {"p1": 0, "p3": 2},
    )
    doc = reopen(doc)
    assert [doc[i].get_label() for i in range(4)] == ["i", "ii", "1", "2"]


def test_page_labels_prefix_and_first_number(tmp_path):
    doc = open_doc(tmp_path, 3)
    set_page_labels(doc, [{"startPageId": "p", "style": "D", "prefix": "A-", "firstNumber": 5}], {"p": 0})
    doc = reopen(doc)
    assert [doc[i].get_label() for i in range(3)] == ["A-5", "A-6", "A-7"]


def test_page_labels_not_starting_on_the_first_page_get_a_decimal_range(tmp_path):
    doc = open_doc(tmp_path, 3)
    set_page_labels(doc, [{"startPageId": "p2", "style": "r", "prefix": "", "firstNumber": 1}], {"p2": 1})
    doc = reopen(doc)
    assert [doc[i].get_label() for i in range(3)] == ["1", "i", "ii"]


def test_empty_page_labels_remove_them(tmp_path):
    doc = open_doc(tmp_path, 2)
    set_page_labels(doc, [{"startPageId": "p", "style": "r", "prefix": "", "firstNumber": 1}], {"p": 0})
    set_page_labels(doc, [], {"p": 0})
    doc = reopen(doc)
    assert doc.get_page_labels() == []


# header / footer ------------------------------------------------------------


def test_header_footer_tokens_and_skip_first(tmp_path):
    doc = open_doc(tmp_path, 3)
    spec = hf_spec(header={"center": "{title}"}, footer={"left": "Page {page} of {pages}", "right": "{date}"}, skipFirst=True)
    draw_header_footer(doc, spec, fonts(), zeros(doc), "2026-12-21", title="Report")
    doc = reopen(doc)
    texts = [doc[i].get_text() for i in range(3)]
    assert "Report" not in texts[0] and "Page 1 of 3" not in texts[0]
    for i in (1, 2):
        assert "Report" in texts[i]
        assert f"Page {i + 1} of 3" in texts[i]
        assert "2026-12-21" in texts[i]


def test_header_footer_range_is_over_output_pages(tmp_path):
    doc = open_doc(tmp_path, 4)
    spec = hf_spec(footer={"center": "F{page}"}, pages={"from": 2, "to": 3})
    draw_header_footer(doc, spec, fonts(), zeros(doc), "2026-12-21")
    doc = reopen(doc)
    has = ["F" in doc[i].get_text().replace("Body", "") for i in range(4)]
    assert has == [False, True, True, False]


def test_header_title_falls_back_to_document_metadata(tmp_path):
    doc = open_doc(tmp_path, 1)
    doc.set_metadata({"title": "From Meta"})
    draw_header_footer(doc, hf_spec(header={"left": "{title}"}), fonts(), zeros(doc), "2026-12-21")
    assert "From Meta" in doc[0].get_text()


def test_header_with_non_latin_text(tmp_path):
    doc = open_doc(tmp_path, 1)
    warnings = draw_header_footer(doc, hf_spec(header={"center": "你好 مرحبا"}), fonts(), zeros(doc), "d")
    assert isinstance(warnings, list)
    text = reopen(doc)[0].get_text()
    assert "你好" in text


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_header_is_at_the_displayed_top_and_upright(tmp_path, rotation):
    doc = open_doc(tmp_path, 1)
    draw_header_footer(doc, hf_spec(header={"left": "HEADER"}, size=14), fonts(), [rotation], "d")
    page = doc[0]
    page.set_rotation(rotation)
    # displayed render (pixmaps honor /Rotate): the first dark rows must be in the
    # top band, with nothing but the body text below the header.
    pix = page.get_pixmap(dpi=72)
    rows = dark_rows(pix)
    assert rows and rows[0] < 60
    header_rows = [r for r in rows if r < 60]
    assert header_rows and max(header_rows) < 60
    # text direction, seen on the displayed page, is left to right
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            if "HEADER" in "".join(s["text"] for s in line["spans"]):
                dx, dy = line["dir"]
                shown = fitz.Point(dx, dy) * _linear(page.rotation_matrix)
                assert (shown.x, shown.y) == pytest.approx((1, 0), abs=1e-3)
                return
    pytest.fail("header text not found")


def test_header_on_cropped_page_stays_inside_the_crop(tmp_path):
    doc = open_doc(tmp_path, 1, w=400, h=600, cropbox=(50, 80, 350, 520))
    draw_header_footer(doc, hf_spec(header={"left": "HEAD"}), fonts(), [0], "d")
    page = doc[0]
    hits = page.search_for("HEAD")
    assert hits and hits[0].y0 < 40 and hits[0].x0 >= 20


def test_rotation_list_must_match_page_count(tmp_path):
    doc = open_doc(tmp_path, 2)
    with pytest.raises(InputError):
        draw_header_footer(doc, hf_spec(header={"left": "x"}), fonts(), [0], "d")


def test_stamping_a_rotated_page_is_refused(tmp_path):
    doc = open_doc(tmp_path, 1)
    doc[0].set_rotation(90)
    with pytest.raises(RuntimeError):
        draw_header_footer(doc, hf_spec(header={"left": "x"}), fonts(), [90], "d")


# bates -----------------------------------------------------------------


def test_bates_sequential(tmp_path):
    doc = open_doc(tmp_path, 3)
    draw_bates(doc, bates_spec(), fonts(), zeros(doc))
    doc = reopen(doc)
    for i in range(3):
        assert f"ABC{i + 1:06d}" in doc[i].get_text()


def test_bates_start_suffix_position_and_range(tmp_path):
    doc = open_doc(tmp_path, 4)
    draw_bates(
        doc,
        bates_spec(prefix="", suffix="-X", start=40, digits=3, position="top-left", pages={"from": 2, "to": 4}),
        fonts(),
        zeros(doc),
    )
    doc = reopen(doc)
    assert "040-X" not in doc[0].get_text()
    for ordinal, i in enumerate((1, 2, 3)):
        assert f"{40 + ordinal:03d}-X" in doc[i].get_text()
    hit = doc[1].search_for("040-X")[0]
    assert hit.x0 < 100 and hit.y0 < 60


# watermark ---------------------------------------------------------------


def red_pixels(page, clip):
    pix = page.get_pixmap(dpi=72, clip=clip)
    count = 0
    for y in range(pix.height):
        for x in range(pix.width):
            r, g, b = pix.pixel(x, y)[:3]
            if r > 200 and g < 80 and b < 80:
                count += 1
    return count


def page_with_black_block(tmp_path):
    doc = open_doc(tmp_path, 1)
    doc[0].draw_rect(fitz.Rect(206, 346, 406, 446), color=None, fill=(0, 0, 0))
    return doc


def solid_png(tmp_path, color=(255, 0, 0), size=(200, 200)):
    path = tmp_path / "wm.png"
    Image.new("RGB", size, color).save(path)
    return str(path)


def test_image_watermark_under_keeps_page_content_on_top(tmp_path):
    asset = solid_png(tmp_path)
    block = fitz.Rect(206, 346, 406, 446)
    spec = wm_spec(kind="image", text="", assetId="img", layer="under")
    under = page_with_black_block(tmp_path)
    draw_watermark(under, spec, fonts(), [0], {"img": asset})
    over = page_with_black_block(tmp_path)
    draw_watermark(over, {**spec, "layer": "over"}, fonts(), [0], {"img": asset})
    assert red_pixels(under[0], block) == 0
    assert red_pixels(over[0], block) > 0.9 * 200 * 100
    # the red picture shows around the block in both cases
    outside = fitz.Rect(150, 250, 460, 340)
    assert red_pixels(under[0], outside) > 0


def test_text_watermark_under_vs_over_and_extractable(tmp_path):
    block = fitz.Rect(150, 330, 460, 460)
    spec = wm_spec()
    under = page_with_black_block(tmp_path)
    over = page_with_black_block(tmp_path)
    draw_watermark(under, spec | {"layer": "under"}, fonts(), [0])
    draw_watermark(over, spec | {"layer": "over"}, fonts(), [0])
    page_box = under[0].rect
    assert red_pixels(under[0], page_box) > 500
    assert red_pixels(over[0], block) > red_pixels(under[0], block)
    inner = fitz.Rect(206, 346, 406, 446)
    assert red_pixels(under[0], inner) == 0
    assert "DRAFT" in reopen(under)[0].get_text()


def test_watermark_opacity_dims_the_text(tmp_path):
    full = open_doc(tmp_path, 1)
    half = open_doc(tmp_path, 1)
    draw_watermark(full, wm_spec(), fonts(), [0])
    draw_watermark(half, wm_spec(opacity=0.3), fonts(), [0])
    rect = full[0].rect
    assert red_pixels(full[0], rect) > 500
    assert red_pixels(half[0], rect) == 0  # 30% red on white is pink, not saturated


def test_watermark_rotation_45_is_diagonal(tmp_path):
    doc = open_doc(tmp_path, 1)
    draw_watermark(doc, wm_spec(rotation=45, size=60), fonts(), [0])
    page = doc[0]
    pix = page.get_pixmap(dpi=72)
    xs, ys = [], []
    for y in range(pix.height):
        for x in range(pix.width):
            r, g, b = pix.pixel(x, y)[:3]
            if r > 200 and g < 80 and b < 80:
                xs.append(x)
                ys.append(y)
    assert xs
    assert (max(ys) - min(ys)) > 0.4 * (max(xs) - min(xs))


@pytest.mark.parametrize("rotation", [90, 180, 270])
def test_watermark_follows_the_displayed_frame(tmp_path, rotation):
    doc = open_doc(tmp_path, 1)
    draw_watermark(doc, wm_spec(size=50), fonts(), [rotation])
    page = doc[0]
    page.set_rotation(rotation)
    hits = [b for b in page.get_text("dict")["blocks"] if b.get("lines")]
    for block in hits:
        for line in block["lines"]:
            if "DRAFT" in "".join(s["text"] for s in line["spans"]):
                shown = fitz.Point(*line["dir"]) * _linear(page.rotation_matrix)
                assert (shown.x, shown.y) == pytest.approx((1, 0), abs=1e-3)
                return
    pytest.fail("watermark text not found")


def test_tile_watermark_fills_the_page_and_shares_one_xobject(tmp_path):
    doc = open_doc(tmp_path, 6)
    draw_watermark(doc, wm_spec(position="tile", size=24, rotation=30, opacity=0.5), fonts(), zeros(doc))
    doc = reopen(doc)
    first = doc[0].get_text().count("DRAFT")
    assert first >= 6
    first = {x[0] for x in doc[0].get_xobjects()}
    last = {x[0] for x in doc[5].get_xobjects()}
    assert len(first ^ last) <= 2


def test_tile_count_is_capped(tmp_path):
    doc = open_doc(tmp_path, 1)
    draw_watermark(doc, wm_spec(position="tile", text="x", size=4), fonts(), [0])
    assert doc[0].get_text().count("x") <= 600


def test_watermark_image_asset_missing(tmp_path):
    doc = open_doc(tmp_path, 1)
    with pytest.raises(InputError) as err:
        draw_watermark(doc, wm_spec(kind="image", assetId="nope", text=""), fonts(), [0], {})
    assert err.value.code == "ASSET_MISSING"


def test_watermark_pages_range(tmp_path):
    doc = open_doc(tmp_path, 3)
    draw_watermark(doc, wm_spec(pages={"from": 2, "to": 2}), fonts(), zeros(doc))
    doc = reopen(doc)
    assert [("DRAFT" in doc[i].get_text()) for i in range(3)] == [False, True, False]


# attachments --------------------------------------------------------------


def test_attachments_add_replace_remove(tmp_path):
    doc = open_doc(tmp_path, 1)
    one, two = tmp_path / "one.bin", tmp_path / "two.bin"
    one.write_bytes(b"first")
    two.write_bytes(b"second")
    paths = {"a1": str(one), "a2": str(two)}
    apply_attachments(
        doc,
        {"add": [{"assetId": "a1", "name": "one.txt", "description": "D"}, {"assetId": "a2", "name": "two.txt"}], "remove": []},
        paths,
    )
    doc = reopen(doc)
    assert sorted(doc.embfile_names()) == ["one.txt", "two.txt"]
    assert doc.embfile_get("one.txt") == b"first"
    assert doc.embfile_info("one.txt")["description"] == "D"
    apply_attachments(doc, {"add": [{"assetId": "a2", "name": "one.txt"}], "remove": ["two.txt", "missing.txt"]}, paths)
    assert doc.embfile_names() == ["one.txt"]
    assert doc.embfile_get("one.txt") == b"second"


def test_removing_one_attachment_keeps_the_data_of_the_others(tmp_path):
    doc = open_doc(tmp_path, 1)
    for name in ("a.txt", "b.txt", "c.txt"):
        doc.embfile_add(name, name.encode() * 2, filename=name, desc=f"desc {name}")
    doc = reopen(doc)
    apply_attachments(doc, {"add": [], "remove": ["b.txt"]}, {})
    doc = reopen(doc)
    assert sorted(doc.embfile_names()) == ["a.txt", "c.txt"]
    assert doc.embfile_get("a.txt") == b"a.txta.txt"
    assert doc.embfile_get("c.txt") == b"c.txtc.txt"
    assert doc.embfile_info("c.txt")["description"] == "desc c.txt"


def test_attachment_asset_missing(tmp_path):
    doc = open_doc(tmp_path, 1)
    with pytest.raises(InputError) as err:
        apply_attachments(doc, {"add": [{"assetId": "x", "name": "a"}], "remove": []}, {})
    assert err.value.code == "ASSET_MISSING"


# flatten, scrub ---------------------------------------------------------------


def pixel_diff(a, b):
    pa, pb = a.get_pixmap(dpi=72), b.get_pixmap(dpi=72)
    assert (pa.width, pa.height) == (pb.width, pb.height)
    return sum(1 for x, y in zip(pa.samples, pb.samples, strict=True) if abs(x - y) > 24)


def test_flatten_widgets_keeps_appearance(tmp_path):
    path = make_form_pdf(tmp_path)
    before = fitz.open(path)
    assert len(list(before[0].widgets())) > 0
    doc = fitz.open(path)
    flatten(doc)
    doc = reopen(doc)
    assert list(doc[0].widgets()) == []
    assert all(a.type[0] != fitz.PDF_ANNOT_WIDGET for a in doc[0].annots())
    assert pixel_diff(before[0], doc[0]) < 50
    assert "Ada" in doc[0].get_text()


def test_flatten_annotations_keeps_appearance(tmp_path):
    path = make_annot_pdf(tmp_path)
    before = fitz.open(path)
    assert len(list(before[0].annots())) > 0
    doc = fitz.open(path)
    flatten(doc)
    doc = reopen(doc)
    assert len(list(doc[0].annots())) == 0
    assert pixel_diff(before[0], doc[0]) < 50


def test_scrub_empties_metadata_and_xmp(tmp_path):
    doc = open_doc(tmp_path, 1)
    set_metadata(doc, {"title": "T", "author": "A", "subject": "S", "keywords": "K"})
    doc.set_xml_metadata("<x:xmpmeta xmlns:x='adobe:ns:meta/'></x:xmpmeta>")
    scrub(doc)
    doc = reopen(doc)
    assert not any((doc.metadata or {}).get(k) for k in ("title", "author", "subject", "keywords", "producer", "creator"))
    assert doc.get_xml_metadata() == ""
