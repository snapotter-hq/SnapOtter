import json
import os
import subprocess
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_common import InputError  # noqa: E402
from pdfedit_fixtures import make_form_pdf, make_pdf  # noqa: E402
from pdfedit_pages import build_document  # noqa: E402

INSPECT = os.path.join(HERE, "..", "doc_editor_inspect.py")


def three_page_pdf(tmp_path, name="three.pdf"):
    return make_pdf(
        tmp_path,
        [{"text": [(72, 100, f"Page {i}", 12, "helv")]} for i in range(3)],
        name=name,
    )


def ref(pid, index, source="base", rotate=0, crop=None):
    return {
        "id": pid,
        "kind": "source",
        "source": source,
        "index": index,
        "rotate": rotate,
        "cropBox": crop,
    }


def texts(doc):
    return [page.get_text().strip() for page in doc]


def field_names(page):
    return [w.field_name for w in page.widgets()]


def test_reorder_changes_page_order(tmp_path):
    base = fitz.open(three_page_pdf(tmp_path))
    out, page_map, origin, _ = build_document(
        base, {}, {}, [ref("c", 2), ref("a", 0), ref("b", 1)]
    )
    assert texts(out) == ["Page 2", "Page 0", "Page 1"]
    assert page_map == {"c": 0, "a": 1, "b": 2}
    assert origin["c"] == ("base", 2)


def test_duplicate_keeps_both(tmp_path):
    base = fitz.open(three_page_pdf(tmp_path))
    out, page_map, _, _ = build_document(base, {}, {}, [ref("a", 1), ref("b", 1)])
    assert texts(out) == ["Page 1", "Page 1"]
    assert page_map == {"a": 0, "b": 1}


def test_blank_page_size(tmp_path):
    base = fitz.open(three_page_pdf(tmp_path))
    blank = {"id": "n", "kind": "blank", "width": 300, "height": 200, "rotate": 0, "cropBox": None}
    out, page_map, origin, _ = build_document(base, {}, {}, [ref("a", 0), blank])
    assert out[1].rect == fitz.Rect(0, 0, 300, 200)
    assert out[1].get_text() == ""
    assert origin["n"] == ("blank", None)


def test_rotation_is_absolute(tmp_path):
    path = make_pdf(
        tmp_path,
        [{"rotate": 90, "text": [(72, 100, "Turned", 12, "helv")]}, {}],
    )
    base = fitz.open(path)
    out, _, _, _ = build_document(base, {}, {}, [ref("a", 0, rotate=0), ref("b", 1, rotate=90)])
    assert out[0].rotation == 0
    assert out[1].rotation == 90


def test_insert_pages_from_second_pdf(tmp_path):
    base = fitz.open(three_page_pdf(tmp_path))
    other = fitz.open(
        make_pdf(tmp_path, [{"text": [(72, 100, "Other", 12, "helv")]}], name="other.pdf")
    )
    out, _, origin, _ = build_document(
        base, {"asset1": other}, {}, [ref("a", 0), ref("x", 0, source="asset1"), ref("b", 2)]
    )
    assert texts(out) == ["Page 0", "Other", "Page 2"]
    assert origin["x"] == ("asset1", 0)


def test_image_page_from_png(tmp_path):
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 40, 20), False)
    pix.set_rect(pix.irect, (255, 0, 0))
    png = os.path.join(str(tmp_path), "red.png")
    pix.save(png)
    base = fitz.open(three_page_pdf(tmp_path))
    img_ref = {
        "id": "img",
        "kind": "image",
        "assetId": "pic",
        "width": 400,
        "height": 200,
        "rotate": 0,
        "cropBox": None,
    }
    out, _, origin, _ = build_document(base, {}, {"pic": png}, [img_ref])
    page = out[0]
    assert page.rect == fitz.Rect(0, 0, 400, 200)
    assert len(page.get_images()) == 1
    assert page.get_pixmap().pixel(200, 100) == (255, 0, 0)
    assert origin["img"] == ("image", "pic")


