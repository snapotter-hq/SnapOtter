import os
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_common import rect_dict  # noqa: E402
from pdfedit_fixtures import make_tight_leading_pdf  # noqa: E402
from pdfedit_redact import (  # noqa: E402
    apply_redactions,
    find_text,
    match_ranges,
    no_match_warnings,
    apply_text_edit_removals,
    filter_redacted_edits,
)

def line_texts(page):
    """Each visual line (chars sharing a top edge, left to right) with its
    text, from the same extraction inspect uses. MuPDF may split a line in
    two once a span in the middle is removed, so lines are merged by y."""
    flags = fitz.TEXT_PRESERVE_WHITESPACE | fitz.TEXT_MEDIABOX_CLIP
    by_y = {}
    for block in page.get_text("rawdict", flags=flags)["blocks"]:
        for line in block.get("lines", []):
            chars = [c for span in line["spans"] for c in span["chars"]]
            by_y.setdefault(round(line["bbox"][1], 2), []).extend(chars)
    lines = []
    for y in sorted(by_y):
        chars = sorted(by_y[y], key=lambda c: c["bbox"][0])
        lines.append((y, "".join(c["c"] for c in chars), chars))
    return lines


def spans(page):
    flags = fitz.TEXT_PRESERVE_WHITESPACE | fitz.TEXT_MEDIABOX_CLIP
    out = []
    for block in page.get_text("dict", flags=flags)["blocks"]:
        for line in block.get("lines", []):
            out.extend(line["spans"])
    return out


def edit_for(span, **extra):
    edit = {
        "id": "e1",
        "pageId": "p1",
        "type": "textEdit",
        "bbox": rect_dict(fitz.Rect(span["bbox"])),
        "origin": {"x": span["origin"][0], "y": span["origin"][1]},
        "dir": [1, 0],
        "originalText": span["text"],
        "text": "replacement",
        "font": {"family": "original", "bold": False, "italic": False},
        "originalFont": {"name": span["font"], "xref": None, "flags": span["flags"]},
        "size": span["size"],
        "color": "#000000",
        "ocr": False,
    }
    edit.update(extra)
    return edit


def mixed_tight_page(lead=11.5):
    """Three 11pt lines at tight leading; the middle line is three spans
    ("Tight ", bold "number", " 2") so the edited span has neighbours on its
    own line as well as above and below."""
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Tight line number 1", fontsize=11, fontname="helv")
    x = 72
    for text, font in (("Tight ", "helv"), ("number", "hebo"), (" 2", "helv")):
        page.insert_text((x, 100 + lead), text, fontsize=11, fontname=font)
        x += fitz.get_text_length(text, fontname=font, fontsize=11)
    page.insert_text((72, 100 + 2 * lead), "Tight line number 3", fontsize=11, fontname="helv")
    return doc, page


def test_text_edit_in_the_middle_line_leaves_neighbours_intact(tmp_path):
    doc = fitz.open(make_tight_leading_pdf(tmp_path))
    page = doc[0]
    before = line_texts(page)
    middle = next(s for s in spans(page) if s["text"] == "Tight line number 2")

    survivors, warnings = apply_text_edit_removals(page, [edit_for(middle)])

    assert warnings == []
    assert [e["id"] for e in survivors] == ["e1"]
    after = line_texts(page)
    assert [t for _, t, _ in after] == [before[0][1], before[2][1]]
    # Byte-identical neighbours: same chars at the same boxes.
    assert after[0][2] == before[0][2]
    assert after[1][2] == before[2][2]
    assert "number 2" not in page.get_text()


@pytest.mark.parametrize("lead", [11.0, 11.5])
def test_edited_span_neighbours_on_its_own_line_survive(lead):
    _, page = mixed_tight_page(lead)
    before = line_texts(page)
    bold = next(s for s in spans(page) if s["text"] == "number")

    survivors, warnings = apply_text_edit_removals(page, [edit_for(bold)])

    assert warnings == [] and len(survivors) == 1
    after = line_texts(page)
    assert after[0][2] == before[0][2]
    assert after[2][2] == before[2][2]
    assert after[1][1] == "Tight  2"


