import io
import os
import sys
import unicodedata

import pytest

fitz = pytest.importorskip("fitz")
Image = pytest.importorskip("PIL.Image")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_common import InputError  # noqa: E402
from pdfedit_content import (  # noqa: E402
    delete_link_by_xref,
    draw_whiteout,
    insert_image,
    insert_link,
    insert_text_box,
)
from pdfedit_fixtures import make_pdf  # noqa: E402
from pdfedit_fonts import FontResolver  # noqa: E402

SYSTEM_FONTS = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/Library/Fonts/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
]


def open_page(tmp_path, pages=None):
    doc = fitz.open(make_pdf(tmp_path, pages or [{}, {"w": 300, "h": 400}]))
    return doc, doc[0]


def text_box(**overrides):
    box = {
        "id": "t1",
        "pageId": "p0",
        "type": "textBox",
        "rect": {"x0": 100, "y0": 100, "x1": 300, "y1": 160},
        "rotation": 0,
        "text": "Hello box",
        "font": {"family": "noto-sans", "bold": False, "italic": False},
        "underline": False,
        "size": 14,
        "color": "#000000",
        "align": "left",
        "lineHeight": 1.2,
        "background": None,
        "border": None,
        "opacity": 1,
        "mode": "content",
    }
    box.update(overrides)
    return box


def pixel(page, x, y):
    pix = page.get_pixmap(dpi=72, clip=fitz.Rect(x, y, x + 1, y + 1))
    return tuple(pix.samples[:3])


def write_png(path, color, size=(40, 20), mode="RGB"):
    Image.new(mode, size, color).save(path, "PNG")
    return str(path)


def test_text_box_is_extractable_inside_its_rect(tmp_path):
    doc, page = open_page(tmp_path)
    warnings = []
    assert insert_text_box(page, text_box(), FontResolver({}), warnings) is None
    words = page.get_text("words", clip=fitz.Rect(100, 100, 300, 160))
    assert [w[4] for w in words] == ["Hello", "box"]
    assert warnings == []
    # Noto when installed, MuPDF's built-in sans (Nimbus) otherwise
    names = " ".join(f[3] for f in page.get_fonts())
    assert "NotoSans" in names or "Nimbus Sans" in names


def test_text_box_uses_installed_catalog_font(tmp_path):
    font = next((p for p in SYSTEM_FONTS if os.path.isfile(p)), None)
    if font is None:
        pytest.skip("no system TTF to stand in for Noto")
    doc, page = open_page(tmp_path)
    resolver = FontResolver({"noto-sans:regular": font})
    insert_text_box(page, text_box(), resolver, [])
    assert page.get_text("text", clip=fitz.Rect(100, 100, 300, 160)).split() == ["Hello", "box"]
    assert fitz.Font(fontfile=font).name in [f[3] for f in page.get_fonts()]