def test_missing_assets_are_input_errors(tmp_path):
    base = fitz.open(three_page_pdf(tmp_path))
    with pytest.raises(InputError) as err:
        build_document(base, {}, {}, [ref("a", 0, source="nope")])
    assert err.value.code == "ASSET_MISSING"
    img_ref = {
        "id": "i",
        "kind": "image",
        "assetId": "gone",
        "width": 100,
        "height": 100,
        "rotate": 0,
        "cropBox": None,
    }
    with pytest.raises(InputError) as err:
        build_document(base, {}, {}, [img_ref])
    assert err.value.code == "ASSET_MISSING"
    with pytest.raises(InputError):
        build_document(base, {}, {}, [ref("a", 7)])


def crop_fixture(tmp_path):
    """A page whose MediaBox does not start at the origin and whose CropBox is
    already offset, so U-space, PDF user space and PyMuPDF's mediabox frame
    all differ. It has a blue square at U (100,100)-(120,120) and a word
    outside the crop that is about to be set."""
    doc = fitz.open()
    page = doc.new_page(width=600, height=800)
    doc.xref_set_key(page.xref, "MediaBox", "[10 20 610 820]")
    page = doc[0]
    page.set_cropbox(fitz.Rect(30, 40, 530, 740))
    # U-space is relative to the crop's top-left (30, 40) in the mediabox frame.
    page.draw_rect(fitz.Rect(100, 100, 120, 120), color=None, fill=(0, 0, 1))
    page.insert_text((100, 95), "Inside", fontsize=10, fontname="helv")
    page.insert_text((20, 400), "Outside", fontsize=10, fontname="helv")
    path = os.path.join(str(tmp_path), "crop.pdf")
    doc.save(path)
    doc.close()
    return path


def inspect_page(path):
    proc = subprocess.run(
        [sys.executable, INSPECT, json.dumps({"input": path, "includeDocument": False})],
        capture_output=True,
        text=True,
    )
    return json.loads(proc.stdout)["pages"][0]


@pytest.mark.parametrize("rotate", [0, 90])
def test_crop_box_in_u_space(tmp_path, rotate):
    base = fitz.open(crop_fixture(tmp_path))
    crop = {"x0": 80, "y0": 70, "x1": 300, "y1": 250}
    out, _, _, _ = build_document(base, {}, {}, [ref("a", 0, rotate=rotate, crop=crop)])
    page = out[0]
    assert page.rotation == rotate
    # The new crop is the old crop's top-left plus the U offset, in the mediabox frame.
    assert page.cropbox == fitz.Rect(110, 110, 330, 290)
    path = os.path.join(str(tmp_path), f"cropped-{rotate}.pdf")
    out.save(path)

    inspected = inspect_page(path)
    assert inspected["rotation"] == rotate
    assert inspected["rect"] == {"x0": 0.0, "y0": 0.0, "x1": 220.0, "y1": 180.0}
    words = {s["text"]: s["bbox"] for s in inspected["spans"]}
    assert "Outside" not in words
    # "Inside" started at U x=100 before the crop; the crop moved the origin by 80.
    assert words["Inside"]["x0"] == pytest.approx(20, abs=0.5)

    # The visible area: the blue square was at U (100,100)-(120,120), so after
    # cropping at (80,70) it renders at (20,30)-(40,50) of the unrotated page.
    reopened = fitz.open(path)
    vis = reopened[0]
    vis.set_rotation(0)
    pix = vis.get_pixmap()
    assert (pix.width, pix.height) == (220, 180)
    assert pix.pixel(30, 40) == (0, 0, 255)
    assert pix.pixel(10, 40) == (255, 255, 255)
    assert pix.pixel(30, 60) == (255, 255, 255)


def test_crop_box_is_clamped_to_the_media_box(tmp_path):
    base = fitz.open(crop_fixture(tmp_path))
    crop = {"x0": -100, "y0": -100, "x1": 5000, "y1": 5000}
    out, _, _, _ = build_document(base, {}, {}, [ref("a", 0, crop=crop)])
    assert out[0].cropbox == fitz.Rect(10, 0, 610, 800)