def test_punctuation_and_descenders_are_removed_too():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "above gjpqy", fontsize=11, fontname="helv")
    page.insert_text((72, 111.5), "a._,'-~gjy_", fontsize=11, fontname="tiro")
    page.insert_text((72, 123), "below Ápq", fontsize=11, fontname="helv")
    span = next(s for s in spans(page) if s["text"] == "a._,'-~gjy_")
    apply_text_edit_removals(page, [edit_for(span)])
    assert [t for _, t, _ in line_texts(page)] == ["above gjpqy", "below Ápq"]


def test_missing_span_warns_and_is_skipped(tmp_path):
    doc = fitz.open(make_tight_leading_pdf(tmp_path))
    page = doc[0]
    middle = next(s for s in spans(page) if s["text"] == "Tight line number 2")
    wrong_text = edit_for(middle, id="t", originalText="Something else")
    far = edit_for(middle, id="f", bbox={"x0": 300, "y0": 500, "x1": 400, "y1": 515})

    survivors, warnings = apply_text_edit_removals(page, [wrong_text, far])

    assert survivors == []
    assert [(w["code"], w["objectId"]) for w in warnings] == [
        ("SPAN_NOT_FOUND", "t"),
        ("SPAN_NOT_FOUND", "f"),
    ]
    assert len(line_texts(page)) == 3


def test_rotated_page_is_refused(tmp_path):
    doc = fitz.open(make_tight_leading_pdf(tmp_path))
    page = doc[0]
    page.set_rotation(90)
    with pytest.raises(RuntimeError):
        apply_text_edit_removals(page, [])
    with pytest.raises(RuntimeError):
        apply_redactions(page, [], [])


def test_text_edit_keeps_links_and_pending_redaction_annots(tmp_path):
    doc = fitz.open(make_tight_leading_pdf(tmp_path))
    page = doc[0]
    middle = next(s for s in spans(page) if s["text"] == "Tight line number 2")
    page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(middle["bbox"]), "uri": "https://e.x"})
    pending = page.search_for("number 3")[0]
    page.add_redact_annot(pending)
    page = doc.reload_page(page)

    apply_text_edit_removals(page, [edit_for(middle)])

    assert [link["uri"] for link in page.get_links()] == ["https://e.x"]
    assert [a.type[1] for a in page.annots()] == ["Redact"]
    assert "Tight line number 3" in page.get_text()


def solid_png(tmp_path, rgb, size=(200, 100), name="bg.png"):
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, *size), False)
    pix.set_rect(pix.irect, rgb)
    path = os.path.join(str(tmp_path), name)
    pix.save(path)
    return path


def image_pixel(doc, page, x, y):
    """The color of the page's (only) image at page point (x, y); the image
    covers the whole page."""
    xref = page.get_images()[0][0]
    pix = fitz.Pixmap(doc, xref)
    if pix.alpha:
        pix = fitz.Pixmap(pix, 0)
    sx = int(x / page.rect.width * pix.width)
    sy = int(y / page.rect.height * pix.height)
    return pix.pixel(sx, sy)


def ocr_page(tmp_path):
    """A 'scanned' page: a pale yellow image with a dark word painted on it,
    covered by an invisible OCR text layer, like ocrmypdf output."""
    doc = fitz.open()
    page = doc.new_page(width=400, height=200)
    page.insert_image(page.rect, filename=solid_png(tmp_path, (250, 240, 200), (400, 200)))
    page.draw_rect(fitz.Rect(100, 90, 160, 100), color=None, fill=(0.1, 0.1, 0.1))
    page.insert_text((100, 100), "Scanned", fontsize=14, fontname="helv", render_mode=3)
    path = os.path.join(str(tmp_path), "ocr.pdf")
    doc.save(path)
    doc.close()
    # Bake the dark "word" into the image so the repaint has image pixels to change.
    src = fitz.open(path)
    pix = src[0].get_pixmap(dpi=72)
    img = os.path.join(str(tmp_path), "scan.png")
    pix.save(img)
    out = fitz.open()
    page = out.new_page(width=400, height=200)
    page.insert_image(page.rect, filename=img)
    page.insert_text((100, 100), "Scanned", fontsize=14, fontname="helv", render_mode=3)
    return out, page


