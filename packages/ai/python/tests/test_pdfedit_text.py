import os
import sys
import unicodedata

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from doc_editor_inspect import font_entries, match_font  # noqa: E402
from pdfedit_common import int_to_hex  # noqa: E402
from pdfedit_fonts import FontResolver  # noqa: E402
from pdfedit_redact import apply_text_edit_removals  # noqa: E402
from pdfedit_text import expand_replace_all, insert_text_edits  # noqa: E402

# Real fonts with Arabic glyphs, used only to exercise the installed-font path.
ARABIC_FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansArabic-Regular.ttf",
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
]


def spans(page):
    out = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                if span["text"].strip():
                    out.append((line["dir"], span))
    return out


def find_span(page, text):
    return next(s for s in spans(page) if s[1]["text"] == text)


def edit_for(page, text, new, edit_id="e1", **overrides):
    """A textEdit for the span whose text is `text`, as the client builds it."""
    direction, span = find_span(page, text)
    xref, _ = match_font(font_entries(page), span["font"])
    b = span["bbox"]
    edit = {
        "id": edit_id,
        "pageId": "p0",
        "type": "textEdit",
        "bbox": {"x0": b[0], "y0": b[1], "x1": b[2], "y1": b[3]},
        "origin": {"x": span["origin"][0], "y": span["origin"][1]},
        "dir": list(direction),
        "originalText": span["text"],
        "text": new,
        "font": {"family": "original", "bold": False, "italic": False},
        "originalFont": {"name": span["font"], "xref": xref, "flags": span["flags"]},
        "size": span["size"],
        "color": int_to_hex(span["color"]),
        "ocr": False,
    }
    edit.update(overrides)
    return edit


def apply(page, edits, fonts=None, font_cache=None):
    found, warnings = apply_text_edit_removals(page, edits)
    assert len(found) == len(edits), warnings
    warnings = list(warnings)
    insert_text_edits(page, found, fonts or FontResolver({}), warnings, font_cache)
    return warnings


def words(page):
    return page.get_text("words")


def nfkc(s):
    return unicodedata.normalize("NFKC", s)


def one_page(text="Hello world", font="helv", size=11, at=(72, 100)):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text(at, text, fontsize=size, fontname=font)
    return doc, page


def test_new_text_sits_on_the_original_baseline():
    doc, page = one_page()
    _, original = find_span(page, "Hello world")
    edit = edit_for(page, "Hello world", "Goodbye world")
    warnings = apply(page, [edit])
    assert page.get_text().strip() == "Goodbye world"
    for w in words(page):
        assert abs(w[1] - original["bbox"][1]) <= 0.5
        assert abs(w[3] - original["bbox"][3]) <= 0.5
    _, new = find_span(page, "Goodbye world")
    assert new["origin"][0] == pytest.approx(original["origin"][0], abs=0.01)
    assert new["origin"][1] == pytest.approx(original["origin"][1], abs=0.01)
    # helv is not embedded, so it cannot be reused: the fallback is named.
    assert [w["code"] for w in warnings] == ["FONT_FALLBACK"]
    assert warnings[0]["objectId"] == "e1"


def test_size_and_color_come_from_the_edit():
    doc, page = one_page()
    apply(page, [edit_for(page, "Hello world", "Red text", size=14, color="#ff0000")])
    _, span = find_span(page, "Red text")
    assert span["size"] == pytest.approx(14)
    assert span["color"] == 0xFF0000


def test_empty_text_only_removes():
    doc, page = one_page("Keep this line")
    page.insert_text((72, 140), "Drop me", fontsize=11, fontname="helv")
    before = len(page.get_fonts())
    warnings = apply(page, [edit_for(page, "Drop me", "")])
    assert page.get_text().split() == ["Keep", "this", "line"]
    assert len(page.get_fonts()) == before
    assert warnings == []


@pytest.mark.parametrize(
    ("builtin", "flag", "expect"),
    [("hebo", 16, "Helvetica-Bold"), ("tiro", 4, "Times-Roman"), ("cour", 8, "Courier")],
)
def test_fallback_keeps_the_font_class_and_weight(builtin, flag, expect):
    doc, page = one_page("Styled", font=builtin)
    apply(page, [edit_for(page, "Styled", "Restyled")])
    _, span = find_span(page, "Restyled")
    assert span["font"] == expect
    assert span["flags"] & flag