def test_empty_crop_box_is_an_input_error(tmp_path):
    base = fitz.open(crop_fixture(tmp_path))
    crop = {"x0": 5000, "y0": 5000, "x1": 6000, "y1": 6000}
    with pytest.raises(InputError):
        build_document(base, {}, {}, [ref("a", 0, crop=crop)])


def test_form_widgets_survive_reorder_and_duplicates_are_renamed(tmp_path):
    base = fitz.open(make_form_pdf(tmp_path))
    base.new_page(pno=0)
    base.new_page(pno=0)
    original = ["name", "agree", "choice", "choice", "country", "tags"]
    assert field_names(base[2]) == original

    out, _, _, _ = build_document(base, {}, {}, [ref("f", 2), ref("a", 0), ref("f2", 2)])
    assert field_names(out[0]) == original
    assert field_names(out[2]) == [
        "name#2",
        "agree#2",
        "choice#2",
        "choice#2",
        "country#2",
        "tags#2",
    ]
    assert out[0].first_widget.field_value == "Ada"
    # The source keeps its own names.
    assert field_names(base[2]) == original


def test_same_field_name_from_two_sources_is_renamed(tmp_path):
    base = fitz.open(make_form_pdf(tmp_path, name="a.pdf"))
    other = fitz.open(make_form_pdf(tmp_path, name="b.pdf"))
    out, _, _, _ = build_document(base, {"o": other}, {}, [ref("a", 0), ref("b", 0, source="o")])
    assert field_names(out[0])[0] == "name"
    assert field_names(out[1])[0] == "name#2"


def test_output_saves_and_reopens_with_fields(tmp_path):
    base = fitz.open(make_form_pdf(tmp_path))
    out, _, _, _ = build_document(base, {}, {}, [ref("a", 0), ref("b", 0)])
    path = os.path.join(str(tmp_path), "out.pdf")
    out.save(path, garbage=3, deflate=True)
    reopened = fitz.open(path)
    assert reopened.is_form_pdf
    assert len(list(reopened[1].widgets())) == 6
    assert field_names(reopened[1])[0] == "name#2"


def shared_image_pdf(tmp_path, pages=60):
    """Pages that all show one noisy image object (so it does not compress away)."""
    import random

    rng = random.Random(7)
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 300, 300), False)
    pix.set_rect(pix.irect, (255, 255, 255))
    for _ in range(4000):
        x, y = rng.randrange(300), rng.randrange(300)
        pix.set_pixel(x, y, (rng.randrange(256), rng.randrange(256), rng.randrange(256)))
    doc = fitz.open()
    xref = 0
    for i in range(pages):
        page = doc.new_page()
        if xref:
            page.insert_image(page.rect, xref=xref)
        else:
            xref = page.insert_image(page.rect, pixmap=pix)
        page.insert_text((72, 72), f"page {i}", fontsize=12, fontname="helv")
    path = os.path.join(str(tmp_path), "shared.pdf")
    doc.save(path, deflate=True)
    doc.close()
    return path


def saved_size(doc):
    # The way the apply orchestrator saves (Task 2.10).
    return len(doc.tobytes(garbage=3, deflate=True, deflate_images=True, deflate_fonts=True))


def test_reordered_pages_keep_sharing_resources(tmp_path):
    path = shared_image_pdf(tmp_path)
    in_order = [ref(f"p{i}", i) for i in range(60)]
    reversed_ = [ref(f"p{i}", i) for i in reversed(range(60))]
    shuffled = [ref(f"p{i}", i) for i in [*range(0, 60, 2), *range(1, 60, 2)]]
    sizes = []
    for refs in (in_order, reversed_, shuffled):
        out, _, _, _ = build_document(fitz.open(path), {}, {}, refs)
        sizes.append(saved_size(out))
        assert len({img[0] for page in out for img in page.get_images()}) == 1
    assert sizes[1] <= 2 * sizes[0]
    assert sizes[2] <= 2 * sizes[0]


