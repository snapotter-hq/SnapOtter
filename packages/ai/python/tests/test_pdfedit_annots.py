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
    PageKeeper,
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
        1 for y in range(pix.height) for x in range(pix.width) if pix.pixel(x, y) != (255, 255, 255)
    )
    return non_white / (pix.width * pix.height)


def test_native_types_for_each_kind(tmp_path):
    doc, page = open_page(tmp_path)
    quads = [[pt(72, 90), pt(150, 90), pt(72, 104), pt(150, 104)]]
    objs = [
        (
            {"type": "markup", "subtype": "highlight", "quads": quads, "color": "#ffff00"},
            "Highlight",
        ),
        (
            {"type": "markup", "subtype": "underline", "quads": quads, "color": "#00ff00"},
            "Underline",
        ),
        (
            {"type": "markup", "subtype": "strikeout", "quads": quads, "color": "#ff0000"},
            "StrikeOut",
        ),
        ({"type": "markup", "subtype": "squiggly", "quads": quads, "color": "#0000ff"}, "Squiggly"),
        ({"type": "note", "point": pt(300, 100), "icon": "Help"}, "Text"),
        (
            {
                "type": "ink",
                "strokes": [[pt(10, 300), pt(40, 330), pt(70, 300)]],
                "color": "#000000",
                "width": 2,
            },
            "Ink",
        ),
        (
            {"type": "shape", "shape": "rect", "rect": r(72, 150, 172, 200), "color": "#ff0000"},
            "Square",
        ),
        (
            {
                "type": "shape",
                "shape": "ellipse",
                "rect": r(200, 150, 260, 210),
                "color": "#ff0000",
            },
            "Circle",
        ),
        (
            {
                "type": "shape",
                "shape": "line",
                "points": [pt(72, 250), pt(200, 280)],
                "color": "#00ff00",
            },
            "Line",
        ),
        (
            {
                "type": "shape",
                "shape": "arrow",
                "points": [pt(72, 300), pt(200, 330)],
                "color": "#00ff00",
            },
            "Line",
        ),
        (
            {
                "type": "shape",
                "shape": "polyline",
                "points": [pt(300, 300), pt(350, 340), pt(400, 300)],
                "color": "#0000ff",
            },
            "PolyLine",
        ),
        (
            {
                "type": "shape",
                "shape": "polygon",
                "points": [pt(300, 400), pt(350, 440), pt(400, 400)],
                "color": "#0000ff",
            },
            "Polygon",
        ),
        (
            {
                "type": "shape",
                "shape": "cloud",
                "points": [pt(300, 500), pt(380, 540), pt(400, 500)],
                "color": "#0000ff",
            },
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
    out = add(
        page,
        {
            "type": "shape",
            "shape": "arrow",
            "points": [pt(72, 300), pt(200, 330)],
            "color": "#000000",
        },
    )
    assert annot_of(page, out["xref"]).line_ends == (
        fitz.PDF_ANNOT_LE_NONE,
        fitz.PDF_ANNOT_LE_OPEN_ARROW,
    )


def test_cloud_has_border_effect(tmp_path):
    doc, page = open_page(tmp_path)
    cloud = add(
        page,
        {
            "type": "shape",
            "shape": "cloud",
            "points": [pt(300, 500), pt(380, 540), pt(400, 500)],
            "color": "#0000ff",
        },
    )
    plain = add(
        page,
        {
            "id": "p",
            "type": "shape",
            "shape": "polygon",
            "points": [pt(100, 500), pt(180, 540), pt(200, 500)],
            "color": "#0000ff",
        },
    )
    assert "/BE" in doc.xref_object(cloud["xref"])
    assert "/BE" not in doc.xref_object(plain["xref"])


def test_preset_stamps_cover_every_name(tmp_path):
    doc, page = open_page(tmp_path)
    names = [n[len("STAMP_") :] for n in dir(fitz) if n.startswith("STAMP_")]
    assert len(names) == 14
    for i, name in enumerate(names):
        out = add(
            page,
            {
                "id": f"s{i}",
                "type": "stamp",
                "rect": r(50, 20 + i * 50, 250, 60 + i * 50),
                "stamp": {"kind": "preset", "name": name},
            },
        )
        assert annot_of(page, out["xref"]).type[1] == "Stamp"


def test_text_stamp_is_native_with_appearance(tmp_path):
    doc, page = open_page(tmp_path)
    box = r(100, 100, 300, 160)
    out = add(
        page,
        {
            "type": "stamp",
            "rect": box,
            "stamp": {"kind": "text", "text": "RECEIVED", "color": "#cc0000"},
        },
    )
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
    add(
        page,
        {"type": "stamp", "rect": box, "stamp": {"kind": "image", "assetId": "a1"}},
        image_paths={"a1": path},
    )
    pix = page.get_pixmap(dpi=72)
    assert pix.pixel(120, 150) == (255, 0, 0)
    assert pix.pixel(280, 150) == (255, 255, 255)

    doc2, page2 = open_page(tmp_path, name="two.pdf")
    out = add(
        page2,
        {"type": "stamp", "rect": box, "rotation": 90, "stamp": {"kind": "image", "assetId": "a1"}},
        image_paths={"a1": path},
    )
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
        add(
            page,
            {
                "type": "stamp",
                "rect": r(1, 1, 50, 50),
                "stamp": {"kind": "image", "assetId": "nope"},
            },
            image_paths={},
        )
    assert e.value.code == "ASSET_MISSING"


def test_measure_one_inch(tmp_path):
    doc, page = open_page(tmp_path)
    scale = {"pdfPoints": 72, "value": 1, "unit": "in"}
    out = add(
        page,
        {
            "type": "measure",
            "kind": "distance",
            "points": [pt(0, 100), pt(72, 100)],
            "scale": scale,
        },
    )
    a = annot_of(page, out["xref"])
    assert a.type[1] == "Line"
    assert a.info["content"] == "1.00 in"
    assert doc.xref_get_key(a.xref, "IT") == ("name", "/LineDimension")


def test_measure_polygon_kinds(tmp_path):
    doc, page = open_page(tmp_path)
    scale = {"pdfPoints": 50, "value": 2, "unit": "cm"}
    tri = [pt(0, 0), pt(100, 0), pt(100, 50)]
    per = add(
        page, {"id": "p", "type": "measure", "kind": "perimeter", "points": tri, "scale": scale}
    )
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
        (
            [(0, 0), (100, 0), (100, 50)],
            {"pdfPoints": 50, "value": 2, "unit": "cm"},
            False,
            "6.00 cm",
            "4.00 cm²",
        ),
        (
            [(0, 0), (100, 0), (100, 50)],
            {"pdfPoints": 50, "value": 2, "unit": "cm"},
            True,
            "10.47 cm",
            None,
        ),
        (
            [(0, 0), (200, 0), (200, 100), (0, 100)],
            {"pdfPoints": 72, "value": 1, "unit": "ft"},
            True,
            "8.33 ft",
            "3.86 ft²",
        ),
        (
            [(0, 0), (10, 0)],
            {"pdfPoints": 1, "value": 25.4, "unit": "mm"},
            False,
            "254.00 mm",
            None,
        ),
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
    assert reply.flags == 28
    assert not reply.popup_xref
    assert all(a.type[1] != "Popup" for a in page.annots())
    assert annot_of(page, out["xref"]).irt_xref == 0


def test_replaces_xref_removes_original(tmp_path):
    doc, page = open_page(tmp_path)
    first = add(
        page,
        {
            "type": "note",
            "point": pt(50, 50),
            "meta": {"replies": [{"id": "r", "contents": "x", "createdAt": DATE}]},
        },
    )
    warnings = []
    second = add(
        page,
        {"id": "o2", "type": "note", "point": pt(60, 60), "replacesXref": first["xref"]},
        warnings=warnings,
    )
    xrefs = [a.xref for a in page.annots()]
    assert first["xref"] not in xrefs and first["replies"][0] not in xrefs
    assert second["xref"] in xrefs and warnings == []
    add(
        page,
        {"id": "o3", "type": "note", "point": pt(70, 70), "replacesXref": 99999},
        warnings=warnings,
    )
    assert [w["code"] for w in warnings] == ["ANNOT_NOT_FOUND"]


def test_patch_moves_rect_and_replaces_thread(tmp_path):
    path = make_annot_pdf(tmp_path)
    doc = fitz.open(path)
    page = doc[0]
    square = next(a for a in page.annots() if a.type[1] == "Square")
    assert patch_annotation(page, {"xref": square.xref, "rect": r(10, 10, 60, 60)}, AUTHOR, DATE)
    moved = annot_of(page, square.xref).rect
    assert abs(moved.x0 - 10) <= 1.5 and abs(moved.y1 - 60) <= 1.5
    patch_annotation(
        page,
        {
            "xref": square.xref,
            "meta": {
                "contents": "c",
                "replies": [{"id": "a", "contents": "one", "createdAt": DATE}],
                "status": "none",
            },
        },
        AUTHOR,
        DATE,
    )
    patch_annotation(
        page,
        {
            "xref": square.xref,
            "meta": {
                "contents": "c2",
                "replies": [{"id": "b", "contents": "two", "createdAt": DATE}],
                "status": "none",
            },
        },
        AUTHOR,
        DATE,
    )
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
    apply_meta(
        page,
        annot,
        {
            "contents": "",
            "replies": [{"id": "r", "contents": "re", "createdAt": DATE}],
            "status": "none",
        },
        AUTHOR,
        DATE,
    )
    assert annot_of(page, annot.xref).info["content"] == "Free text"
    assert annot_of(page, annot.xref).info["title"] == AUTHOR


def test_rotated_page_is_refused(tmp_path):
    doc, page = open_page(tmp_path, pages=[{"rotate": 90}])
    with pytest.raises(RuntimeError):
        add(page, {"type": "note", "point": pt(1, 1)})


def _footprint(pix):
    xs, ys = [], []
    for y in range(pix.height):
        for x in range(pix.width):
            if pix.pixel(x, y) != (255, 255, 255):
                xs.append(x)
                ys.append(y)
    return min(xs), min(ys), max(xs), max(ys)


def test_rotated_stamps_survive_later_annotations(tmp_path):
    doc, page = open_page(tmp_path, pages=[{"w": 600, "h": 800}])
    marker = os.path.join(tmp_path, "marker.png")
    img = Image.new("RGBA", (200, 100), (0, 0, 0, 0))
    img.paste((255, 0, 0, 255), (0, 0, 100, 100))
    img.save(marker)
    for i, angle in enumerate((0, 90, 180, 270)):
        add(
            page,
            {
                "id": f"s{i}",
                "type": "stamp",
                "rect": r(50 + i * 140, 100, 150 + i * 140, 150),
                "rotation": angle,
                "stamp": {"kind": "text", "text": "OK", "color": "#cc0000"},
            },
        )
        add(
            page,
            {
                "id": f"m{i}",
                "type": "stamp",
                "rect": r(50 + i * 140, 300, 190 + i * 140, 370),
                "rotation": angle,
                "stamp": {"kind": "image", "assetId": "m"},
            },
            image_paths={"m": marker},
        )
        add(
            page,
            {
                "id": f"p{i}",
                "type": "stamp",
                "rect": r(50 + i * 140, 500, 190 + i * 140, 560),
                "rotation": angle,
                "stamp": {"kind": "preset", "name": "Draft"},
            },
        )
    add(
        page,
        {
            "id": "sq",
            "type": "shape",
            "shape": "rect",
            "rect": r(10, 700, 60, 750),
            "color": "#000000",
        },
    )
    add(
        page,
        {
            "id": "hl",
            "type": "markup",
            "subtype": "highlight",
            "quads": [[pt(10, 600), pt(60, 600), pt(10, 620), pt(60, 620)]],
            "color": "#ffff00",
        },
    )
    out = fitz.open(stream=doc.tobytes())[0]
    for i, angle in enumerate((0, 90, 180, 270)):
        x = 50 + i * 140
        text_box = fitz.Rect(x, 90, x + 100, 160)
        x0, y0, x1, y1 = _footprint(out.get_pixmap(dpi=72, clip=text_box))
        wide = (x1 - x0) > (y1 - y0)
        assert wide == (angle in (0, 180)), (angle, x0, y0, x1, y1)
        # The red half of the image stamp sits left, top, right, bottom per quarter turn.
        box = fitz.Rect(x, 290, x + 140, 380)
        pix = out.get_pixmap(dpi=72, clip=box)
        cx, cy = pix.width // 2, pix.height // 2
        probe = {0: (cx - 30, cy), 90: (cx, cy - 30), 180: (cx + 30, cy), 270: (cx, cy + 30)}[angle]
        assert pix.pixel(*probe) == (255, 0, 0), angle
        # Rotated presets keep their aspect: wide upright, tall when turned.
        pl, pt_, pr, pb = _footprint(
            out.get_pixmap(dpi=72, clip=fitz.Rect(x + 1, 480, x + 139, 580))
        )
        assert ((pr - pl) > (pb - pt_)) == (angle in (0, 180)), angle


def test_stamp_soft_masks_are_not_one_bit(tmp_path):
    doc, page = open_page(tmp_path)
    solid = os.path.join(tmp_path, "solid.png")
    Image.new("RGBA", (40, 20), (255, 0, 0, 255)).save(solid)
    halves = os.path.join(tmp_path, "halves.png")
    two_level = Image.new("RGBA", (40, 20), (0, 0, 0, 0))
    two_level.paste((0, 0, 255, 255), (0, 0, 20, 20))
    two_level.save(halves)
    for i, p in enumerate((solid, halves)):
        add(
            page,
            {
                "id": f"i{i}",
                "type": "stamp",
                "rect": r(10, 10 + i * 60, 110, 60 + i * 60),
                "stamp": {"kind": "image", "assetId": "a"},
            },
            image_paths={"a": p},
        )
    for xref in range(1, doc.xref_length()):
        obj = doc.xref_object(xref)
        if "/Subtype /Image" not in obj or "/SMask" not in obj:
            continue
        mask = int(obj.split("/SMask")[1].split()[0])
        text = doc.xref_object(mask)
        assert "/BitsPerComponent 8" in text
        assert "JBIG2" not in text and "CCITT" not in text


def test_stamp_subject_and_contents(tmp_path):
    doc, page = open_page(tmp_path)
    plain = add(
        page,
        {
            "type": "stamp",
            "rect": r(10, 10, 200, 60),
            "stamp": {"kind": "text", "text": "SEEN", "color": "#000000"},
        },
    )
    a = annot_of(page, plain["xref"])
    assert a.info["subject"] == "SEEN" and a.info["content"] == "SEEN"
    commented = add(
        page,
        {
            "id": "o2",
            "type": "stamp",
            "rect": r(10, 80, 200, 130),
            "meta": {"contents": "why"},
            "stamp": {"kind": "text", "text": "SEEN", "color": "#000000"},
        },
    )
    b = annot_of(page, commented["xref"])
    assert b.info["subject"] == "SEEN" and b.info["content"] == "why"


def test_degenerate_quads_are_invalid_geometry(tmp_path):
    doc, page = open_page(tmp_path)
    bad = [[pt(0, 0), pt(10, 10), pt(10, 0), pt(0, 10)]]
    with pytest.raises(InputError) as e:
        add(page, {"type": "markup", "subtype": "highlight", "quads": bad, "color": "#ffff00"})
    assert e.value.code == "INVALID_GEOMETRY"


def test_image_stamp_has_no_default_contents(tmp_path):
    doc, page = open_page(tmp_path)
    path = os.path.join(tmp_path, "a.png")
    Image.new("RGBA", (40, 20), (255, 0, 0, 255)).save(path)
    out = add(
        page,
        {"type": "stamp", "rect": r(10, 10, 110, 60), "stamp": {"kind": "image", "assetId": "a"}},
        image_paths={"a": path},
    )
    assert annot_of(page, out["xref"]).info["content"] == ""


def _reopened(doc):
    # The page keeps its document alive; annots die with the page.
    return fitz.open(stream=doc.tobytes())[0]


def _flat(vertices):
    """Ink vertices are nested per stroke; the other types are one flat list."""
    if vertices and isinstance(vertices[0], list):
        return [p for stroke in vertices for p in stroke]
    return list(vertices)


@pytest.mark.parametrize(
    "obj,kind",
    [
        (
            {
                "type": "markup",
                "subtype": "highlight",
                "quads": [[pt(10, 10), pt(60, 10), pt(10, 20), pt(60, 20)]],
                "color": "#ffff00",
            },
            "Highlight",
        ),
        (
            {
                "type": "ink",
                "strokes": [[pt(10, 10), pt(30, 40), pt(50, 10)]],
                "color": "#000000",
                "width": 2,
            },
            "Ink",
        ),
        (
            {
                "type": "shape",
                "shape": "polygon",
                "points": [pt(10, 10), pt(50, 10), pt(30, 40)],
                "color": "#0000ff",
            },
            "Polygon",
        ),
        (
            {
                "type": "shape",
                "shape": "line",
                "points": [pt(10, 10), pt(50, 40)],
                "color": "#0000ff",
            },
            "Line",
        ),
    ],
)
def test_patch_rect_moves_vertex_geometry(tmp_path, obj, kind):
    doc, page = open_page(tmp_path)
    xref = add(page, obj)["xref"]
    old = annot_of(page, xref)
    old_rect = old.rect
    flat_old = _flat(old.vertices)
    new = fitz.Rect(old_rect.x0 + 100, old_rect.y0 + 200, old_rect.x1 + 100, old_rect.y1 + 200)
    assert patch_annotation(
        page, {"xref": xref, "rect": r(new.x0, new.y0, new.x1, new.y1)}, AUTHOR, DATE
    )
    saved = _reopened(doc)
    moved = annot_of(saved, xref)
    assert abs(moved.rect.x0 - new.x0) < 0.01 and abs(moved.rect.y1 - new.y1) < 0.01
    flat = _flat(moved.vertices)
    assert len(flat) == len(flat_old)
    for (x0, y0), (x1, y1) in zip(flat_old, flat, strict=True):
        assert abs(x1 - x0 - 100) < 0.01 and abs(y1 - y0 - 200) < 0.01


def test_patch_rect_resizes_highlight_quads(tmp_path):
    doc, page = open_page(tmp_path)
    obj = {
        "type": "markup",
        "subtype": "highlight",
        "quads": [[pt(10, 10), pt(60, 10), pt(10, 20), pt(60, 20)]],
        "color": "#ffff00",
    }
    xref = add(page, obj)["xref"]
    rect_before = annot_of(page, xref).rect
    new = fitz.Rect(
        rect_before.x0, rect_before.y0, rect_before.x0 + 2 * rect_before.width, rect_before.y1
    )
    patch_annotation(page, {"xref": xref, "rect": r(new.x0, new.y0, new.x1, new.y1)}, AUTHOR, DATE)
    saved = _reopened(doc)
    moved = annot_of(saved, xref)
    assert abs(moved.rect.width - new.width) < 0.01
    xs = [p[0] for p in moved.vertices]
    # The quads were 50 wide; the padding around them stays fixed.
    assert abs((max(xs) - min(xs)) - (50 + new.width - rect_before.width)) < 0.01


def _thread_doc(tmp_path):
    """A note by alice with a reply by bob and status Accepted, saved and reopened."""
    doc, page = open_page(tmp_path)
    meta = {
        "contents": "parent",
        "replies": [{"id": "r1", "contents": "bob says", "createdAt": "2026-12-22"}],
        "status": "accepted",
    }
    out = add_annotation(
        page, {"id": "n", "type": "note", "point": pt(50, 50), "meta": meta}, "alice", "2026-12-21"
    )
    doc.xref_set_key(out["replies"][0], "T", "(bob)")
    keeper = PageKeeper(page)
    keeper.track(out["replies"])
    keeper.settle()
    saved = fitz.open(stream=doc.tobytes())
    return saved, saved[0], out["xref"], out["replies"]


def _snapshot(doc, xref):
    return (
        doc.xref_get_key(xref, "T"),
        doc.xref_get_key(xref, "CreationDate"),
        doc.xref_get_key(xref, "M"),
        doc.xref_get_key(xref, "Contents"),
    )


def _kids(page, parent):
    return sorted(a.xref for a in page.annots() if a.irt_xref == parent)


def _meta(parent_contents, reply_xref, reply_text="bob says", status="accepted"):
    replies = (
        []
        if reply_xref is None
        else [{"id": f"x{reply_xref}", "contents": reply_text, "createdAt": "2026-12-22"}]
    )
    return {"contents": parent_contents, "replies": replies, "status": status}


def test_patch_meta_keeps_thread_authorship(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    before = (_snapshot(doc, reply), _snapshot(doc, status))
    parent_before = _snapshot(doc, parent)
    assert patch_annotation(
        page, {"xref": parent, "meta": _meta("edited", reply)}, "admin", "2026-12-30"
    )
    assert _kids(page, parent) == sorted([reply, status])
    assert (_snapshot(doc, reply), _snapshot(doc, status)) == before
    after = _snapshot(doc, parent)
    assert after[0] == parent_before[0] == ("string", "alice")
    assert after[1] == parent_before[1]
    assert after[2] == ("string", "D:20261230000000")
    assert annot_of(page, parent).info["content"] == "edited"


def test_patch_meta_updates_only_changed_reply_contents(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    before = _snapshot(doc, reply)
    patch_annotation(
        page, {"xref": parent, "meta": _meta("parent", reply, "changed")}, "admin", "2026-12-30"
    )
    after = _snapshot(doc, reply)
    assert annot_of(page, reply).info["content"] == "changed"
    assert after[:3] == before[:3]


def test_patch_status_change_adds_one_state_reply(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    patch_annotation(
        page,
        {"xref": parent, "meta": _meta("parent", reply, status="completed")},
        "admin",
        "2026-12-30",
    )
    kids = _kids(page, parent)
    assert len(kids) == 3 and reply in kids and status in kids
    new = next(k for k in kids if k not in (reply, status))
    assert doc.xref_get_key(new, "State") == ("name", "/Completed")
    assert doc.xref_get_key(new, "T") == ("string", "admin")
    assert doc.xref_get_key(new, "StateModel") == ("name", "/Review")


def test_patch_status_none_removes_state_replies(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    patch_annotation(
        page, {"xref": parent, "meta": _meta("parent", reply, status="none")}, "admin", "2026-12-30"
    )
    assert _kids(page, parent) == [reply]


def test_patch_deleting_and_adding_replies(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    meta = _meta("parent", None)
    meta["replies"] = [{"id": "fresh", "contents": "new one", "createdAt": "2026-12-31"}]
    patch_annotation(page, {"xref": parent, "meta": meta}, "admin", "2026-12-30")
    kids = [a for a in page.annots() if a.irt_xref == parent and a.xref != status]
    assert reply not in [k.xref for k in kids]
    assert [(k.info["content"], k.info["title"]) for k in kids] == [("new one", "admin")]
    meta["replies"] = []
    patch_annotation(page, {"xref": parent, "meta": meta}, "admin", "2026-12-30")
    assert _kids(page, parent) == [status]


def test_all_replies_have_zero_rect_and_no_popup(tmp_path):
    doc, page, parent, kids = _thread_doc(tmp_path)
    for xref in kids:
        x0, y0, x1, y1 = doc.xref_get_key(xref, "Rect")[1].strip("[]").split()
        assert (x0, y0) == (x1, y1)
        assert doc.xref_get_key(xref, "F") == ("int", "28")
        assert doc.xref_get_key(xref, "Popup")[0] == "null"
    meta = _meta("parent", kids[0])
    meta["replies"].append({"id": "new", "contents": "added", "createdAt": "2026-12-31"})
    apply_annotations(
        page,
        [{"id": "p", "type": "annotPatch", "pageId": "pg", "xref": parent, "meta": meta}],
        "admin",
        "2026-12-30",
    )
    for k in (a for a in page.annots() if a.irt_xref == parent):
        # annot.rect reports a Text annot at icon size; the raw /Rect is the truth.
        x0, y0, x1, y1 = doc.xref_get_key(k.xref, "Rect")[1].strip("[]").split()
        assert (x0, y0) == (x1, y1)


def test_blank_contents_clears(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    patch_annotation(page, {"xref": parent, "meta": _meta("", reply)}, "admin", "2026-12-30")
    assert annot_of(page, parent).info["content"] == ""


def test_existing_replies_are_left_alone_and_new_ones_are_quiet(tmp_path):
    from pdfedit_fixtures import make_thread_pdf

    doc = fitz.open(make_thread_pdf(tmp_path))
    page = doc[1]

    def raw(xref):
        return tuple(doc.xref_get_key(xref, k)[1] for k in ("Rect", "Popup", "RT", "F", "T"))

    old = {x: raw(x) for x, _, _ in page.annot_xrefs() if x}
    parent = next(a.xref for a in page.annots() if a.irt_xref == 0 and a.type[1] == "Text")
    existing = [a.xref for a in page.annots() if a.irt_xref]
    objects = [
        {
            "id": "h",
            "type": "markup",
            "pageId": "p",
            "subtype": "highlight",
            "quads": [[pt(70, 90), pt(120, 90), pt(70, 102), pt(120, 102)]],
            "color": "#ffff00",
        },
        {
            "id": "n",
            "type": "note",
            "pageId": "p",
            "point": pt(300, 300),
            "meta": {
                "contents": "c",
                "replies": [{"id": "r", "contents": "new", "createdAt": DATE}],
            },
        },
        {
            "id": "ap",
            "type": "annotPatch",
            "pageId": "p",
            "xref": parent,
            "meta": {
                "contents": "Please check",
                "replies": [{"id": f"x{existing[0]}", "contents": "Checked it", "createdAt": DATE}]
                + [{"id": "mine", "contents": "from admin", "createdAt": DATE}],
                "status": "accepted",
            },
        },
    ]
    apply_annotations(page, objects, "admin", "2026-12-30")
    for xref in existing:
        assert raw(xref) == old[xref], xref
    fresh = [a for a in page.annots() if a.irt_xref and a.xref not in existing]
    assert len(fresh) == 2
    for a in fresh:
        rect_raw, popup, rt, flags, _ = raw(a.xref)
        x0, y0, x1, y1 = rect_raw.strip("[]").split()
        assert (x0, y0) == (x1, y1) and popup == "null" and rt == "/R" and flags == "28"


def test_replacing_keeps_the_thread_named_in_meta(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    reply_before, status_before = _snapshot(doc, reply), _snapshot(doc, status)
    keeper = PageKeeper(page)
    warnings = []
    made = add_annotation(
        page,
        {
            "id": "moved",
            "type": "note",
            "point": pt(200, 200),
            "replacesXref": parent,
            "meta": _meta("parent", reply),
        },
        "admin",
        "2026-12-30",
        warnings=warnings,
    )
    keeper.track(made["replies"])
    keeper.settle()
    assert warnings == [] and made["replies"] == []
    xrefs = [a.xref for a in page.annots()]
    assert parent not in xrefs
    assert _kids(page, made["xref"]) == sorted([reply, status])
    assert (_snapshot(doc, reply), _snapshot(doc, status)) == (reply_before, status_before)
    new = annot_of(page, made["xref"])
    assert new.info["title"] == "alice"
    assert doc.xref_get_key(made["xref"], "CreationDate") == ("string", "D:20261221000000")
    assert new.info["content"] == "parent"


def test_replacing_drops_replies_left_out_of_meta(tmp_path):
    doc, page, parent, (reply, status) = _thread_doc(tmp_path)
    made = add_annotation(
        page,
        {
            "id": "moved",
            "type": "note",
            "point": pt(200, 200),
            "replacesXref": parent,
            "meta": _meta("parent", None, status="none"),
        },
        "admin",
        "2026-12-30",
    )
    xrefs = [a.xref for a in page.annots()]
    assert reply not in xrefs and status not in xrefs
    assert _kids(page, made["xref"]) == []


def _baked_text(doc):
    """The page text once annotations are flattened into the content."""
    copy = fitz.open(stream=doc.tobytes())
    copy.bake(annots=True)
    return copy[0].get_text()


def _measure_obj(kind, points, unit="in", pdf_points=72, value=1, **extra):
    return {
        "id": f"{kind}{len(points)}{unit}",
        "pageId": "p",
        "type": "measure",
        "kind": kind,
        "points": [pt(*p) for p in points],
        "scale": {"pdfPoints": pdf_points, "value": value, "unit": unit},
        **extra,
    }


def _measure(page, kind, points, unit="in", pdf_points=72, value=1):
    obj = _measure_obj(kind, points, unit, pdf_points, value)
    return apply_annotations(page, [obj], AUTHOR, DATE)[obj["id"]]


def test_measure_labels_are_in_the_saved_appearance(tmp_path):
    doc, page = open_page(tmp_path)
    apply_annotations(
        page,
        [
            _measure_obj("distance", [(100, 100), (172, 100)]),
            _measure_obj("area", [(100, 300), (172, 300), (172, 372), (100, 372)], "cm", 72, 2.54),
            _measure_obj("perimeter", [(300, 300), (372, 300), (372, 372)]),
        ],
        AUTHOR,
        DATE,
    )
    text = _baked_text(doc)
    assert "1.00 in" in text
    assert "6.45 cm²" in text
    assert "3.41 in" in text
    out = os.path.join(tmp_path, "m.pdf")
    doc.save(out)
    import subprocess

    check = subprocess.run(["qpdf", "--check", out], capture_output=True, text=True)
    assert check.returncode == 0, check.stdout + check.stderr


def test_distance_caption_reads_upright_and_has_end_ticks(tmp_path):
    doc, page = open_page(tmp_path)
    # Drawn right to left and top to bottom: stored the other way round.
    xref = _measure(page, "distance", [(300, 200), (228, 200)])
    line = annot_of(page, xref)
    assert line.line_ends == (fitz.PDF_ANNOT_LE_BUTT, fitz.PDF_ANNOT_LE_BUTT)
    assert doc.xref_get_key(xref, "Cap") == ("bool", "true")
    assert doc.xref_get_key(xref, "CP") == ("name", "/Top")
    ap = int(doc.xref_get_key(xref, "AP/N")[1].split()[0])
    stream = doc.xref_stream(ap).decode("latin-1")
    assert "(1.00 in) Tj" in stream
    # An upright caption matrix has a positive x scale.
    assert float(stream.split(" cm")[0].split("\n")[-1].split()[0]) > 0
    assert line.info["content"] == "1.00 in"


def test_measure_comment_does_not_leak_into_the_caption(tmp_path):
    doc, page = open_page(tmp_path)
    scale = {"pdfPoints": 72, "value": 1, "unit": "in"}
    out = add(
        page,
        {
            "type": "measure",
            "kind": "distance",
            "points": [pt(100, 100), pt(172, 100)],
            "scale": scale,
            "meta": {"contents": "check this wall"},
        },
    )
    ap = int(doc.xref_get_key(out["xref"], "AP/N")[1].split()[0])
    assert "check this wall" not in doc.xref_stream(ap).decode("latin-1")
    assert annot_of(page, out["xref"]).info["content"] == "1.00 in\ncheck this wall"


def test_moving_a_measure_keeps_its_label(tmp_path):
    doc, page = open_page(tmp_path)
    area_obj = _measure_obj("area", [(100, 300), (172, 300), (172, 372), (100, 372)])
    line_obj = _measure_obj("distance", [(100, 100), (172, 100)])
    made = apply_annotations(page, [area_obj, line_obj], AUTHOR, DATE)
    area, line = made[area_obj["id"]], made[line_obj["id"]]
    patches = []
    for xref in (area, line):
        old = annot_of(page, xref).rect
        patches.append(
            {
                "id": f"mv{xref}",
                "pageId": "p",
                "type": "annotPatch",
                "xref": xref,
                "rect": r(old.x0 + 50, old.y0 + 50, old.x1 + 50, old.y1 + 50),
            }
        )
    apply_annotations(page, patches, AUTHOR, DATE)
    text = _baked_text(doc)
    assert "1.00 in²" in text and "1.00 in" in text
    moved = annot_of(page, area).rect
    assert moved.x0 > 100


def test_measure_rect_grows_to_hold_the_label(tmp_path):
    doc, page = open_page(tmp_path)
    xref = _measure(page, "area", [(100, 300), (110, 300), (110, 310)], "cm", 72, 2.54)
    rect = annot_of(page, xref).rect
    assert rect.width + 0.01 >= fitz.get_text_length("0.02 cm²", fontname="helv", fontsize=10)


def test_line_ends_override_and_arrow_default(tmp_path):
    doc, page = open_page(tmp_path)
    plain = add(
        page,
        {"type": "shape", "shape": "arrow", "points": [pt(10, 10), pt(80, 40)], "color": "#000000"},
    )
    custom = add(
        page,
        {
            "id": "o2",
            "type": "shape",
            "shape": "arrow",
            "points": [pt(10, 110), pt(80, 140)],
            "color": "#000000",
            "lineEnds": ["Circle", "ClosedArrow"],
        },
    )
    line = add(
        page,
        {
            "id": "o3",
            "type": "shape",
            "shape": "line",
            "points": [pt(10, 210), pt(80, 240)],
            "color": "#000000",
            "lineEnds": ["Square", "Slash"],
        },
    )
    poly = add(
        page,
        {
            "id": "o4",
            "type": "shape",
            "shape": "polyline",
            "points": [pt(10, 310), pt(40, 340), pt(80, 310)],
            "color": "#000000",
            "lineEnds": ["Diamond", "RClosedArrow"],
        },
    )
    saved = _reopened(doc)
    got = {
        x: annot_of(saved, x).line_ends
        for x in (plain["xref"], custom["xref"], line["xref"], poly["xref"])
    }
    assert got == {
        plain["xref"]: (fitz.PDF_ANNOT_LE_NONE, fitz.PDF_ANNOT_LE_OPEN_ARROW),
        custom["xref"]: (fitz.PDF_ANNOT_LE_CIRCLE, fitz.PDF_ANNOT_LE_CLOSED_ARROW),
        line["xref"]: (fitz.PDF_ANNOT_LE_SQUARE, fitz.PDF_ANNOT_LE_SLASH),
        poly["xref"]: (fitz.PDF_ANNOT_LE_DIAMOND, fitz.PDF_ANNOT_LE_R_CLOSED_ARROW),
    }


def test_cloud_intensity(tmp_path):
    doc, page = open_page(tmp_path)
    xrefs = {}
    for name, extra in (
        ("default", {}),
        ("one", {"cloudIntensity": 1}),
        ("two", {"cloudIntensity": 2}),
    ):
        y = 100 * len(xrefs)
        xrefs[name] = add(
            page,
            {
                "id": name,
                "type": "shape",
                "shape": "cloud",
                "points": [pt(10, y + 10), pt(90, y + 10), pt(50, y + 70)],
                "color": "#0000ff",
                **extra,
            },
        )["xref"]
    saved = _reopened(doc)
    intensity = {n: annot_of(saved, x).border["clouds"] for n, x in xrefs.items()}
    assert intensity == {"default": 2, "one": 1, "two": 2}


@pytest.mark.parametrize("shape", ["rect", "ellipse"])
@pytest.mark.parametrize("width", [0, 1, 4, 10])
def test_box_shapes_keep_their_box_inside_rd(tmp_path, shape, width):
    # The editor reads a Square or Circle back as /Rect inset by /RD, so that
    # must be the box it asked for, whatever the border width: otherwise each
    # recolour of an existing shape would grow or shrink it.
    doc, page = open_page(tmp_path)
    made = add(
        page,
        {"type": "shape", "shape": shape, "rect": r(100, 200, 200, 260), "color": "#ff0000", "width": width},
    )
    saved = fitz.open(stream=doc.tobytes())
    spage = saved[0]
    x0, y0, x1, y1 = annot_of(spage, made["xref"]).rect
    left, top, right, bottom = (
        float(v) for v in saved.xref_get_key(made["xref"], "RD")[1].strip("[]").split()
    )
    inner = (x0 + left, y0 + top, x1 - right, y1 - bottom)
    assert all(abs(a - b) < 0.01 for a, b in zip(inner, (100, 200, 200, 260))), inner