def test_ocr_edit_repaints_background(tmp_path):
    doc, page = ocr_page(tmp_path)
    span = next(s for s in spans(page) if s["text"] == "Scanned")
    word_pixel = image_pixel(doc, page, 130, 95)
    assert word_pixel != (250, 240, 200)

    survivors, warnings = apply_text_edit_removals(page, [edit_for(span, ocr=True)])

    assert warnings == [] and len(survivors) == 1
    assert "Scanned" not in page.get_text()
    rendered = page.get_pixmap()
    assert rendered.pixel(130, 95) == (250, 240, 200)
    # The repaint changed the image itself, not only drew over it.
    assert image_pixel(doc, page, 130, 95) != word_pixel


def secret_page(tmp_path):
    doc = fitz.open()
    page = doc.new_page(width=400, height=300)
    page.insert_image(page.rect, filename=solid_png(tmp_path, (255, 0, 0), (400, 300)))
    page.insert_text((50, 100), "public SECRETWORD public", fontsize=12, fontname="helv")
    page.insert_text((50, 200), "untouched line", fontsize=12, fontname="helv")
    return doc, page


def test_area_redaction_removes_text_and_image_pixels(tmp_path):
    doc, page = secret_page(tmp_path)
    hit = page.search_for("SECRETWORD")[0]
    obj = {
        "id": "r1",
        "pageId": "p1",
        "type": "redaction",
        "rects": [rect_dict(hit)],
        "fill": "#000000",
        "overlayText": "",
    }
    rects, _, _ = apply_redactions(page, [obj], [])

    assert rects == [hit]
    assert "SECRET" not in page.get_text()
    assert "untouched line" in page.get_text()
    center = (hit.tl + hit.br) / 2
    assert page.get_pixmap().pixel(int(center.x), int(center.y)) == (0, 0, 0)
    assert image_pixel(doc, page, center.x, center.y) != (255, 0, 0)
    assert image_pixel(doc, page, 10, 10) == (255, 0, 0)

    path = os.path.join(str(tmp_path), "redacted.pdf")
    doc.save(path, garbage=3, deflate=True)
    reopened = fitz.open(path)
    assert "SECRET" not in reopened[0].get_text()
    streams = b"".join(reopened.xref_stream(x) or b"" for x in reopened[0].get_contents())
    assert b"SECRET" not in streams


def test_overlay_text_is_written(tmp_path):
    doc, page = secret_page(tmp_path)
    hit = page.search_for("SECRETWORD")[0]
    obj = {
        "id": "r1",
        "pageId": "p1",
        "type": "redaction",
        "rects": [rect_dict(hit + (0, -4, 0, 4))],
        "fill": "#000000",
        "overlayText": "XX",
    }
    apply_redactions(page, [obj], [])
    assert "XX" in page.get_text()
    assert "SECRET" not in page.get_text()


def test_annotations_and_widgets_over_a_redaction_are_deleted(tmp_path):
    doc, page = secret_page(tmp_path)
    hit = page.search_for("SECRETWORD")[0]
    page.add_text_annot(hit.tl + (5, 2), "contains the secret")
    page.add_rect_annot(fitz.Rect(300, 250, 350, 280))
    widget = fitz.Widget()
    widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
    widget.field_name = "over"
    widget.rect = hit
    widget.field_value = "SECRETWORD"
    page.add_widget(widget)
    page.insert_link({"kind": fitz.LINK_URI, "from": hit, "uri": "https://secret.example"})
    page = doc.reload_page(page)

    apply_redactions(page, [{"id": "r", "rects": [rect_dict(hit)], "fill": "#000000"}], [])

    assert [a.type[1] for a in page.annots()] == ["Square"]
    assert list(page.widgets()) == []
    assert page.get_links() == []


def test_search_whole_word_and_case(tmp_path):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "art cart Art artist art.", fontsize=12, fontname="helv")

    rects, _, _ = apply_redactions(page, [], [{"query": "art", "wholeWord": True, "fill": "#000000"}])
    assert len(rects) == 3
    # "art." is the whole word "art" followed by punctuation, which stays.
    assert page.get_text().split() == ["cart", "artist", "."]

    page = doc.new_page()
    page.insert_text((72, 100), "art cart Art artist art.", fontsize=12, fontname="helv")
    rects, _, _ = apply_redactions(
        page, [], [{"query": "Art", "wholeWord": True, "caseSensitive": True, "fill": "#000000"}]
    )
    assert len(rects) == 1
    assert page.get_text().split() == ["art", "cart", "artist", "art."]


