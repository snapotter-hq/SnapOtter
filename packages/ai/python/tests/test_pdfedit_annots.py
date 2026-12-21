import io
import os
import sys

import pytest

fitz = pytest.importorskip("fitz")
Image = pytest.importorskip("PIL.Image")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_annots import (  # noqa: E402
    add_annotation,
    apply_annotations,
    apply_meta,
    delete_annotation,
    measure_area,
    measure_label,
    measure_length,
    patch_annotation,
    pdf_date,
)
from pdfedit_common import InputError  # noqa: E402
from pdfedit_fixtures import make_annot_pdf, make_pdf  # noqa: E402

AUTHOR = "ada"
DATE = "2026-12-21"


def open_page(tmp_path, **kw):
    doc = fitz.open(make_pdf(tmp_path, **kw))
    return doc, doc[0]


def pt(x, y):
    return {"x": x, "y": y}


def r(x0, y0, x1, y1):
    return {"x0": x0, "y0": y0, "x1": x1, "y1": y1}


def add(page, obj, **kw):
    obj.setdefault("id", "o1")
    return add_annotation(page, obj, AUTHOR, DATE, **kw)


def annot_of(page, xref):
    return next(a for a in page.annots() if a.xref == xref)


def png_bytes(size, color):
    out = io.BytesIO()
    Image.new("RGBA", size, color).save(out, format="PNG")
    return out.getvalue()


def ink_ratio(page, clip):
    pix = page.get_pixmap(dpi=72, clip=clip)
    non_white = sum(
        1
        for y in range(pix.height)
        for x in range(pix.width)
        if pix.pixel(x, y) != (255, 255, 255)
    )
    return non_white / (pix.width * pix.height)


def test_native_types_for_each_kind(tmp_path):
    doc, page = open_page(tmp_path)
    quads = [[pt(72, 90), pt(150, 90), pt(72, 104), pt(150, 104)]]
    objs = [
        ({"type": "markup", "subtype": "highlight", "quads": quads, "color": "#ffff00"}, "Highlight"),
        ({"type": "markup", "subtype": "underline", "quads": quads, "color": "#00ff00"}, "Underline"),
        ({"type": "markup", "subtype": "strikeout", "quads": quads, "color": "#ff0000"}, "StrikeOut"),
        ({"type": "markup", "subtype": "squiggly", "quads": quads, "color": "#0000ff"}, "Squiggly"),
        ({"type": "note", "point": pt(300, 100), "icon": "Help"}, "Text"),
        (
            {"type": "ink", "strokes": [[pt(10, 300), pt(40, 330), pt(70, 300)]], "color": "#000000", "width": 2},
            "Ink",
        ),
        ({"type": "shape", "shape": "rect", "rect": r(72, 150, 172, 200), "color": "#ff0000"}, "Square"),
        ({"type": "shape", "shape": "ellipse", "rect": r(200, 150, 260, 210), "color": "#ff0000"}, "Circle"),
        ({"type": "shape", "shape": "line", "points": [pt(72, 250), pt(200, 280)], "color": "#00ff00"}, "Line"),
        ({"type": "shape", "shape": "arrow", "points": [pt(72, 300), pt(200, 330)], "color": "#00ff00"}, "Line"),
        (
            {"type": "shape", "shape": "polyline", "points": [pt(300, 300), pt(350, 340), pt(400, 300)], "color": "#0000ff"},
            "PolyLine",
        ),
        (
            {"type": "shape", "shape": "polygon", "points": [pt(300, 400), pt(350, 440), pt(400, 400)], "color": "#0000ff"},
            "Polygon",
        ),
        (
            {"type": "shape", "shape": "cloud", "points": [pt(300, 500), pt(380, 540), pt(400, 500)], "color": "#0000ff"},
            "Polygon",
        ),
    ]
    for i, (obj, expected) in enumerate(objs):
        out = add(page, {**obj, "id": f"o{i}"})
        assert annot_of(page, out["xref"]).type[1] == expected, obj
    doc.save(os.path.join(tmp_path, "o.pdf"))
    reopened = fitz.open(os.path.join(tmp_path, "o.pdf"))
    assert len(list(reopened[0].annots())) == len(objs)