def embedded_page(text="Hello world"):
    """A page whose text uses a fully embedded (not subset) font."""
    doc = fitz.open()
    page = doc.new_page()
    page.insert_font(fontname="F0", fontbuffer=fitz.Font("helv").buffer)
    page.insert_text((72, 100), text, fontsize=12, fontname="F0")
    page.insert_text((72, 130), "Second line", fontsize=12, fontname="F0")
    return doc, page


def test_original_embedded_font_is_reused_and_registered_once():
    doc, page = embedded_page()
    # PyMuPDF names the inserted font differently in BaseFont and in text
    # extraction, so inspect cannot match it; take the xref from the resource.
    xref = next(f[0] for f in page.get_fonts() if f[4] == "F0")
    edits = [
        edit_for(page, "Hello world", "Hallo Welt", "e1"),
        edit_for(page, "Second line", "Zweite Zeile", "e2"),
    ]
    for edit in edits:
        edit["originalFont"]["xref"] = xref
    _, original = find_span(page, "Hello world")
    warnings = apply(page, edits)
    assert warnings == []
    names = [f[4] for f in page.get_fonts()]
    assert names.count(f"E{xref}") == 1
    _, new = find_span(page, "Hallo Welt")
    assert new["font"] == original["font"]
    assert abs(new["bbox"][1] - original["bbox"][1]) <= 0.5
    assert find_span(page, "Zweite Zeile")[1]["font"] == original["font"]


def test_original_font_without_the_glyphs_falls_back():
    doc, page = embedded_page()
    edit = edit_for(page, "Hello world", "Hello 世界")
    edit["originalFont"]["xref"] = next(f[0] for f in page.get_fonts() if f[4] == "F0")
    warnings = apply(page, [edit])
    assert [w["code"] for w in warnings] == ["FONT_FALLBACK"]
    assert "世界" in page.get_text()


def test_cjk_replacement_uses_the_cjk_fallback_and_is_extractable():
    doc, page = one_page()
    edit = edit_for(page, "Hello world", "Hello 世界", font={"family": "noto-sans"})
    warnings = apply(page, [edit])
    assert warnings == []
    assert page.get_text().strip() == "Hello 世界"
    fonts = {s["font"] for _, s in spans(page)}
    assert "Helvetica" in fonts and len(fonts) == 2
    for w in words(page):
        assert abs(w[3] - 100) < 6


def rotated_page(text="Rotated line"):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((100, 400), text, fontsize=12, fontname="helv", rotate=90)
    return doc, page


def test_rotated_line_keeps_its_direction_and_origin():
    doc, page = rotated_page()
    original_dir, original = find_span(page, "Rotated line")
    assert original_dir == pytest.approx((0, -1))
    apply(page, [edit_for(page, "Rotated line", "Turned text")])
    direction, span = find_span(page, "Turned text")
    assert direction == pytest.approx((0, -1), abs=1e-3)
    assert span["origin"][0] == pytest.approx(original["origin"][0], abs=0.05)
    assert span["origin"][1] == pytest.approx(original["origin"][1], abs=0.05)
    assert abs(span["bbox"][0] - original["bbox"][0]) <= 0.5
    assert abs(span["bbox"][2] - original["bbox"][2]) <= 0.5


def test_rotated_line_with_two_font_runs_stays_on_one_line():
    doc, page = rotated_page()
    edit = edit_for(page, "Rotated line", "Mixed 世界", font={"family": "noto-sans"})
    apply(page, [edit])
    found = spans(page)
    assert {s["text"].strip() for _, s in found} == {"Mixed", "世界"}
    for direction, span in found:
        assert direction == pytest.approx((0, -1), abs=1e-3)
        assert span["origin"][0] == pytest.approx(100, abs=0.05)
    latin = next(s for _, s in found if s["text"].strip() == "Mixed")
    cjk = next(s for _, s in found if s["text"].strip() == "世界")
    assert cjk["origin"][1] < latin["origin"][1]


def rtl_words(page):
    return sorted(words(page), key=lambda w: -w[0])