def test_search_spans_line_breaks_and_extra_whitespace():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Name: John", fontsize=12, fontname="helv")
    page.insert_text((72, 114), "Smith  lives here", fontsize=12, fontname="helv")
    rects, _, _ = apply_redactions(page, [], [{"query": "john   smith", "fill": "#000000"}])
    assert len(rects) == 2
    assert page.get_text().split() == ["Name:", "lives", "here"]


def test_search_redaction_under_tight_leading_keeps_neighbour_lines(tmp_path):
    doc = fitz.open(make_tight_leading_pdf(tmp_path))
    page = doc[0]
    apply_redactions(page, [], [{"query": "number 2", "fill": "#000000"}])
    texts = [t for _, t, _ in line_texts(page)]
    assert texts == ["Tight line number 1", "Tight line ", "Tight line number 3"]


def test_pending_redaction_annots_elsewhere_stay_pending(tmp_path):
    doc, page = secret_page(tmp_path)
    page.add_redact_annot(page.search_for("untouched")[0])
    page = doc.reload_page(page)
    hit = page.search_for("SECRETWORD")[0]
    apply_redactions(page, [{"id": "r", "rects": [rect_dict(hit)], "fill": "#000000"}], [])
    assert "untouched line" in page.get_text()
    assert [a.type[1] for a in page.annots()] == ["Redact"]


def test_no_redactions_is_a_no_op(tmp_path):
    doc, page = secret_page(tmp_path)
    assert apply_redactions(page, [], [{"query": "absent", "fill": "#000000"}]) == ([], [0], 0)
    assert "SECRETWORD" in page.get_text()


def test_text_edits_overlapping_redactions_are_filtered(tmp_path):
    doc = fitz.open(make_tight_leading_pdf(tmp_path))
    page = doc[0]
    all_spans = spans(page)
    edits = [edit_for(all_spans[0], id="a"), edit_for(all_spans[2], id="c")]
    kept, warnings = filter_redacted_edits(edits, [fitz.Rect(all_spans[0]["bbox"])])
    assert [e["id"] for e in kept] == ["c"]
    assert [(w["code"], w["objectId"]) for w in warnings] == [("TEXT_EDIT_REDACTED", "a")]

    # Under tight leading a redaction over line 2 touches the boxes of lines 1
    # and 3, but only an edit whose glyph band it covers is skipped.
    edits = [edit_for(s, id=str(i)) for i, s in enumerate(all_spans)]
    kept, warnings = filter_redacted_edits(edits, [fitz.Rect(all_spans[1]["bbox"])])
    assert [e["id"] for e in kept] == ["0", "2"]
    assert [w["objectId"] for w in warnings] == ["1"]


def test_two_hundred_search_hits_apply_quickly():
    import time

    doc = fitz.open()
    page = doc.new_page()
    for row in range(50):
        page.insert_text(
            (36, 30 + row * 14.5),
            "alpha secret beta secret gamma secret delta secret",
            fontsize=10,
            fontname="helv",
        )
    started = time.perf_counter()
    rects, _, _ = apply_redactions(page, [], [{"query": "secret", "fill": "#000000"}])
    elapsed = time.perf_counter() - started
    assert len(rects) == 200
    assert "secret" not in page.get_text()
    assert page.get_text().split().count("alpha") == 50
    assert elapsed < 2.0