def test_author_and_dates_are_deterministic(tmp_path):
    doc, page = open_page(tmp_path)
    out = add(page, {"type": "note", "point": pt(50, 50), "meta": {"contents": "hi"}})
    info = annot_of(page, out["xref"]).info
    assert info["title"] == AUTHOR
    assert info["content"] == "hi"
    assert info["creationDate"] == info["modDate"] == "D:20261221000000"
    assert pdf_date("2026-12-21T10:30:00Z") == "D:20261221103000"


def test_style_applied(tmp_path):
    doc, page = open_page(tmp_path)
    out = add(
        page,
        {
            "type": "shape",
            "shape": "rect",
            "rect": r(72, 150, 172, 200),
            "color": "#ff0000",
            "fill": "#00ff00",
            "width": 3,
            "dash": [4, 2],
            "opacity": 0.5,
        },
    )
    a = annot_of(page, out["xref"])
    assert tuple(a.colors["stroke"]) == (1.0, 0.0, 0.0)
    assert tuple(a.colors["fill"]) == (0.0, 1.0, 0.0)
    assert a.border["width"] == 3
    assert list(a.border["dashes"]) == [4, 2]
    assert a.opacity == 0.5


def test_arrow_line_ends(tmp_path):
    doc, page = open_page(tmp_path)
    out = add(page, {"type": "shape", "shape": "arrow", "points": [pt(72, 300), pt(200, 330)], "color": "#000000"})
    assert annot_of(page, out["xref"]).line_ends == (fitz.PDF_ANNOT_LE_NONE, fitz.PDF_ANNOT_LE_OPEN_ARROW)


def test_cloud_has_border_effect(tmp_path):
    doc, page = open_page(tmp_path)
    cloud = add(page, {"type": "shape", "shape": "cloud", "points": [pt(300, 500), pt(380, 540), pt(400, 500)], "color": "#0000ff"})
    plain = add(page, {"id": "p", "type": "shape", "shape": "polygon", "points": [pt(100, 500), pt(180, 540), pt(200, 500)], "color": "#0000ff"})
    assert "/BE" in doc.xref_object(cloud["xref"])
    assert "/BE" not in doc.xref_object(plain["xref"])


def test_preset_stamps_cover_every_name(tmp_path):
    doc, page = open_page(tmp_path)
    names = [n[len("STAMP_"):] for n in dir(fitz) if n.startswith("STAMP_")]
    assert len(names) == 14
    for i, name in enumerate(names):
        out = add(page, {"id": f"s{i}", "type": "stamp", "rect": r(50, 20 + i * 50, 250, 60 + i * 50), "stamp": {"kind": "preset", "name": name}})
        assert annot_of(page, out["xref"]).type[1] == "Stamp"


def test_text_stamp_is_native_with_appearance(tmp_path):
    doc, page = open_page(tmp_path)
    box = r(100, 100, 300, 160)
    out = add(page, {"type": "stamp", "rect": box, "stamp": {"kind": "text", "text": "RECEIVED", "color": "#cc0000"}})
    a = annot_of(page, out["xref"])
    assert a.type[1] == "Stamp"
    assert doc.xref_get_key(a.xref, "AP/N")[0] == "xref"
    assert ink_ratio(page, fitz.Rect(100, 100, 300, 160)) > 0.02
    assert page.get_pixmap(dpi=72, clip=fitz.Rect(100, 100, 300, 160)).pixel(100, 30) is not None


def test_image_stamp_keeps_alpha_and_rotates(tmp_path):
    doc, page = open_page(tmp_path)
    # Left half opaque red, right half fully transparent.
    img = Image.new("RGBA", (200, 100), (0, 0, 0, 0))
    img.paste((255, 0, 0, 255), (0, 0, 100, 100))
    path = os.path.join(tmp_path, "stamp.png")
    img.save(path)
    box = r(100, 100, 300, 200)
    add(page, {"type": "stamp", "rect": box, "stamp": {"kind": "image", "assetId": "a1"}}, image_paths={"a1": path})
    pix = page.get_pixmap(dpi=72)
    assert pix.pixel(120, 150) == (255, 0, 0)
    assert pix.pixel(280, 150) == (255, 255, 255)

    doc2, page2 = open_page(tmp_path, name="two.pdf")
    out = add(page2, {"type": "stamp", "rect": box, "rotation": 90, "stamp": {"kind": "image", "assetId": "a1"}}, image_paths={"a1": path})
    # MuPDF caches the appearance it already loaded, so render the saved bytes.
    page2 = fitz.open(stream=doc2.tobytes())[0]
    pix2 = page2.get_pixmap(dpi=72)
    # A 90 degree clockwise turn puts the red half at the top of a tall footprint.
    a = annot_of(page2, out["xref"])
    assert a.rect.height > a.rect.width
    cx = (a.rect.x0 + a.rect.x1) / 2
    assert pix2.pixel(int(cx), int(a.rect.y0 + 10)) == (255, 0, 0)
    assert pix2.pixel(int(cx), int(a.rect.y1 - 10)) == (255, 255, 255)