def test_text_box_newlines_underline_background_border(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(
        page,
        text_box(
            text="one\ntwo",
            underline=True,
            background="#ff0000",
            border={"color": "#0000ff", "width": 2},
            rect={"x0": 100, "y0": 100, "x1": 300, "y1": 200},
        ),
        FontResolver({}),
        [],
    )
    words = page.get_text("words")
    assert [w[4] for w in words] == ["one", "two"]
    assert words[1][1] > words[0][1]
    assert pixel(page, 250, 190) == (255, 0, 0)
    assert pixel(page, 101, 150) == (0, 0, 255)


def test_text_box_underline_adds_ink(tmp_path):
    def ink_below(underline):
        doc, page = open_page(tmp_path)
        insert_text_box(page, text_box(text="llll", underline=underline), FontResolver({}), [])
        word = page.get_text("words")[0]
        band = fitz.Rect(word[0], word[1], word[2], word[3] + 6)
        pix = page.get_pixmap(dpi=72, clip=band)
        return sum(1 for i in range(0, len(pix.samples), pix.n) if pix.samples[i] < 128)

    assert ink_below(True) > ink_below(False) + 10


def test_text_box_align_right(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(text="Hi", align="right"), FontResolver({}), [])
    word = page.get_text("words")[0]
    assert word[2] > 280


def test_text_box_opacity(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(background="#000000", opacity=0.5), FontResolver({}), [])
    r, g, b = pixel(page, 290, 155)
    assert 100 < r < 160


def test_text_box_rotated_90_reads_downward(tmp_path):
    doc, page = open_page(tmp_path)
    box = text_box(rotation=90, text="Rotated")
    insert_text_box(page, box, FontResolver({}), [])
    lines = [
        line
        for b in page.get_text("dict")["blocks"]
        for line in b.get("lines", [])
        if "Rotated" in "".join(s["text"] for s in line["spans"])
    ]
    assert lines
    dx, dy = lines[0]["dir"]
    assert abs(dx) < 1e-3 and dy > 0.99
    # the turned 200x60 box occupies x 170..230, y 30..230; the first line sits on its right edge
    bbox = fitz.Rect(lines[0]["bbox"])
    # glyph bounds may stick out of the 1.2 line box by a couple of points
    assert fitz.Rect(165, 25, 235, 235).contains(bbox)
    assert bbox.x0 > 195 and bbox.y0 < 40


def test_text_box_arbitrary_rotation_extractable(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(rotation=30, text="Tilted"), FontResolver({}), [])
    assert "Tilted" in page.get_text()
    lines = [
        line for b in page.get_text("dict")["blocks"] for line in b.get("lines", [])
    ]
    dx, dy = lines[0]["dir"]
    # clockwise 30 degrees on a y-down page: x goes right, y goes down
    assert dx > 0.8 and 0.3 < dy < 0.7


def test_text_box_overflow_warns_and_still_draws(tmp_path):
    doc, page = open_page(tmp_path)
    warnings = []
    insert_text_box(
        page,
        text_box(text="word " * 80, rect={"x0": 100, "y0": 100, "x1": 200, "y1": 120}),
        FontResolver({}),
        warnings,
    )
    assert [w["code"] for w in warnings] == ["TEXT_OVERFLOW"]
    assert warnings[0]["objectId"] == "t1"
    assert "word" in page.get_text()


def test_text_box_cjk_and_arabic_extractable(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(text="日本語 テスト", size=16), FontResolver({}), [])
    insert_text_box(
        page,
        text_box(id="t2", text="مرحبا", rect={"x0": 100, "y0": 300, "x1": 300, "y1": 340}),
        FontResolver({}),
        [],
    )
    text = page.get_text()
    assert "日本語" in text
    assert "مرحبا" in unicodedata.normalize("NFKC", text)


def test_text_box_html_is_escaped(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(text="<b>x</b> & y"), FontResolver({}), [])
    assert "<b>x</b>" in page.get_text()


def test_annotation_text_box(tmp_path):
    doc, page = open_page(tmp_path)
    annot = insert_text_box(
        page,
        text_box(
            mode="annotation",
            text="Note",
            background="#ffff00",
            border={"color": "#ff0000", "width": 1},
            align="center",
            font={"family": "noto-serif", "bold": True, "italic": False},
        ),
        FontResolver({}),
        [],
    )
    assert annot.type[1] == "FreeText"
    assert annot.info["content"] == "Note"
    assert tuple(round(v) for v in annot.colors["stroke"]) == (1, 1, 0)
    assert annot.rect.contains(fitz.Point(150, 130))
    assert "Note" in page.get_text()


def test_annotation_text_box_rotation(tmp_path):
    doc, page = open_page(tmp_path)
    warnings = []
    insert_text_box(page, text_box(mode="annotation", rotation=90), FontResolver({}), warnings)
    assert warnings == []
    insert_text_box(page, text_box(id="t2", mode="annotation", rotation=45), FontResolver({}), warnings)
    assert [(w["code"], w["objectId"]) for w in warnings] == [("ROTATION_SNAPPED", "t2")]


def test_annotation_text_box_warns_on_unsupported_characters(tmp_path):
    doc, page = open_page(tmp_path)
    warnings = []
    insert_text_box(page, text_box(mode="annotation", text="日本"), FontResolver({}), warnings)
    assert warnings and warnings[0]["code"] == "FONT_FALLBACK"


def test_requires_unrotated_page(tmp_path):
    doc, page = open_page(tmp_path)
    page.set_rotation(90)
    with pytest.raises(RuntimeError):
        draw_whiteout(page, {"rect": {"x0": 0, "y0": 0, "x1": 10, "y1": 10}})


def test_whiteout_covers_text(tmp_path):
    doc, page = open_page(tmp_path, [{"text": [(72, 100, "Secret", 20, "helv")]}])
    assert pixel(page, 80, 92) != (255, 255, 255)
    draw_whiteout(page, {"rect": {"x0": 60, "y0": 70, "x1": 200, "y1": 110}, "color": "#ffffff"})
    assert pixel(page, 80, 95) == (255, 255, 255)
    draw_whiteout(page, {"rect": {"x0": 300, "y0": 300, "x1": 340, "y1": 340}, "color": "#00ff00"})
    assert pixel(page, 320, 320) == (0, 255, 0)


def image_obj(**overrides):
    obj = {
        "id": "i1",
        "pageId": "p0",
        "type": "image",
        "rect": {"x0": 100, "y0": 100, "x1": 200, "y1": 150},
        "rotation": 0,
        "assetId": "a1",
        "opacity": 1,
        "crop": None,
        "role": "image",
    }
    obj.update(overrides)
    return obj


def test_image_is_drawn(tmp_path):
    doc, page = open_page(tmp_path)
    path = write_png(tmp_path / "a.png", (255, 0, 0))
    before = len(page.get_images())
    insert_image(page, image_obj(), {"a1": path})
    assert len(page.get_images()) == before + 1
    assert pixel(page, 150, 125) == (255, 0, 0)
    assert pixel(page, 90, 125) == (255, 255, 255)


def test_jpeg_and_webp_assets(tmp_path):
    doc, page = open_page(tmp_path)
    jpg = tmp_path / "a.jpg"
    Image.new("RGB", (20, 20), (0, 0, 255)).save(jpg, "JPEG")
    webp = tmp_path / "a.webp"
    Image.new("RGB", (20, 20), (0, 255, 0)).save(webp, "WEBP")
    insert_image(page, image_obj(), {"a1": str(jpg)})
    insert_image(
        page,
        image_obj(rect={"x0": 300, "y0": 300, "x1": 340, "y1": 340}),
        {"a1": str(webp)},
    )
    assert pixel(page, 150, 125)[2] > 200
    assert pixel(page, 320, 320)[1] > 200


def test_cropped_image(tmp_path):
    doc, page = open_page(tmp_path)
    img = Image.new("RGB", (40, 20), (255, 0, 0))
    for x in range(20, 40):
        for y in range(20):
            img.putpixel((x, y), (0, 0, 255))
    path = tmp_path / "two.png"
    img.save(path)
    crop = {"x0": 0.5, "y0": 0, "x1": 1, "y1": 1}
    insert_image(page, image_obj(crop=crop), {"a1": str(path)})
    assert pixel(page, 110, 125) == (0, 0, 255)
    assert pixel(page, 190, 125) == (0, 0, 255)


def test_image_opacity(tmp_path):
    doc, page = open_page(tmp_path)
    path = write_png(tmp_path / "a.png", (0, 0, 0))
    insert_image(page, image_obj(opacity=0.5), {"a1": path})
    assert 100 < pixel(page, 150, 125)[0] < 160


def test_image_rotated_90_and_arbitrary(tmp_path):
    doc, page = open_page(tmp_path)
    # 100x50 box turned 90: a 50x100 footprint around (150, 125)
    path = write_png(tmp_path / "a.png", (255, 0, 0), size=(100, 50))
    insert_image(page, image_obj(rotation=90), {"a1": path})
    assert pixel(page, 150, 80) == (255, 0, 0)
    assert pixel(page, 110, 125) == (255, 255, 255)
    assert pixel(page, 150, 170) == (255, 0, 0)
    insert_image(
        page,
        image_obj(id="i2", rotation=45, rect={"x0": 300, "y0": 300, "x1": 400, "y1": 350}),
        {"a1": path},
    )
    assert pixel(page, 350, 325) == (255, 0, 0)
    # corner of the turned bounding box stays empty
    assert pixel(page, 301, 301) == (255, 255, 255)


def test_image_rotation_direction_is_clockwise(tmp_path):
    doc, page = open_page(tmp_path)
    img = Image.new("RGB", (100, 50), (255, 255, 255))
    for x in range(0, 20):
        for y in range(50):
            img.putpixel((x, y), (255, 0, 0))
    path = tmp_path / "left-red.png"
    img.save(path)
    insert_image(page, image_obj(rotation=90, id="i90"), {"a1": str(path)})
    # the red left edge moves to the top when turned clockwise
    assert pixel(page, 150, 85) == (255, 0, 0)
    assert pixel(page, 150, 165) == (255, 255, 255)
    insert_image(
        page,
        image_obj(id="i180", rotation=180, rect={"x0": 100, "y0": 300, "x1": 200, "y1": 350}),
        {"a1": str(path)},
    )
    assert pixel(page, 190, 325) == (255, 0, 0)
    assert pixel(page, 110, 325) == (255, 255, 255)


def test_image_rejects_other_types_and_missing(tmp_path):
    doc, page = open_page(tmp_path)
    gif = tmp_path / "a.gif"
    Image.new("P", (4, 4)).save(gif, "GIF")
    with pytest.raises(InputError) as err:
        insert_image(page, image_obj(), {"a1": str(gif)})
    assert err.value.code == "ASSET_TYPE"
    svg = tmp_path / "a.svg"
    svg.write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    with pytest.raises(InputError) as err:
        insert_image(page, image_obj(), {"a1": str(svg)})
    assert err.value.code == "ASSET_TYPE"
    with pytest.raises(InputError) as err:
        insert_image(page, image_obj(), {})
    assert err.value.code == "ASSET_MISSING"


def saved_links(doc):
    """Links as a fresh load sees them: get_links() is cached per page object."""
    return fitz.open(stream=doc.tobytes())[0].get_links()


def link_obj(target, **overrides):
    obj = {
        "id": "l1",
        "pageId": "p0",
        "type": "link",
        "rect": {"x0": 50, "y0": 50, "x1": 150, "y1": 80},
        "target": target,
    }
    obj.update(overrides)
    return obj


def test_url_and_page_links(tmp_path):
    doc, page = open_page(tmp_path)
    page_map = {"p0": 0, "p1": 1}
    insert_link(page, link_obj({"kind": "url", "url": "https://example.com/"}), page_map)
    insert_link(
        page,
        link_obj({"kind": "page", "pageId": "p1", "y": 120}, id="l2", rect={"x0": 50, "y0": 100, "x1": 150, "y1": 130}),
        page_map,
    )
    insert_link(
        page,
        link_obj({"kind": "page", "pageId": "p1"}, id="l3", rect={"x0": 50, "y0": 200, "x1": 150, "y1": 230}),
        page_map,
    )
    links = sorted(saved_links(doc), key=lambda link: link["from"].y0)
    assert links[0]["kind"] == fitz.LINK_URI and links[0]["uri"] == "https://example.com/"
    assert links[1]["kind"] == fitz.LINK_GOTO and links[1]["page"] == 1
    assert abs(links[1]["to"].y - 120) < 0.5
    assert abs(links[2]["to"].y) < 0.5


def test_link_to_unknown_page_is_rejected(tmp_path):
    doc, page = open_page(tmp_path)
    with pytest.raises(InputError):
        insert_link(page, link_obj({"kind": "page", "pageId": "zz"}), {"p0": 0})


def test_replaces_xref_and_delete_link(tmp_path):
    doc, page = open_page(tmp_path)
    insert_link(page, link_obj({"kind": "url", "url": "https://old.example/"}), {"p0": 0})
    old = saved_links(doc)[0]["xref"]
    assert insert_link(
        page,
        link_obj({"kind": "url", "url": "https://new.example/"}, replacesXref=old),
        {"p0": 0},
    )
    assert [link["uri"] for link in saved_links(doc)] == ["https://new.example/"]
    assert not insert_link(
        page,
        link_obj({"kind": "url", "url": "https://x.example/"}, replacesXref=99999),
        {"p0": 0},
    )
    new_xref = next(l["xref"] for l in saved_links(doc) if l["uri"] == "https://new.example/")
    assert delete_link_by_xref(page, new_xref)
    assert [l["uri"] for l in saved_links(doc)] == ["https://x.example/"]
    assert not delete_link_by_xref(page, new_xref)


def test_delete_link_ignores_other_annotations(tmp_path):
    doc, page = open_page(tmp_path)
    annot = page.add_text_annot((10, 10), "n")
    assert not delete_link_by_xref(page, annot.xref)
    assert len(list(page.annots())) == 1


def test_result_survives_save_and_reopen(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(rotation=90), FontResolver({}), [])
    out = tmp_path / "out.pdf"
    doc.save(str(out), garbage=3, deflate=True)
    reopened = fitz.open(str(out))
    assert "Hello" in reopened[0].get_text()
    io.BytesIO()


def test_text_box_extracts_with_ordinary_spaces(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(text="Hello big world"), FontResolver({}), [])
    assert page.get_text().strip() == "Hello big world"
    assert page.search_for("big world")


def test_text_box_keeps_leading_and_repeated_spaces(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(text="  a   b"), FontResolver({}), [])
    word = page.get_text("words")[0]
    # the two leading spaces push the first word right of the box edge
    assert word[0] > 100 + 5


def test_same_font_boxes_do_not_multiply_the_file(tmp_path):
    font = next((p for p in SYSTEM_FONTS if os.path.isfile(p)), None)
    if font is None:
        pytest.skip("no system TTF to stand in for Noto")
    resolver = FontResolver({"noto-sans:regular": font})

    def build(boxes_per_page, pages, name):
        doc = fitz.open(make_pdf(tmp_path, [{}] * pages, name=name + "-in.pdf"))
        for i in range(boxes_per_page * pages):
            insert_text_box(doc[i % pages], text_box(id=f"t{i}", text=f"Box {i}"), resolver, [])
        out = tmp_path / f"{name}.pdf"
        doc.save(str(out), garbage=4, deflate=True)
        return os.path.getsize(out)

    one = build(1, 1, "one")
    many = build(4, 5, "many")
    assert many < 2 * one


def run_image_subprocess(tmp_path, source, obj_json):
    """Peak RSS growth (MB) and output size of insert_image on a fresh process."""
    script = tmp_path / "rss.py"
    script.write_text(
        "import json, os, resource, sys\n"
        f"sys.path.insert(0, {os.path.join(HERE, '..')!r})\n"
        "import pymupdf as fitz\n"
        "from pdfedit_content import insert_image\n"
        "doc = fitz.open(); page = doc.new_page()\n"
        "scale = 1 if sys.platform == 'darwin' else 1024\n"
        "before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * scale\n"
        "insert_image(page, json.loads(sys.argv[2]), {'a1': sys.argv[1]})\n"
        "after = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * scale\n"
        "out = sys.argv[1] + '.out.pdf'\n"
        "doc.save(out, garbage=4, deflate=True)\n"
        "print(json.dumps({'mb': (after - before) / 1e6, 'size': os.path.getsize(out)}))\n"
    )
    import json
    import subprocess

    done = subprocess.run(
        [sys.executable, str(script), source, json.dumps(obj_json)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(done.stdout.strip().splitlines()[-1])


@pytest.fixture(scope="module")
def big_jpeg(tmp_path_factory):
    path = tmp_path_factory.mktemp("big") / "big.jpg"
    Image.frombytes("RGB", (6000, 4000), os.urandom(6000 * 4000 * 3)).save(path, "JPEG", quality=80)
    return str(path)


@pytest.mark.parametrize(
    "extra",
    [
        {"crop": {"x0": 0.25, "y0": 0.25, "x1": 0.75, "y1": 0.75}},
        {"opacity": 0.5},
        {"crop": {"x0": 0, "y0": 0, "x1": 0.5, "y1": 0.5}, "rotation": 30},
    ],
    ids=["crop", "opacity", "crop-rotate"],
)
def test_large_jpeg_stays_small(tmp_path, big_jpeg, extra):
    obj = {
        "id": "i1",
        "rect": {"x0": 100, "y0": 100, "x1": 300, "y1": 200},
        "rotation": 0,
        "assetId": "a1",
        "opacity": 1,
        "crop": None,
        **extra,
    }
    result = run_image_subprocess(tmp_path, big_jpeg, obj)
    assert result["mb"] < 400
    # an embedded-as-is JPEG costs the file plus the PDF's own structure
    assert result["size"] <= os.path.getsize(big_jpeg) + 32_000


def test_opacity_keeps_the_jpeg_bytes(tmp_path):
    doc, page = open_page(tmp_path)
    jpg = tmp_path / "a.jpg"
    Image.new("RGB", (60, 60), (0, 0, 0)).save(jpg, "JPEG")
    insert_image(page, image_obj(opacity=0.5), {"a1": str(jpg)})
    info = doc.extract_image(page.get_images()[0][0])
    assert info["ext"] == "jpeg"
    assert info["image"] == jpg.read_bytes()
    assert 100 < pixel(page, 150, 125)[0] < 160


def test_image_is_downscaled_to_300_dpi(tmp_path):
    doc, page = open_page(tmp_path)
    path = tmp_path / "wide.png"
    Image.new("RGB", (3000, 1500), (255, 0, 0)).save(path)
    # 100x50 pt at 300 dpi is about 417x208 px
    insert_image(page, image_obj(crop={"x0": 0, "y0": 0, "x1": 1, "y1": 1}), {"a1": str(path)})
    info = doc.extract_image(page.get_images()[0][0])
    assert info["width"] <= 420 and info["height"] <= 210


def test_text_box_text_extracts_without_ligatures(tmp_path):
    doc, page = open_page(tmp_path)
    text = "office ffi fl ffl One-off edit"
    box = text_box(text=text, rect={"x0": 72, "y0": 100, "x1": 500, "y1": 160})
    insert_text_box(page, box, FontResolver({}), [])
    # Default flags keep ligature characters, so a ligature glyph would show as U+FB0x.
    assert page.get_text().strip() == text


def test_text_box_arabic_still_shapes(tmp_path):
    doc, page = open_page(tmp_path)
    insert_text_box(page, text_box(text="مرحبا"), FontResolver({}), [])
    assert unicodedata.normalize("NFKC", page.get_text().strip()) == "مرحبا"


def first_baseline_offset(page, top):
    spans = [
        s
        for b in page.get_text("dict")["blocks"]
        for line in b.get("lines", [])
        for s in line["spans"]
        if s["text"].strip()
    ]
    return min(s["origin"][1] for s in spans) - top


@pytest.mark.parametrize(
    "size,line_height", [(14, 1.0), (14, 1.5), (28, 1.2)], ids=["14-lh1.0", "14-lh1.5", "28-lh1.2"]
)
def test_first_baseline_matches_css_line_box(tmp_path, size, line_height):
    doc, page = open_page(tmp_path)
    warnings = []
    box = text_box(
        text="Hxg",
        size=size,
        lineHeight=line_height,
        rect={"x0": 100, "y0": 100, "x1": 400, "y1": 100 + size * 3},
    )
    insert_text_box(page, box, FontResolver({}), warnings)
    span = next(
        s
        for b in page.get_text("dict")["blocks"]
        for line in b.get("lines", [])
        for s in line["spans"]
        if s["text"].strip()
    )
    ascent = span["ascender"]
    descent = -span["descender"]
    # CSS: the content area (ascent + descent) is centered in the line box.
    expected = size * (line_height - (ascent + descent)) / 2 + ascent * size
    # MuPDF centers the line with slightly different metrics than the span
    # reports (about 0.05em); the old paragraph margin was about 0.9em off.
    assert abs(first_baseline_offset(page, 100) - expected) < 0.1 * size
    assert warnings == []


def test_single_line_fits_a_tight_box_without_shrinking(tmp_path):
    doc, page = open_page(tmp_path)
    warnings = []
    insert_text_box(
        page,
        text_box(text="Tight", size=14, lineHeight=1.2, rect={"x0": 100, "y0": 100, "x1": 300, "y1": 120}),
        FontResolver({}),
        warnings,
    )
    assert warnings == []
    span = next(
        s
        for b in page.get_text("dict")["blocks"]
        for line in b.get("lines", [])
        for s in line["spans"]
        if s["text"].strip()
    )
    assert abs(span["size"] - 14) < 0.01