def test_one_redaction_rect_per_matched_line(monkeypatch):
    import pdfedit_redact

    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Name: John", fontsize=12, fontname="helv")
    page.insert_text((72, 114), "Smith lives here", fontsize=12, fontname="helv")
    added = []
    original = fitz.Page.add_redact_annot

    def spy(self, *args, **kwargs):
        added.append(args[0])
        return original(self, *args, **kwargs)

    monkeypatch.setattr(fitz.Page, "add_redact_annot", spy)
    pdfedit_redact.apply_redactions(page, [], [{"query": "John Smith", "fill": "#000000"}])
    # Two text-removal bands plus two painted boxes, not one per character.
    assert len(added) == 4

    added.clear()
    page = doc.new_page()
    page.insert_text((72, 100), "Smith lives here", fontsize=12, fontname="helv")
    span = next(s for s in spans(page) if s["text"] == "Smith lives here")
    pdfedit_redact.apply_text_edit_removals(page, [edit_for(span)])
    assert len(added) == 1
    assert page.get_text() == ""


def one_line_page(text, font="helv"):
    """One line of text; font "cjk" embeds PyMuPDF's Droid Sans Fallback,
    which covers CJK and the Latin letters the folding tests need."""
    doc = fitz.open()
    page = doc.new_page()
    if font == "cjk":
        page.insert_font(fontname="cjk", fontbuffer=fitz.Font("cjk").buffer)
    page.insert_text((72, 100), text, fontsize=12, fontname=font)
    return doc, page


@pytest.mark.parametrize(
    "text,query",
    [
        ("Ort: Straße 5", "STRASSE"),
        ("Ort: STRASSE 5", "straße"),
        ("Gehe nach İstanbul heute", "istanbul"),
        ("Gehe nach istanbul heute", "İSTANBUL"),
    ],
)
def test_case_insensitive_search_uses_full_case_folding(text, query):
    # Base-14 helv is WinAnsi-encoded and cannot write the dotted capital I.
    _, page = one_line_page(text, font="cjk")
    assert page.get_text().strip() == text
    matches = find_text(page, query, whole_word=True)
    assert len(matches) == 1
    rects, hits, _ = apply_redactions(page, [], [{"query": query, "wholeWord": True, "fill": "#000000"}])
    assert hits == [1]
    remaining = page.get_text().split()
    assert remaining[0] in ("Ort:", "Gehe")
    assert not any(w.casefold().startswith(("stra", "ista", "i\u0307sta")) for w in remaining)


def test_case_sensitive_search_does_not_fold():
    _, page = one_line_page("Ort: Straße 5", font="cjk")
    assert find_text(page, "STRASSE", case_sensitive=True) == []
    assert len(find_text(page, "Straße", case_sensitive=True)) == 1


def test_line_end_hyphenation_is_joined_and_the_hyphen_removed():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "This is confiden-", fontsize=12, fontname="helv")
    page.insert_text((72, 114), "tial material", fontsize=12, fontname="helv")
    rects, hits, _ = apply_redactions(
        page, [], [{"query": "confidential", "wholeWord": True, "fill": "#000000"}]
    )
    assert hits == [1]
    assert len(rects) == 2
    assert page.get_text().split() == ["This", "is", "material"]


def test_hyphen_kept_when_the_query_has_it():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "a well-", fontsize=12, fontname="helv")
    page.insert_text((72, 114), "known name", fontsize=12, fontname="helv")
    assert len(find_text(page, "well- known")) == 1
    assert len(find_text(page, "wellknown")) == 1


def test_no_match_warnings_name_the_query():
    specs = [{"query": "found"}, {"query": "Nowhere Inc"}]
    warnings = no_match_warnings(specs, [3, 0])
    assert len(warnings) == 1
    assert warnings[0]["code"] == "REDACT_NO_MATCH"
    assert warnings[0]["objectId"] is None
    assert "Nowhere Inc" in warnings[0]["message"]


def test_whole_word_treats_cjk_as_word_boundaries():
    _, page = one_line_page("我喜欢苹果手机", font="cjk")
    assert len(find_text(page, "苹果", whole_word=True)) == 1
    _, page = one_line_page("りんごとバナナ", font="cjk")
    assert len(find_text(page, "バナナ", whole_word=True)) == 1
    # Latin words still need boundaries.
    _, page = one_line_page("artist")
    assert find_text(page, "art", whole_word=True) == []


def test_match_ranges_index_the_original_text():
    text = "Straße  Invoice, invoices; STRASSE"
    assert match_ranges(text, "invoice", whole_word=True) == [(8, 15)]
    assert match_ranges(text, "invoice") == [(8, 15), (17, 24)]
    assert match_ranges(text, "Invoice", case_sensitive=True) == [(8, 15)]
    assert [text[a:b] for a, b in match_ranges(text, "strasse")] == ["Straße", "STRASSE"]
    assert match_ranges(text, "straße invoice") == [(0, 15)]