def test_duplicated_pages_do_not_share_annotations(tmp_path):
    base = fitz.open(make_form_pdf(tmp_path))
    base[0].add_rect_annot(fitz.Rect(300, 300, 350, 350))
    out, _, _, _ = build_document(base, {}, {}, [ref("a", 0), ref("b", 0), ref("c", 0)])
    xrefs = [{x for x, _, _ in page.annot_xrefs()} for page in out]
    assert all(len(x) == 7 for x in xrefs)
    assert not (xrefs[0] & xrefs[1]) and not (xrefs[1] & xrefs[2]) and not (xrefs[0] & xrefs[2])
    first, second = out[0], out[1]
    second.first_annot.set_rect(fitz.Rect(10, 10, 20, 20))
    assert first.first_annot.rect != second.first_annot.rect


def test_duplicating_pages_of_an_encrypted_base(tmp_path):
    path = make_pdf(tmp_path, [{"text": [(72, 100, "Locked", 12, "helv")]}], password="pw")
    base = fitz.open(path)
    base.authenticate("pw")
    out, _, _, _ = build_document(base, {}, {}, [ref("a", 0), ref("b", 0)])
    assert texts(out) == ["Locked", "Locked"]


def annotated_source(tmp_path):
    """Page 1 of a 2-page PDF carries a Square, a FreeText, a link and two
    widgets; page 0 has a Circle so page 1's xrefs are not the first ones."""
    doc = fitz.open()
    doc.new_page().add_circle_annot(fitz.Rect(10, 10, 40, 40))
    page = doc.new_page()
    page.insert_text((72, 100), "Linked text", fontsize=12, fontname="helv")
    page.add_rect_annot(fitz.Rect(300, 300, 350, 350))
    page.add_freetext_annot(fitz.Rect(72, 400, 250, 440), "Note", fontsize=11)
    page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(72, 88, 140, 104), "uri": "https://e.x"})
    for name, box in (("first", (72, 500, 200, 520)), ("second", (72, 540, 200, 560))):
        widget = fitz.Widget()
        widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
        widget.field_name = name
        widget.rect = fitz.Rect(*box)
        page.add_widget(widget)
    path = os.path.join(str(tmp_path), "annotated.pdf")
    doc.save(path)
    doc.close()
    return path


def raw_rect(doc, xref):
    return [round(float(v), 2) for v in doc.xref_get_key(xref, "Rect")[1].strip("[]").split()]


def test_xref_map_follows_annotations_links_and_widgets(tmp_path):
    path = annotated_source(tmp_path)
    original = fitz.open(path)
    source_xrefs = {x: t for x, t, _ in original[1].annot_xrefs()}
    assert sorted(source_xrefs.values()) == sorted(
        [fitz.PDF_ANNOT_SQUARE, fitz.PDF_ANNOT_FREE_TEXT, fitz.PDF_ANNOT_LINK]
        + [fitz.PDF_ANNOT_WIDGET] * 2
    )

    base = fitz.open(path)
    out, page_map, _, xref_map = build_document(
        base, {}, {}, [ref("dup", 1), ref("zero", 0), ref("one", 1)]
    )
    assert set(xref_map) == {"dup", "zero", "one"}
    assert set(xref_map["zero"]) == {x for x, _, _ in original[0].annot_xrefs()}
    for pid in ("dup", "one"):
        mapping = xref_map[pid]
        assert set(mapping) == set(source_xrefs)
        page = out[page_map[pid]]
        on_page = {x: t for x, t, _ in page.annot_xrefs()}
        for src_xref, out_xref in mapping.items():
            assert on_page[out_xref] == source_xrefs[src_xref]
            assert raw_rect(out, out_xref) == raw_rect(original, src_xref)
    # Each duplicate has its own objects.
    assert not set(xref_map["dup"].values()) & set(xref_map["one"].values())