def test_missing_image_asset(tmp_path):
    doc, page = open_page(tmp_path)
    with pytest.raises(InputError) as e:
        add(page, {"type": "stamp", "rect": r(1, 1, 50, 50), "stamp": {"kind": "image", "assetId": "nope"}}, image_paths={})
    assert e.value.code == "ASSET_MISSING"


def test_measure_one_inch(tmp_path):
    doc, page = open_page(tmp_path)
    scale = {"pdfPoints": 72, "value": 1, "unit": "in"}
    out = add(page, {"type": "measure", "kind": "distance", "points": [pt(0, 100), pt(72, 100)], "scale": scale})
    a = annot_of(page, out["xref"])
    assert a.type[1] == "Line"
    assert a.info["content"] == "1.00 in"
    assert doc.xref_get_key(a.xref, "IT") == ("name", "/LineDimension")


def test_measure_polygon_kinds(tmp_path):
    doc, page = open_page(tmp_path)
    scale = {"pdfPoints": 50, "value": 2, "unit": "cm"}
    tri = [pt(0, 0), pt(100, 0), pt(100, 50)]
    per = add(page, {"id": "p", "type": "measure", "kind": "perimeter", "points": tri, "scale": scale})
    area = add(page, {"id": "a", "type": "measure", "kind": "area", "points": tri, "scale": scale})
    assert annot_of(page, per["xref"]).info["content"] == "10.47 cm"
    assert annot_of(page, area["xref"]).info["content"] == "4.00 cm²"
    assert doc.xref_get_key(area["xref"], "IT") == ("name", "/PolygonDimension")
    with pytest.raises(InputError):
        add(page, {"type": "measure", "kind": "area", "points": tri[:2], "scale": scale})


@pytest.mark.parametrize(
    "points,scale,closed,length,area",
    [
        # Expected values are the geometry.ts formulas worked by hand:
        # measureLength = pathLength / pdfPoints * value, measureArea = |shoelace|/2 * (value/pdfPoints)^2.
        ([(0, 0), (72, 0)], {"pdfPoints": 72, "value": 1, "unit": "in"}, False, "1.00 in", None),
        ([(0, 0), (100, 0), (100, 50)], {"pdfPoints": 50, "value": 2, "unit": "cm"}, False, "6.00 cm", "4.00 cm²"),
        ([(0, 0), (100, 0), (100, 50)], {"pdfPoints": 50, "value": 2, "unit": "cm"}, True, "10.47 cm", None),
        ([(0, 0), (200, 0), (200, 100), (0, 100)], {"pdfPoints": 72, "value": 1, "unit": "ft"}, True, "8.33 ft", "3.86 ft²"),
        ([(0, 0), (10, 0)], {"pdfPoints": 1, "value": 25.4, "unit": "mm"}, False, "254.00 mm", None),
    ],
)
def test_labels_match_typescript(points, scale, closed, length, area):
    assert measure_label(measure_length(points, scale, closed), scale["unit"]) == length
    if area:
        assert measure_label(measure_area(points, scale), scale["unit"], area=True) == area


def test_replies_and_status(tmp_path):
    doc, page = open_page(tmp_path)
    meta = {
        "contents": "check this",
        "replies": [{"id": "r1", "contents": "agreed", "createdAt": "2026-12-22T09:00:00Z"}],
        "status": "accepted",
    }
    out = add(page, {"type": "note", "point": pt(50, 50), "meta": meta})
    assert len(out["replies"]) == 2
    reply, status = (annot_of(page, x) for x in out["replies"])
    assert reply.irt_xref == out["xref"] == status.irt_xref
    assert reply.info["content"] == "agreed"
    assert reply.info["creationDate"] == "D:20261222090000"
    assert doc.xref_get_key(status.xref, "StateModel") == ("name", "/Review")
    assert doc.xref_get_key(status.xref, "State") == ("name", "/Accepted")
    assert reply.flags & fitz.PDF_ANNOT_IS_HIDDEN