def test_arabic_without_an_installed_font_is_shaped_right_to_left():
    doc, page = one_page()
    _, original = find_span(page, "Hello world")
    edit = edit_for(page, "Hello world", "مرحبا بك", font={"family": "noto-sans"})
    apply(page, [edit])
    # MuPDF's own Arabic fallback face draws it when no catalog font is
    # installed; extraction yields shaped presentation forms, so compare NFKC.
    ordered = [nfkc(w[4]) for w in rtl_words(page)]
    assert ordered == ["مرحبا", "بك"]
    line = spans(page)
    assert line[0][0] == pytest.approx((1, 0))
    assert line[0][1]["origin"][1] == pytest.approx(original["origin"][1], abs=0.5)
    right = max(w[2] for w in words(page))
    assert right == pytest.approx(original["bbox"][2], abs=1.5)


@pytest.mark.parametrize("text", ["שלום עולם", "สวัสดีครับ"])
def test_other_shaping_scripts_are_extractable(text):
    doc, page = one_page()
    apply(page, [edit_for(page, "Hello world", text, font={"family": "noto-sans"})])
    assert nfkc(page.get_text()).split() == text.split()


def test_devanagari_goes_through_the_shaper():
    doc, page = one_page()
    apply(page, [edit_for(page, "Hello world", "नमस्ते", font={"family": "noto-sans"})])
    fonts = {s["font"] for _, s in spans(page)}
    assert any("Devanagari" in f for f in fonts), fonts


def arabic_font():
    for path in ARABIC_FONT_CANDIDATES:
        if os.path.isfile(path) and fitz.Font(fontfile=path).has_glyph(ord("م")):
            return path
    return None


def test_arabic_uses_the_installed_catalog_font():
    path = arabic_font()
    if path is None:
        pytest.skip("no font file with Arabic glyphs on this machine")
    expected = fitz.Font(fontfile=path).name.replace(" ", "")
    doc, page = one_page()
    fonts = FontResolver({"noto-sans-arabic:regular": path})
    edit = edit_for(page, "Hello world", "مرحبا سلام", font={"family": "noto-sans"})
    apply(page, [edit], fonts)
    used = {s["font"] for _, s in spans(page)}
    assert any(expected.split("Regular")[0] in f.replace(" ", "") for f in used), used
    ordered = [nfkc(w[4]) for w in rtl_words(page)]
    assert "".join(ordered).replace(" ", "") == "مرحباسلام"
    assert ordered[0] == "مرحبا"


def test_rotated_arabic_follows_the_line_direction():
    doc, page = rotated_page()
    _, original = find_span(page, "Rotated line")
    apply(page, [edit_for(page, "Rotated line", "مرحبا بك", font={"family": "noto-sans"})])
    found = spans(page)
    assert found
    for direction, _ in found:
        assert direction == pytest.approx((0, -1), abs=1e-3)
    text = nfkc("".join(s["text"] for _, s in found)).replace(" ", "")
    assert sorted(text) == sorted("مرحبابك")
    # Right to left on an upward line: the line ends where the original did.
    top = min(s["bbox"][1] for _, s in found)
    assert top == pytest.approx(original["bbox"][1], abs=1.5)
    for _, span in found:
        assert span["origin"][0] == pytest.approx(original["origin"][0], abs=0.5)


def test_rotated_page_is_refused():
    doc, page = one_page()
    page.set_rotation(90)
    with pytest.raises(RuntimeError):
        insert_text_edits(page, [], FontResolver({}), [])


def three_invoice_pages():
    doc = fitz.open()
    for i in range(3):
        page = doc.new_page()
        page.insert_text((72, 100), f"Invoice {i + 1}", fontsize=11, fontname="helv")
        page.insert_text((72, 120), "Invoices are due, invoice now", fontsize=11, fontname="helv")
    return doc


def run_edits(doc, edits):
    for page in doc:
        mine = [e for e in edits if e["pageId"] == f"p{page.number}"]
        if mine:
            apply(page, mine)