def test_xref_map_skips_entries_it_cannot_match(tmp_path):
    edited = fitz.open(annotated_source(tmp_path))
    page = edited[1]
    page.delete_link(page.get_links()[0])
    # A link to page 0, which is not in the output, so insert_pdf drops it.
    page.insert_link({"kind": fitz.LINK_GOTO, "from": fitz.Rect(72, 88, 140, 104), "page": 0})
    base = fitz.open("pdf", edited.tobytes())
    by_type = {t: x for x, t, _ in base[1].annot_xrefs()}

    out, _, _, xref_map = build_document(base, {}, {}, [ref("one", 1)])

    assert fitz.PDF_ANNOT_LINK not in {t for _, t, _ in out[0].annot_xrefs()}
    assert by_type[fitz.PDF_ANNOT_LINK] not in xref_map["one"]
    assert len(xref_map["one"]) == 4


def test_blank_and_image_pages_have_empty_xref_maps(tmp_path):
    base = fitz.open(three_page_pdf(tmp_path))
    blank = {"id": "n", "kind": "blank", "width": 300, "height": 200, "rotate": 0, "cropBox": None}
    _, _, _, xref_map = build_document(base, {}, {}, [blank])
    assert xref_map == {"n": {}}


def test_failed_build_closes_the_output(tmp_path, monkeypatch):
    base = fitz.open(make_pdf(tmp_path))
    import pymupdf

    created = []
    real_open = pymupdf.open

    def tracking_open(*args, **kwargs):
        doc = real_open(*args, **kwargs)
        created.append(doc)
        return doc

    monkeypatch.setattr(pymupdf, "open", tracking_open)
    refs = [{"id": "a", "kind": "source", "source": "base", "index": 5, "rotate": 0, "cropBox": None}]
    with pytest.raises(InputError):
        build_document(base, {}, {}, refs)
    assert created and all(doc.is_closed for doc in created)


def two_font_source(tmp_path):
    """Page 0 is plain helv; page 1 draws a rect first (so object numbers
    shift on copy) and uses two embedded fonts, F1 (a serif face) and F2 (a
    mono face)."""
    from pdfedit_fixtures import font_file_from_builtin

    serif = font_file_from_builtin(tmp_path, "tiro", "serif.otf")
    mono = font_file_from_builtin(tmp_path, "cour", "mono.otf")
    doc = fitz.open()
    doc.new_page().insert_text((72, 100), "Plain page", fontsize=12, fontname="helv")
    page = doc.new_page()
    page.draw_rect(fitz.Rect(50, 50, 100, 100), color=(1, 0, 0))
    page.insert_font(fontname="F1", fontfile=serif)
    page.insert_font(fontname="F2", fontfile=mono)
    page.insert_text((72, 200), "Serif words", fontsize=12, fontname="F1")
    page.insert_text((72, 240), "Mono words", fontsize=12, fontname="F2")
    path = os.path.join(str(tmp_path), "fonts.pdf")
    doc.save(path)
    doc.close()
    return path


def fonts_by_name(doc, index):
    return {f[4]: (f[0], f[3]) for f in doc[index].get_fonts()}


def test_font_xref_map_follows_embedded_fonts(tmp_path):
    path = two_font_source(tmp_path)
    original = fitz.open(path)
    source = fonts_by_name(original, 1)
    built = build_document(
        fitz.open(path), {}, {}, [ref("one", 1), ref("zero", 0), ref("dup", 1)]
    )
    out, page_map, _, _ = built
    font_map = built.font_xref_map
    assert set(font_map) == {"one", "zero", "dup"}
    assert set(font_map["zero"]) == {f[0] for f in original[0].get_fonts()}
    for pid in ("one", "dup"):
        mapping = font_map[pid]
        output = fonts_by_name(out, page_map[pid])
        for name in ("F1", "F2"):
            src_xref, basefont = source[name]
            assert mapping[src_xref] == output[name][0]
            assert output[name][1] == basefont
            assert out.extract_font(mapping[src_xref])[3] == original.extract_font(src_xref)[3]
    # The two fonts map to different objects, and xrefs really were renumbered.
    assert font_map["one"][source["F1"][0]] != font_map["one"][source["F2"][0]]
    assert any(k != v for k, v in font_map["one"].items())