def test_replaces_xref_removes_original(tmp_path):
    doc, page = open_page(tmp_path)
    first = add(page, {"type": "note", "point": pt(50, 50), "meta": {"replies": [{"id": "r", "contents": "x", "createdAt": DATE}]}})
    warnings = []
    second = add(page, {"id": "o2", "type": "note", "point": pt(60, 60), "replacesXref": first["xref"]}, warnings=warnings)
    xrefs = [a.xref for a in page.annots()]
    assert first["xref"] not in xrefs and first["replies"][0] not in xrefs
    assert second["xref"] in xrefs and warnings == []
    add(page, {"id": "o3", "type": "note", "point": pt(70, 70), "replacesXref": 99999}, warnings=warnings)
    assert [w["code"] for w in warnings] == ["ANNOT_NOT_FOUND"]


def test_patch_moves_rect_and_replaces_thread(tmp_path):
    path = make_annot_pdf(tmp_path)
    doc = fitz.open(path)
    page = doc[0]
    square = next(a for a in page.annots() if a.type[1] == "Square")
    assert patch_annotation(page, {"xref": square.xref, "rect": r(10, 10, 60, 60)}, AUTHOR, DATE)
    moved = annot_of(page, square.xref).rect
    assert abs(moved.x0 - 10) <= 1.5 and abs(moved.y1 - 60) <= 1.5
    patch_annotation(page, {"xref": square.xref, "meta": {"contents": "c", "replies": [{"id": "a", "contents": "one", "createdAt": DATE}], "status": "none"}}, AUTHOR, DATE)
    patch_annotation(page, {"xref": square.xref, "meta": {"contents": "c2", "replies": [{"id": "b", "contents": "two", "createdAt": DATE}], "status": "none"}}, AUTHOR, DATE)
    kids = [a for a in page.annots() if a.irt_xref == square.xref]
    assert [k.info["content"] for k in kids] == ["two"]
    assert annot_of(page, square.xref).info["content"] == "c2"
    assert not patch_annotation(page, {"xref": 99999, "rect": r(0, 0, 1, 1)}, AUTHOR, DATE)


def test_delete_annotation_and_link(tmp_path):
    doc = fitz.open(make_annot_pdf(tmp_path))
    page = doc[0]
    stamp = next(a for a in page.annots() if a.type[1] == "Stamp")
    assert delete_annotation(page, stamp.xref)
    assert all(a.xref != stamp.xref for a in page.annots())
    link = page.get_links()[0]["xref"]
    assert delete_annotation(page, link)
    assert fitz.open(stream=doc.tobytes())[0].get_links() == []
    assert not delete_annotation(page, 99999)


def test_apply_annotations_orders_and_reports(tmp_path):
    doc = fitz.open(make_annot_pdf(tmp_path))
    page = doc[0]
    square = next(a for a in page.annots() if a.type[1] == "Square")
    warnings = []
    created = apply_annotations(
        page,
        [
            {"id": "n1", "type": "note", "pageId": "p", "point": pt(10, 10)},
            {"id": "d1", "type": "annotDelete", "pageId": "p", "xref": square.xref},
            {"id": "d2", "type": "annotDelete", "pageId": "p", "xref": 99999},
        ],
        AUTHOR,
        DATE,
        warnings=warnings,
    )
    assert list(created) == ["n1"]
    assert [(w["code"], w["objectId"]) for w in warnings] == [("ANNOT_NOT_FOUND", "d2")]
    assert all(a.xref != square.xref for a in page.annots())


def test_freetext_meta_keeps_its_text(tmp_path):
    doc, page = open_page(tmp_path)
    annot = page.add_freetext_annot(fitz.Rect(72, 350, 250, 400), "Free text", fontsize=12)
    apply_meta(page, annot, {"contents": "", "replies": [{"id": "r", "contents": "re", "createdAt": DATE}], "status": "none"}, AUTHOR, DATE)
    assert annot_of(page, annot.xref).info["content"] == "Free text"
    assert annot_of(page, annot.xref).info["title"] == AUTHOR


def test_rotated_page_is_refused(tmp_path):
    doc, page = open_page(tmp_path, pages=[{"rotate": 90}])
    with pytest.raises(RuntimeError):
        add(page, {"type": "note", "point": pt(1, 1)})
