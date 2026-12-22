"""Document-level operations for the pdf editor: bookmarks, metadata, page
labels, header/footer, Bates numbers, watermark, attachments, flatten, scrub.

Page ranges are 1-based over OUTPUT pages. Header, footer, Bates and watermark
draw on pages the orchestrator has set to rotation 0, and take each page's FINAL
/Rotate as an argument: the text is laid out in the displayed frame (what the
reader sees, so "top" is the top of the screen) on a scratch page, then placed
turned back by the page's rotation, so it reads upright whatever /Rotate is.
Text goes through pdfedit_content.insert_text_box, so fonts, fallback and
shaping behave exactly as they do for text boxes.
"""

import math
import os

from pdfedit_common import InputError, load_fitz, require_unrotated
from pdfedit_content import _open_image, _turned_box, insert_image, insert_text_box

# Most tiles one watermark may place per page; wider spacing is used beyond it.
MAX_TILES = 400
_LINE_HEIGHT = 1.2
_BOX_SLACK = 1.5
_POSITIONS = {
    "top-left": ("top", "left"),
    "top-center": ("top", "center"),
    "top-right": ("top", "right"),
    "bottom-left": ("bottom", "left"),
    "bottom-center": ("bottom", "center"),
    "bottom-right": ("bottom", "right"),
}


def _require_unrotated(page):
    require_unrotated(page, "pdfedit_docops")


def _selected_pages(pages, total, skip_first=False):
    """Zero-based indexes of the output pages a `pages` range selects."""
    if pages == "all" or pages is None:
        first, last = 1, total
    else:
        first, last = max(1, int(pages["from"])), min(total, int(pages["to"]))
    return [i for i in range(first - 1, last) if not (skip_first and i == 0)]


def _check_rotations(doc, rotations):
    if len(rotations) != doc.page_count:
        raise InputError("a final rotation is needed for every page", "INVALID_SETTINGS")
    for r in rotations:
        if r not in (0, 90, 180, 270):
            raise InputError(f"invalid page rotation: {r}", "INVALID_SETTINGS")


def _displayed_size(page, rotation):
    width, height = page.rect.width, page.rect.height
    return (height, width) if rotation in (90, 270) else (width, height)


def _place_scratch(page, rotation, scratch, overlay):
    """Put the scratch page (displayed frame) on the unrotated page, turned so
    it reads upright once /Rotate is applied. The turn is counter-clockwise
    for show_pdf_page, which is the inverse of the page's clockwise /Rotate."""
    page.show_pdf_page(page.rect, scratch, 0, overlay=overlay, rotate=rotation)


def _stamp_page(page, rotation, overlay, draw):
    """Lay out with `draw(scratch_page)` in the displayed frame, then place it."""
    fitz = load_fitz()
    _require_unrotated(page)
    width, height = _displayed_size(page, rotation)
    scratch = fitz.open()
    try:
        draw(scratch.new_page(width=width, height=height))
        _place_scratch(page, rotation, scratch, overlay)
    finally:
        scratch.close()


def _text_obj(rect_dict, text, style, align="left", rotation=0, opacity=1.0):
    return {
        "id": "docops",
        "rect": rect_dict,
        "rotation": rotation,
        "text": text,
        "font": style["font"],
        "size": float(style["size"]),
        "color": style["color"],
        "align": align,
        "lineHeight": _LINE_HEIGHT,
        "underline": False,
        "background": None,
        "border": None,
        "opacity": opacity,
        "mode": "content",
    }


def _box(x0, y0, x1, y1):
    return {"x0": x0, "y0": y0, "x1": x1, "y1": y1}


def _fill_tokens(text, number, total, date, title):
    # Plain replace, not str.format: user text may contain other braces.
    return (
        text.replace("{page}", str(number))
        .replace("{pages}", str(total))
        .replace("{date}", date or "")
        .replace("{title}", title or "")
    )