def cropped_page():
    """A page whose CropBox hides its left part: "Visible target" sits inside
    the crop and "HIDDENWORD" outside it (still in the content stream)."""
    doc = fitz.open()
    page = doc.new_page(width=600, height=800)
    page.insert_text((40, 100), "HIDDENWORD", fontsize=12, fontname="helv")
    page.insert_text((300, 100), "Visible target here", fontsize=12, fontname="helv")
    page.set_cropbox(fitz.Rect(200, 50, 600, 800))
    return doc, page


def full_text(page):
    """Text on the whole MediaBox, CropBox restored afterwards."""
    crop = page.cropbox
    page.set_cropbox(page.mediabox)
    try:
        return page.get_text()
    finally:
        page.set_cropbox(crop)


def test_search_redacts_text_outside_the_crop_box():
    _, page = cropped_page()
    assert "HIDDENWORD" in full_text(page)
    crop = page.cropbox
    rects, hits, _ = apply_redactions(page, [], [{"query": "hiddenword", "fill": "#000000"}])
    assert hits == [1]
    assert "HIDDENWORD" not in full_text(page)
    assert page.cropbox == crop
    # Rects come back in the page's own (cropped) U-space: left of its origin.
    assert rects[0].x1 < 0


def test_area_rects_are_in_the_original_crop_frame():
    _, page = cropped_page()
    word = next(w for w in page.get_text("words") if w[4] == "target")
    target = fitz.Rect(word[:4])
    rects, _, _ = apply_redactions(
        page, [{"id": "r", "rects": [rect_dict(target)], "fill": "#000000"}], []
    )
    assert rects == [target]
    assert page.get_text().split() == ["Visible", "here"]
    assert "HIDDENWORD" in full_text(page)


@pytest.mark.parametrize("lead", [11.0, 11.5])
def test_text_marks_spare_neighbouring_lines(tmp_path, lead):
    doc = fitz.open()
    page = doc.new_page()
    for i, words in enumerate(("above line words", "middle SECRET line", "below line words")):
        page.insert_text((72, 100 + i * lead), words, fontsize=11, fontname="helv")
    word = next(w for w in page.get_text("words") if w[4] == "SECRET")
    # A selection box is as tall as the glyph boxes, which overlap at this leading.
    span = next(s for s in spans(page) if "SECRET" in s["text"])
    mark = fitz.Rect(word[0], span["bbox"][1], word[2], span["bbox"][3])
    obj = {"id": "t", "rects": [rect_dict(mark)], "fill": "#000000", "source": "text"}
    apply_redactions(page, [obj], [])
    assert [t for _, t, _ in line_texts(page)] == [
        "above line words",
        "middle  line",
        "below line words",
    ]


def test_area_marks_remove_everything_they_touch(tmp_path):
    doc = fitz.open()
    page = doc.new_page()
    for i, words in enumerate(("above", "middle SECRET line", "below")):
        page.insert_text((72, 100 + i * 11), words, fontsize=11, fontname="helv")
    span = next(s for s in spans(page) if "SECRET" in s["text"])
    obj = {"id": "a", "rects": [rect_dict(fitz.Rect(span["bbox"]))], "fill": "#000000"}
    _, _, removed = apply_redactions(page, [obj], [])
    assert removed == 0
    assert "SECRET" not in page.get_text()
    # The box touches the glyph boxes of both neighbours, which go too.
    assert "above" not in page.get_text() and "below" not in page.get_text()


def test_removed_count_reports_deleted_annotations(tmp_path):
    doc, page = secret_page(tmp_path)
    hit = page.search_for("SECRETWORD")[0]
    page.add_text_annot(hit.tl + (5, 2), "note")
    page.insert_link({"kind": fitz.LINK_URI, "from": hit, "uri": "https://e.x"})
    page = doc.reload_page(page)
    _, _, removed = apply_redactions(page, [], [{"query": "SECRETWORD", "fill": "#000000"}])
    assert removed == 2