def test_replace_all_whole_word_on_every_page():
    doc = three_invoice_pages()
    page_map = {f"p{i}": i for i in range(3)}
    specs = [{"find": "Invoice", "replace": "Bill", "caseSensitive": False, "wholeWord": True}]
    edits, skipped = expand_replace_all(doc, page_map, specs)
    assert skipped == 0
    assert len(edits) == 6
    assert all(e["font"]["family"] == "original" and e["type"] == "textEdit" for e in edits)
    assert len({e["id"] for e in edits}) == 6
    run_edits(doc, edits)
    for i, page in enumerate(doc):
        lines = page.get_text().splitlines()
        assert lines == [f"Bill {i + 1}", "Invoices are due, Bill now"]


def test_replace_all_case_sensitive_and_substrings():
    doc = three_invoice_pages()
    specs = [{"find": "Invoice", "replace": "Bill", "caseSensitive": True, "wholeWord": False}]
    edits, _ = expand_replace_all(doc, {"p0": 0}, specs)
    assert sorted(e["text"] for e in edits) == ["Bill 1", "Bills are due, invoice now"]
    assert {e["pageId"] for e in edits} == {"p0"}


def test_replace_all_specs_compose_into_one_edit_per_span():
    doc = three_invoice_pages()
    specs = [
        {"find": "Invoice", "replace": "Bill", "wholeWord": True},
        {"find": "bill", "replace": "Receipt"},
    ]
    edits, _ = expand_replace_all(doc, {"p0": 0}, specs)
    assert sorted(e["text"] for e in edits) == ["Invoices are due, Receipt now", "Receipt 1"]


def test_replace_all_counts_matches_across_spans():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Inv", fontsize=11, fontname="helv")
    x = 72 + fitz.get_text_length("Inv", fontname="helv", fontsize=11)
    page.insert_text((x, 100), "oice due", fontsize=11, fontname="tiro")
    edits, skipped = expand_replace_all(doc, {"p0": 0}, [{"find": "invoice", "replace": "Bill"}])
    assert edits == []
    assert skipped == 1


def test_replace_all_reads_rotated_pages_unrotated():
    doc = three_invoice_pages()
    doc[0].set_rotation(90)
    edits, _ = expand_replace_all(doc, {"p0": 0}, [{"find": "Invoice 1", "replace": "Bill 1"}])
    assert doc[0].rotation == 90
    assert len(edits) == 1
    assert edits[0]["dir"] == pytest.approx([1, 0])
    assert edits[0]["origin"] == {"x": pytest.approx(72), "y": pytest.approx(100)}
    assert edits[0]["originalFont"]["flags"] == 0
    assert edits[0]["color"] == "#000000"


def test_replace_all_empty_replacement_removes():
    doc = three_invoice_pages()
    edits, _ = expand_replace_all(doc, {"p0": 0}, [{"find": "Invoice 1", "replace": ""}])
    run_edits(doc, edits)
    assert doc[0].get_text().splitlines() == ["Invoices are due, invoice now"]


SAVE = {"garbage": 3, "deflate": True, "deflate_images": True, "deflate_fonts": True}


def embedded_doc(pages):
    """A saved and reopened document whose pages share one embedded font, as
    the apply orchestrator sees an input file (no PyMuPDF font cache)."""
    doc = fitz.open()
    for _ in range(pages):
        page = doc.new_page()
        page.insert_font(fontname="F0", fontbuffer=fitz.Font("tiro").buffer)
        page.insert_text((72, 100), "Hello world", fontsize=12, fontname="F0")
    return fitz.open("pdf", doc.tobytes(**SAVE))


def edit_all_pages(doc):
    xref = next(f[0] for f in doc[0].get_fonts() if f[4] == "F0")
    cache = {}
    for page in doc:
        edit = edit_for(page, "Hello world", f"Hallo page {page.number + 1}", f"e{page.number}")
        edit["originalFont"]["xref"] = xref
        assert apply(page, [edit], font_cache=cache) == []
    return fitz.open("pdf", doc.tobytes(**SAVE))