def _doc_title(doc, title):
    if title is not None:
        return title
    return (doc.metadata or {}).get("title") or ""


def draw_header_footer(doc, spec, fonts, rotations, date, title=None, warnings=None):
    """Header and footer (left/center/right each) on the selected pages.

    `rotations[i]` is output page i's final /Rotate. Tokens: {page} (output
    page number), {pages}, {date} (the ISO date passed in), {title}."""
    warnings = [] if warnings is None else warnings
    _check_rotations(doc, rotations)
    total = doc.page_count
    title = _doc_title(doc, title)
    margin = float(spec["margin"])
    line = float(spec["size"]) * _LINE_HEIGHT * _BOX_SLACK
    for i in _selected_pages(spec["pages"], total, spec["skipFirst"]):
        page = doc[i]

        def draw(sp, i=i):
            for band, top in (("header", margin), ("footer", sp.rect.height - margin - line)):
                for align in ("left", "center", "right"):
                    text = _fill_tokens(spec[band][align], i + 1, total, date, title)
                    if not text.strip():
                        continue
                    box = _box(margin, top, sp.rect.width - margin, top + line)
                    insert_text_box(sp, _text_obj(box, text, spec, align), fonts, warnings)

        _stamp_page(page, rotations[i], True, draw)
    return warnings


def bates_label(bates, ordinal):
    """prefix + zero-padded number + suffix for the ordinal-th stamped page (0-based)."""
    number = str(int(bates["start"]) + ordinal).zfill(int(bates["digits"]))
    return f"{bates['prefix']}{number}{bates['suffix']}"


def draw_bates(doc, spec, fonts, rotations, warnings=None):
    """A Bates number on each selected page. Numbering starts at `start` on the
    first selected page and counts selected pages."""
    warnings = [] if warnings is None else warnings
    _check_rotations(doc, rotations)
    margin = float(spec["margin"])
    line = float(spec["size"]) * _LINE_HEIGHT * _BOX_SLACK
    vertical, align = _POSITIONS[spec["position"]]
    for ordinal, i in enumerate(_selected_pages(spec["pages"], doc.page_count)):
        label = bates_label(spec, ordinal)

        def draw(sp, label=label):
            top = margin if vertical == "top" else sp.rect.height - margin - line
            box = _box(margin, top, sp.rect.width - margin, top + line)
            insert_text_box(sp, _text_obj(box, label, spec, align), fonts, warnings)

        _stamp_page(doc[i], rotations[i], True, draw)
    return warnings


def _text_size(fonts, text, style, size):
    """(width, height) of the text on its longest line, from real glyph advances."""
    spec = style["font"]
    family = spec["family"] if spec["family"] != "original" else "noto-sans"
    width = 0.0
    lines = text.split("\n")
    for line in lines:
        w = sum(
            fonts.font_by_key(key)[0].text_length(run, fontsize=size)
            for run, key in fonts.segment(line, family, bool(spec.get("bold")), bool(spec.get("italic")))
        )
        width = max(width, w)
    return width + size * 2, len(lines) * size * _LINE_HEIGHT + size * 0.6


def _instance(fonts, spec, asset_paths, view, warnings):
    """One watermark instance on its own scratch doc, sized to its turned
    bounding box. Returns (doc, (width, height))."""
    fitz = load_fitz()
    vw, vh = view
    angle = float(spec["rotation"])
    if spec["kind"] == "text":
        width, height = _text_size(fonts, spec["text"], spec, float(spec["size"]))
    else:
        path = asset_paths.get(spec["assetId"])
        if not path or not os.path.isfile(path):
            raise InputError(f"watermark image {spec['assetId']} is missing", "ASSET_MISSING")
        _raw, image = _open_image(path)
        iw, ih = image.size
        if spec["position"] == "tile":
            limit_w = limit_h = 0.25 * min(vw, vh)
        else:
            limit_w, limit_h = 0.6 * vw, 0.6 * vh
        k = min(limit_w / iw, limit_h / ih)
        width, height = iw * k, ih * k
    turned = _turned_box(fitz.Rect(0, 0, width, height), angle)
    inst = fitz.open()
    try:
        page = inst.new_page(width=turned.width, height=turned.height)
        cx, cy = turned.width / 2, turned.height / 2
        box = _box(cx - width / 2, cy - height / 2, cx + width / 2, cy + height / 2)
        if spec["kind"] == "text":
            obj = _text_obj(box, spec["text"], spec, "center", angle, float(spec["opacity"]))
            insert_text_box(page, obj, fonts, warnings)
        else:
            obj = {"assetId": spec["assetId"], "rect": box, "rotation": angle, "opacity": float(spec["opacity"])}
            insert_image(page, obj, asset_paths, warnings)
    except BaseException:
        inst.close()
        raise
    return inst, (turned.width, turned.height)