def test_font_xref_map_skips_fonts_it_cannot_match(tmp_path):
    from pdfedit_pages import map_font_xrefs

    path = two_font_source(tmp_path)
    original = fitz.open(path)
    out = fitz.open(path)
    # Point the output's F2 at the F1 font object: no output font has F2's
    # (name, BaseFont) any more, so F2 stays unmapped while F1 still maps.
    f1 = fonts_by_name(out, 1)["F1"][0]
    resources = out.xref_get_key(out[1].xref, "Resources/Font")
    assert resources[0] == "dict"
    out.xref_set_key(out[1].xref, "Resources/Font/F2", f"{f1} 0 R")
    mapping = map_font_xrefs(original, 1, out, 1)
    assert mapping == {fonts_by_name(original, 1)["F1"][0]: f1}


def test_font_xref_map_skips_ambiguous_keys():
    from pdfedit_pages import _unique_fonts

    entries = [(5, "n/a", "Type1", "Helvetica", "F1", "", 0), (9, "n/a", "Type1", "Helvetica", "F1", "", 12)]
    assert _unique_fonts(entries) == {}
    entries = [(5, "n/a", "Type1", "Helvetica", "F1", "", 0), (5, "n/a", "Type1", "Helvetica", "F1", "", 12)]
    assert _unique_fonts(entries) == {("F1", "Helvetica"): 5}


def thread_facts(doc, page_index):
    """Comparable description of a page's annots: per annot its subtype,
    author, contents, dates, state, open flag, popup rect, and the author of
    its IRT parent and popup parent, resolved through xrefs on that page."""
    page = doc[page_index]
    on_page = {x for x, _, _ in page.annot_xrefs()}

    def key(xref, name):
        kind, value = doc.xref_get_key(xref, name)
        return value if kind != "null" else None

    def ref_xref(xref, name):
        kind, value = doc.xref_get_key(xref, name)
        if kind != "xref":
            return None
        target = int(value.split()[0])
        assert target in on_page, f"{name} of {xref} points off the page"
        return target

    facts = []
    for xref in sorted(on_page):
        irt, popup, parent = (ref_xref(xref, n) for n in ("IRT", "Popup", "Parent"))
        facts.append(
            (
                key(xref, "Subtype"),
                key(xref, "T"),
                key(xref, "Contents"),
                key(xref, "CreationDate"),
                key(xref, "M"),
                key(xref, "State"),
                key(xref, "StateModel"),
                key(xref, "Open"),
                key(xref, "Rect") if key(xref, "Subtype") == "/Popup" else None,
                key(irt, "T") if irt else None,
                key(irt, "Contents") if irt else None,
                key(popup, "Subtype") if popup else None,
                key(parent, "T") if parent else None,
            )
        )
    return sorted(facts, key=repr)


def test_comment_threads_and_popups_survive_the_build(tmp_path):
    from pdfedit_fixtures import make_thread_pdf

    path = make_thread_pdf(tmp_path)
    original = fitz.open(path)
    expected = thread_facts(original, 1)
    assert sum(1 for f in expected if f[0] == "/Popup") >= 1
    assert any(f[5] == "Accepted" for f in expected)
    assert any(f[1] == "Carol" and f[9] == "Bob" for f in expected)

    out, page_map, _, xref_map = build_document(
        fitz.open(path), {}, {}, [ref("one", 1), ref("zero", 0), ref("dup", 1)]
    )
    for pid in ("one", "dup"):
        assert thread_facts(out, page_map[pid]) == expected
        # Every source annot, replies and popups included, is in the xref map.
        assert set(xref_map[pid]) == {x for x, _, _ in original[1].annot_xrefs()}
    assert not set(xref_map["one"].values()) & set(xref_map["dup"].values())

    saved = os.path.join(str(tmp_path), "built.pdf")
    out.save(saved, garbage=4, deflate=True)
    reopened = fitz.open(saved)
    assert thread_facts(reopened, 0) == expected
    assert thread_facts(reopened, 2) == expected
    check = subprocess.run(["qpdf", "--check", saved], capture_output=True, text=True)
    assert check.returncode == 0, check.stdout + check.stderr