def test_reused_original_font_is_embedded_once_per_document():
    copy = len(fitz.Font("tiro").buffer)
    one_base = len(embedded_doc(1).tobytes(**SAVE))
    one = edit_all_pages(embedded_doc(1))
    three_base = len(embedded_doc(3).tobytes(**SAVE))
    three = edit_all_pages(embedded_doc(3))
    grew_one = len(one.tobytes(**SAVE)) - one_base
    grew_three = len(three.tobytes(**SAVE)) - three_base
    assert grew_three < copy
    assert grew_three - grew_one < copy * 0.05
    for page in three:
        assert page.get_text().strip() == f"Hallo page {page.number + 1}"
    new_fonts = {f[0] for page in three for f in page.get_fonts() if f[4].startswith("E")}
    assert len(new_fonts) == 1


def test_later_pages_reference_the_font_instead_of_inserting_it(monkeypatch):
    # MuPDF also dedupes identical font buffers within one session; the cache
    # makes the once-per-document embedding independent of that.
    calls = []
    original_insert_font = fitz.Page.insert_font

    def counting(self, *args, **kwargs):
        # insert_text calls insert_font by name alone; only a call with font
        # data can embed a copy.
        if kwargs.get("fontbuffer") or kwargs.get("fontfile"):
            calls.append(kwargs.get("fontname"))
        return original_insert_font(self, *args, **kwargs)

    monkeypatch.setattr(fitz.Page, "insert_font", counting)
    out = edit_all_pages(embedded_doc(3))
    assert len([c for c in calls if c and c.startswith("E")]) == 1
    for page in out:
        assert page.get_text().strip() == f"Hallo page {page.number + 1}"


def test_catalog_fonts_are_embedded_once_per_document():
    doc = fitz.open()
    for _ in range(3):
        doc.new_page().insert_text((72, 100), "Hello world", fontsize=12, fontname="helv")
    cache = {}
    for page in doc:
        edit = edit_for(page, "Hello world", "Hello 世界", font={"family": "noto-sans"})
        apply(page, [edit], font_cache=cache)
    cjk = {f[0] for page in doc for f in page.get_fonts() if f[3] != "Helvetica"}
    assert len(cjk) == 1
    for page in doc:
        assert page.get_text().strip() == "Hello 世界"


def two_span_line(second_at=None):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Total:", fontsize=11, fontname="helv")
    x = second_at or 72 + fitz.get_text_length("Total: ", fontname="helv", fontsize=11)
    page.insert_text((x, 100), "42", fontsize=11, fontname="tibo")
    return doc, page


def test_longer_text_running_into_the_next_span_warns():
    doc, page = two_span_line()
    warnings = apply(page, [edit_for(page, "Total:", "Grand total:", "e7")])
    overflow = [w for w in warnings if w["code"] == "TEXT_OVERFLOW"]
    assert len(overflow) == 1
    assert overflow[0]["objectId"] == "e7"
    assert "overlaps" in overflow[0]["message"]


def test_longer_text_with_room_after_it_does_not_warn():
    doc, page = two_span_line(second_at=400)
    warnings = apply(page, [edit_for(page, "Total:", "Grand total:")])
    assert "TEXT_OVERFLOW" not in [w["code"] for w in warnings]


def test_shorter_text_does_not_warn():
    doc, page = two_span_line()
    warnings = apply(page, [edit_for(page, "Total:", "Sum:")])
    assert "TEXT_OVERFLOW" not in [w["code"] for w in warnings]


def test_text_on_other_lines_does_not_count_as_overflow():
    doc, page = one_page("Short")
    page.insert_text((100, 112), "Below the edited line", fontsize=11, fontname="helv")
    warnings = apply(page, [edit_for(page, "Short", "A much longer replacement")])
    assert "TEXT_OVERFLOW" not in [w["code"] for w in warnings]


def test_shaped_text_running_into_the_next_span_warns():
    doc, page = two_span_line()
    edit = edit_for(page, "Total:", "नमस्ते दुनिया नमस्ते", font={"family": "noto-sans"})
    warnings = apply(page, [edit])
    assert "TEXT_OVERFLOW" in [w["code"] for w in warnings]


def test_shaped_mixed_text_extracts_latin_without_ligatures():
    doc, page = one_page()
    apply(page, [edit_for(page, "Hello world", "office مرحبا", font={"family": "noto-sans"})])
    text = page.get_text()
    assert "office" in text
    assert not any("ﬀ" <= c <= "ﬆ" for c in text)
    assert "مرحبا" in nfkc(text)