def _tile_origins(view, size, gap):
    """Top-left corners of the instances covering the view, grid centered."""
    vw, vh = view
    iw, ih = size
    step_x, step_y = iw + gap, ih + gap
    cols, rows = math.ceil(vw / step_x) + 1, math.ceil(vh / step_y) + 1
    if cols * rows > MAX_TILES:
        grow = math.sqrt(cols * rows / MAX_TILES)
        step_x, step_y = step_x * grow, step_y * grow
        cols, rows = math.ceil(vw / step_x) + 1, math.ceil(vh / step_y) + 1
    x_start = vw / 2 - iw / 2 - (cols // 2) * step_x
    y_start = vh / 2 - ih / 2 - (rows // 2) * step_y
    return [(x_start + c * step_x, y_start + r * step_y) for r in range(rows) for c in range(cols)]


def draw_watermark(doc, spec, fonts, rotations, asset_paths=None, warnings=None):
    """A text or image watermark on the selected pages.

    layer "under" draws beneath the existing page content (overlay=False);
    position "tile" repeats the instance in a grid. Opacity and rotation come
    from the spec. Pages of one size share one XObject."""
    fitz = load_fitz()
    warnings = [] if warnings is None else warnings
    asset_paths = asset_paths or {}
    _check_rotations(doc, rotations)
    overlay = spec["layer"] == "over"
    cache = {}
    try:
        for i in _selected_pages(spec["pages"], doc.page_count):
            page = doc[i]
            _require_unrotated(page)
            view = _displayed_size(page, rotations[i])
            key = (round(view[0], 2), round(view[1], 2), rotations[i])
            if key not in cache:
                inst, size = _instance(fonts, spec, asset_paths, view, warnings)
                scratch = fitz.open()
                try:
                    sp = scratch.new_page(width=view[0], height=view[1])
                    if spec["position"] == "tile":
                        gap = max(float(spec["size"]) * 2, 24) if spec["kind"] == "text" else 24
                        origins = _tile_origins(view, size, gap)
                    else:
                        origins = [((view[0] - size[0]) / 2, (view[1] - size[1]) / 2)]
                    for x, y in origins:
                        sp.show_pdf_page(fitz.Rect(x, y, x + size[0], y + size[1]), inst, 0)
                finally:
                    inst.close()
                cache[key] = scratch
            _place_scratch(page, rotations[i], cache[key], overlay)
    finally:
        for scratch in cache.values():
            scratch.close()
    return warnings


def set_bookmarks(doc, bookmarks, page_map, crop_shifts=None):
    """Replace the outline. `bookmarks` is the nested contract tree; `page_map`
    maps pageId to the output page index. Each bookmark's `y` is U-space (top of
    the source page's own crop box, y down); it defaults to the top of the page.
    `crop_shifts[index]` is the (dx, dy) a user crop moved output page index's
    frame by (from apply_crop_box), so y still lands where the editor showed it.

    set_toc ignores the crop box and misreads rotation, so it only builds the
    structure and each /Dest is rewritten with the exact PDF point."""
    fitz = load_fitz()
    rows, targets = [], []

    def walk(nodes, level):
        for node in nodes:
            if node["pageId"] not in page_map:
                raise InputError(f"bookmark {node['title']!r} targets a page that is not in the document", "INVALID_SETTINGS")
            index = int(page_map[node["pageId"]])
            rows.append([level, node["title"], index + 1])
            targets.append((index, float(node.get("y") or 0)))
            walk(node.get("children") or [], level + 1)

    walk(bookmarks, 1)
    doc.set_toc(rows)
    if not rows:
        return
    shifts = crop_shifts or {}
    for entry, (index, y) in zip(doc.get_toc(simple=False), targets, strict=True):
        page = doc[index]
        dy = shifts.get(index, (0, 0))[1]
        point = fitz.Point(0, y - dy) * ~page.transformation_matrix
        xref = entry[3]["xref"]
        doc.xref_set_key(xref, "Dest", f"[{page.xref} 0 R /XYZ {point.x:g} {point.y:g} 0]")
        doc.xref_set_key(xref, "A", "null")


def set_metadata(doc, meta):
    """Set title, author, subject and keywords; other Info keys are kept. XMP is
    dropped because a stale copy would override the new values in some readers."""
    current = dict(doc.metadata or {})
    for key in ("title", "author", "subject", "keywords"):
        current[key] = meta[key]
    doc.set_metadata(current)
    doc.del_xml_metadata()


def set_page_labels(doc, labels, page_map):
    """Label ranges starting at the given pages. style: D decimal, r/R roman,
    a/A letters, "" none (prefix only)."""
    rules = {}
    for label in labels:
        if label["startPageId"] not in page_map:
            raise InputError("a page label starts on a page that is not in the document", "INVALID_SETTINGS")
        index = int(page_map[label["startPageId"]])
        rules[index] = {
            "startpage": index,
            "prefix": label.get("prefix", ""),
            "style": label["style"],
            "firstpagenum": int(label.get("firstNumber", 1)),
        }
    # A label tree must cover page 0: PyMuPDF cannot read labels back otherwise
    # (a reorder or a deleted first page can leave the first range later on).
    if rules and 0 not in rules:
        rules[0] = {"startpage": 0, "prefix": "", "style": "D", "firstpagenum": 1}
    doc.set_page_labels([rules[k] for k in sorted(rules)])


def apply_attachments(doc, spec, asset_paths):
    """Remove named attachments, then add. Adding a name that exists replaces it,
    so applying the same ops twice gives the same file."""
    existing = list(doc.embfile_names())
    drop = {item["name"] for item in spec["add"]} | set(spec["remove"])
    drop &= set(existing)
    if drop:
        # embfile_del on any entry but the first leaves the remaining entries
        # pointing at the wrong file data (PyMuPDF 1.27). Deleting from the front
        # is safe, so every file is snapshotted, all are deleted, and the ones
        # to keep are added back.
        kept = []
        for name in existing:
            if name in drop:
                continue
            info = doc.embfile_info(name)
            kept.append((name, doc.embfile_get(name), info))
        while doc.embfile_names():
            doc.embfile_del(doc.embfile_names()[0])
        for name, data, info in kept:
            doc.embfile_add(
                name,
                data,
                filename=info.get("filename") or name,
                ufilename=info.get("ufilename") or name,
                desc=info.get("description") or "",
            )
    for item in spec["add"]:
        path = asset_paths.get(item["assetId"])
        if not path or not os.path.isfile(path):
            raise InputError(f"attachment {item['name']!r} is missing", "ASSET_MISSING")
        with open(path, "rb") as f:
            data = f.read()
        doc.embfile_add(item["name"], data, filename=item["name"], desc=item.get("description", ""))


def flatten(doc):
    """Burn annotations and form fields into the page content."""
    doc.bake(annots=True, widgets=True)


def scrub(doc):
    """Empty the Info dictionary and drop XMP."""
    doc.set_metadata({})
    doc.del_xml_metadata()

