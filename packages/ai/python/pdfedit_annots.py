"""Native annotations for the pdf editor: markup, notes, ink, shapes, stamps,
measurements, plus comment metadata (contents, replies, review status) and
patching or deleting existing annotations.

Every function needs the page at rotation 0 (the orchestrator turns it off and
restores it). Xrefs received here are OUTPUT xrefs: the orchestrator has
already translated them through build_document's xref_map.

Stamps are native Stamp annotations. PyMuPDF 1.27 builds the appearance stream
itself when add_stamp_annot gets image bytes, so text stamps are rendered to a
transparent PNG on a scratch page and image stamps are fitted onto a
transparent canvas of the stamp's aspect; both carry a real /AP and show in
every viewer. Quarter-turn rotation is written into the appearance form's
/Matrix (PyMuPDF's own /Rotate key is ignored by MuPDF and most viewers).
"""

import io
import math
import os
import re
from datetime import datetime

from pdfedit_common import (
    InputError,
    hex_to_rgb,
    load_fitz,
    point,
    quad,
    rect,
    require_unrotated,
    warning,
)
from pdfedit_content import _decoded_for_box, _open_image, _turned_box, delete_link_by_xref

# STAMP_PRESETS names map one to one onto PyMuPDF's fitz.STAMP_<name> constants.
_STATUS_STATE = {
    "accepted": "Accepted",
    "rejected": "Rejected",
    "completed": "Completed",
    "cancelled": "Cancelled",
}
_MARKUP_ADD = {
    "highlight": "add_highlight_annot",
    "underline": "add_underline_annot",
    "strikeout": "add_strikeout_annot",
    "squiggly": "add_squiggly_annot",
}
# Pixels per point for rasterized text stamps.
_STAMP_SCALE = 3
CLOUD_INTENSITY = 2
# Shared line-ending names (ops.ts LINE_ENDS) to PyMuPDF constants.
_LINE_END_CONSTANTS = {
    "None": "PDF_ANNOT_LE_NONE",
    "Square": "PDF_ANNOT_LE_SQUARE",
    "Circle": "PDF_ANNOT_LE_CIRCLE",
    "Diamond": "PDF_ANNOT_LE_DIAMOND",
    "OpenArrow": "PDF_ANNOT_LE_OPEN_ARROW",
    "ClosedArrow": "PDF_ANNOT_LE_CLOSED_ARROW",
    "Butt": "PDF_ANNOT_LE_BUTT",
    "ROpenArrow": "PDF_ANNOT_LE_R_OPEN_ARROW",
    "RClosedArrow": "PDF_ANNOT_LE_R_CLOSED_ARROW",
    "Slash": "PDF_ANNOT_LE_SLASH",
}


def _assert_unrotated(page):
    require_unrotated(page, "pdfedit_annots")


def pdf_date(iso):
    """'YYYY-MM-DD' or an ISO datetime to a PDF date string. A fixed input
    gives a fixed output, so repeated applies are byte-stable."""
    text = str(iso or "").strip().replace("Z", "+00:00")
    try:
        stamp = datetime.fromisoformat(text)
    except ValueError:
        raise InputError(f"invalid date: {iso!r}", "INVALID_SETTINGS") from None
    return "D:" + stamp.strftime("%Y%m%d%H%M%S")


def _reply_date(created_at, fallback):
    try:
        return pdf_date(created_at)
    except InputError:
        return fallback


def measure_label(value, unit, area=False):
    """The text written into a measurement: two decimals, then the unit
    (squared for areas). Matches toFixed(2) of the web label."""
    return f"{value:.2f} {unit}" + ("²" if area else "")


def measure_length(points, scale, closed=False):
    """Same math as measureLength in packages/shared/src/pdf-editor/geometry.ts."""
    total = 0.0
    for i in range(1, len(points)):
        total += math.dist(points[i - 1], points[i])
    if closed and len(points) > 2:
        total += math.dist(points[-1], points[0])
    return total / scale["pdfPoints"] * scale["value"]


def measure_area(points, scale):
    """Same math as measureArea in geometry.ts (shoelace formula, scaled)."""
    twice = 0.0
    for i, p in enumerate(points):
        q = points[(i + 1) % len(points)]
        twice += p[0] * q[1] - q[0] * p[1]
    ratio = scale["value"] / scale["pdfPoints"]
    return abs(twice) / 2 * ratio * ratio


def _xy(p):
    return (float(p["x"]), float(p["y"]))


def _find_annot(page, xref):
    for annot in page.annots():
        if annot.xref == xref:
            return annot
    return None


def _children(page, xref):
    """Reply and state annotations attached to `xref` through /IRT."""
    return [a for a in page.annots() if a.irt_xref == xref]


def _style(annot, color, fill=None, width=None, dash=None, opacity=1.0, clouds=-1):
    """Colors, border, opacity, then update() so the appearance is rebuilt."""
    annot.set_colors(stroke=hex_to_rgb(color), fill=hex_to_rgb(fill) if fill else None)
    dashes = [round(d) for d in dash or [] if round(d) > 0]
    border = {"clouds": clouds}
    if width is not None:
        border["width"] = float(width)
    if dashes:
        border["dashes"] = dashes
    annot.set_border(**border)
    if opacity < 1:
        annot.set_opacity(float(opacity))
    annot.update()


def _finish(annot, author, date, contents=None):
    """Author and dates, set last because update() can touch the mod date."""
    info = {"title": author, "creationDate": pdf_date(date), "modDate": pdf_date(date)}
    if contents is not None:
        info["content"] = contents
    annot.set_info(**info)


def _unlist_annot(page, xref):
    """Remove one annotation from the page's /Annots array (inline or indirect)."""
    doc = page.parent
    kind, value = doc.xref_get_key(page.xref, "Annots")
    holder = None
    if kind == "xref":
        holder = int(value.split()[0])
        kind, value = "array", doc.xref_object(holder, compressed=True)
    if kind != "array":
        return
    refs = [int(n) for n in re.findall(r"(\d+) 0 R", value) if int(n) != xref]
    text = "[" + " ".join(f"{n} 0 R" for n in refs) + "]"
    if holder is None:
        doc.xref_set_key(page.xref, "Annots", text)
    else:
        doc.update_object(holder, text)


def _quiet_reply(page, xref):
    """Make a reply a comment-list entry only: no popup, a zero-size /Rect so it
    draws nothing, and /RT /R. PyMuPDF's default /F 28 (Print, NoZoom,
    NoRotate) is what Acrobat writes for replies and is kept."""
    doc = page.parent
    kind, value = doc.xref_get_key(xref, "Popup")
    if kind == "xref":
        _unlist_annot(page, int(value.split()[0]))
        doc.xref_set_key(xref, "Popup", "null")
    kind, value = doc.xref_get_key(xref, "Rect")
    x0, y0 = value.strip("[]").split()[:2]
    doc.xref_set_key(xref, "Rect", f"[{x0} {y0} {x0} {y0}]")
    doc.xref_set_key(xref, "RT", "/R")


class PageKeeper:
    """Finishes a page's annotations once none will be added or updated.

    PyMuPDF regenerates a Text annotation's /Rect when another annotation is
    added or updated. The keeper snapshots the replies already on the page,
    tracks the ones this job creates, and settle() quiets only the created ones
    (no popup, zero rect, /RT /R) and restores the raw /Rect of the existing
    ones, so source replies keep their popups and rects. Polygon and polyline
    measures are tracked too: their labels are drawn into the appearance last,
    because a later annotation on the page would rebuild it."""

    def __init__(self, page):
        self.page = page
        doc = page.parent
        self.existing = {
            a.xref: doc.xref_get_key(a.xref, "Rect")[1] for a in page.annots() if a.irt_xref
        }
        self.created = set()
        self.measures = set()

    def track(self, xrefs):
        self.created.update(xrefs)

    def track_measure(self, xref):
        self.measures.add(xref)

    def settle(self):
        doc = self.page.parent
        alive = {x for x, _, _ in self.page.annot_xrefs()}
        for xref, raw in self.existing.items():
            if xref in alive and doc.xref_get_key(xref, "Rect")[1] != raw:
                doc.xref_set_key(xref, "Rect", raw)
        for xref in self.created:
            _quiet_reply(self.page, xref)
        for xref in self.measures:
            annot = _find_annot(self.page, xref)
            if annot is not None:
                refresh_measure(self.page, annot)


def _add_reply(page, parent, text, author, date_text, state=None, name=None):
    fitz = load_fitz()
    doc = page.parent
    r = parent.rect
    reply = page.add_text_annot(fitz.Point(r.x0, r.y0), text, icon="Comment")
    reply.set_irt_xref(parent.xref)
    if state:
        doc.xref_set_key(reply.xref, "StateModel", "/Review")
        doc.xref_set_key(reply.xref, "State", f"/{state}")
    if name:
        doc.xref_set_key(reply.xref, "NM", f"({name})")
    reply.set_info(title=author, creationDate=date_text, modDate=date_text)
    _quiet_reply(page, reply.xref)
    return reply.xref


def _delete_children(page, xref):
    for child in _children(page, xref):
        page.delete_annot(child)


def apply_meta(page, annot, meta, author, date):
    """Author, dates and comment metadata of one annotation.

    contents go to /Contents (a FreeText keeps its own text there), replies and
    a status become hidden Text annotations linked with /IRT; a status reply
    carries /StateModel /Review and /State. `replace_thread` first drops the
    replies already attached (patching an existing comment). Returns the xrefs
    of the reply annotations that were created."""
    contents = None
    if meta and meta.get("contents") and annot.type[0] != load_fitz().PDF_ANNOT_FREE_TEXT:
        contents = meta["contents"]
    _finish(annot, author, date, contents)
    created = []
    if not meta:
        return created
    for reply in meta.get("replies", []):
        created.append(
            _add_reply(
                page,
                annot,
                reply["contents"],
                author,
                _reply_date(reply.get("createdAt"), pdf_date(date)),
                name=reply["id"],
            )
        )
    status = meta.get("status", "none")
    if status in _STATUS_STATE:
        created.append(
            _add_reply(page, annot, "", author, pdf_date(date), state=_STATUS_STATE[status])
        )
    return created


def _set_contents(doc, xref, text):
    """/Contents as given, an empty string included (set_info ignores that)."""
    doc.xref_set_key(xref, "Contents", load_fitz().get_pdf_str(text))


def _state_of(doc, xref):
    kind, value = doc.xref_get_key(xref, "State")
    return value.lstrip("/") if kind in ("name", "string") and value else None


def _child_facts(page, parent_xref):
    """(xref, /NM, /Contents, state) of each reply child, as plain values: the
    annot objects are not safe to use after another annotation is deleted."""
    doc = page.parent
    facts = []
    for child in _children(page, parent_xref):
        kind, nm = doc.xref_get_key(child.xref, "NM")
        facts.append(
            (
                child.xref,
                nm if kind == "string" else None,
                child.info.get("content", ""),
                _state_of(doc, child.xref),
            )
        )
    return sorted(facts)


def update_meta(page, annot, meta, author, date):
    """Change the comment thread of an EXISTING annotation, touching only what
    differs. The parent keeps its author and creation date (only /M and
    /Contents change). A reply whose id is `x<xref>` (or its /NM) of a live
    child is kept: only its /Contents is updated when it changed, never its
    author or dates. Children missing from meta are deleted; unknown ids are
    added with this job's author and date. The review state is written as a new
    reply only when the status changed; status "none" removes state replies."""
    doc = page.parent
    if annot.type[0] != load_fitz().PDF_ANNOT_FREE_TEXT:
        _set_contents(doc, annot.xref, meta.get("contents", ""))
    annot.set_info(modDate=pdf_date(date))
    facts = _child_facts(page, annot.xref)
    states = [f for f in facts if f[3]]
    wanted = {r["id"]: r for r in meta.get("replies", [])}
    created = []
    live = {}
    for xref, nm, content, state in facts:
        if state:
            continue
        reply_id = next((i for i in wanted if i in (f"x{xref}", nm)), None)
        if reply_id is None:
            delete_annotation(page, xref)
        else:
            live[reply_id] = (xref, content)
    for reply_id, reply in wanted.items():
        if reply_id not in live:
            new = _add_reply(
                page,
                annot,
                reply["contents"],
                author,
                _reply_date(reply.get("createdAt"), pdf_date(date)),
                name=reply_id,
            )
            created.append(new)
        elif live[reply_id][1] != reply["contents"]:
            _set_contents(doc, live[reply_id][0], reply["contents"])
    status = meta.get("status", "none")
    current = states[-1][3] if states else None
    if status == "none":
        for xref, *_ in states:
            delete_annotation(page, xref)
    elif current != _STATUS_STATE[status]:
        created.append(
            _add_reply(page, annot, "", author, pdf_date(date), state=_STATUS_STATE[status])
        )
    return created


def _add_markup(page, obj):
    quads = [quad(q) for q in obj["quads"]]
    try:
        annot = getattr(page, _MARKUP_ADD[obj["subtype"]])(quads=quads)
    except ValueError as exc:
        raise InputError(
            f"markup {obj.get('id')} has invalid quads: {exc}", "INVALID_GEOMETRY"
        ) from None
    annot.set_colors(stroke=hex_to_rgb(obj["color"]))
    if float(obj.get("opacity", 1)) < 1:
        annot.set_opacity(float(obj["opacity"]))
    annot.update()
    return annot


def _add_note(page, obj):
    annot = page.add_text_annot(point(obj["point"]), "", icon=obj.get("icon", "Comment"))
    annot.set_colors(stroke=hex_to_rgb(obj.get("color", "#ffd400")))
    annot.update()
    return annot


def _add_ink(page, obj):
    strokes = [[_xy(p) for p in stroke] for stroke in obj["strokes"]]
    annot = page.add_ink_annot(strokes)
    _style(annot, obj["color"], width=obj["width"], opacity=float(obj.get("opacity", 1)))
    return annot


def _add_shape(page, obj):
    fitz = load_fitz()
    shape = obj["shape"]
    clouds = -1
    if shape == "rect":
        annot = page.add_rect_annot(rect(obj["rect"]))
    elif shape == "ellipse":
        annot = page.add_circle_annot(rect(obj["rect"]))
    elif shape in ("line", "arrow"):
        a, b = (_xy(p) for p in obj["points"])
        annot = page.add_line_annot(a, b)
    elif shape == "polyline":
        annot = page.add_polyline_annot([_xy(p) for p in obj["points"]])
    else:
        annot = page.add_polygon_annot([_xy(p) for p in obj["points"]])
        if shape == "cloud":
            clouds = int(obj.get("cloudIntensity") or CLOUD_INTENSITY)
    ends = obj.get("lineEnds") or (["None", "OpenArrow"] if shape == "arrow" else None)
    if ends and shape in ("line", "arrow", "polyline"):
        annot.set_line_ends(*(getattr(fitz, _LINE_END_CONSTANTS[name]) for name in ends))
    _style(
        annot,
        obj["color"],
        fill=obj.get("fill"),
        width=obj.get("width", 1),
        dash=obj.get("dash"),
        opacity=float(obj.get("opacity", 1)),
        clouds=clouds,
    )
    if shape in ("rect", "ellipse"):
        _fit_box(annot, rect(obj["rect"]))
    return annot


def _fit_box(annot, box):
    """Make a Square or Circle's /Rect inset by its /RD equal `box`.

    add_rect_annot keeps the /Rect it made for the default 1 pt border while
    /RD follows the final width, so the shape would sit off the box asked
    for. Readers (and the editor, reading an existing shape back) take /Rect
    minus /RD as the shape; set_rect after styling grows /Rect from the box
    by /RD, which is that."""
    annot.set_rect(box)
    annot.update()


def _stamp_text_png(text, color, box):
    """A transparent PNG of `text`, bordered and centered, sized to `box`."""
    fitz = load_fitz()
    rgb = hex_to_rgb(color)
    css_color = "rgb({}, {}, {})".format(*(round(v * 255) for v in rgb))
    width, height = max(box.width, 4.0), max(box.height, 4.0)
    inset = min(width, height) * 0.06
    body = (
        text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br>")
    )
    size = height * 0.5
    css = (
        f"body {{font-family: sans-serif; font-weight: bold; font-size: {size}px;"
        f" line-height: 1.1; color: {css_color}; text-align: center;}}"
    )

    def render(pad):
        scratch = fitz.open()
        try:
            sp = scratch.new_page(width=width, height=height)
            sp.draw_rect(
                fitz.Rect(inset, inset, width - inset, height - inset),
                color=rgb,
                width=max(inset * 0.6, 0.75),
            )
            inner = fitz.Rect(inset * 2, inset * 2 + pad, width - inset * 2, height - inset * 2)
            spare, _ = sp.insert_htmlbox(inner, f"<body>{body}</body>", css=css, scale_low=0)
            png = sp.get_pixmap(matrix=fitz.Matrix(_STAMP_SCALE, _STAMP_SCALE), alpha=True).tobytes(
                "png"
            )
            return spare, png
        finally:
            scratch.close()

    spare, png = render(0)
    if spare > 1:
        return render(spare / 2)[1]
    return png


def _stamp_image_png(path, box):
    """The asset contained in a transparent canvas with the aspect of `box`."""
    from PIL import Image

    _, image = _open_image(path)
    work = _decoded_for_box(image, box, None, True).convert("RGBA")
    ratio = box.width / box.height
    canvas_w, canvas_h = (work.width, round(work.width / ratio))
    if canvas_h < work.height:
        canvas_w, canvas_h = (round(work.height * ratio), work.height)
    canvas = Image.new("RGBA", (max(canvas_w, 1), max(canvas_h, 1)), (0, 0, 0, 0))
    canvas.paste(work, ((canvas.width - work.width) // 2, (canvas.height - work.height) // 2))
    return _png(canvas)


def _png(image):
    """PNG bytes with an alpha channel PyMuPDF turns into an 8-bit soft mask.

    PyMuPDF writes a 1-bit /SMask for an opaque or two-level alpha, which
    pdf.js fails to decode (the stamp draws nothing). An opaque image drops its
    alpha; a two-level one gets one pixel nudged to an in-between value."""
    out = io.BytesIO()
    alpha = image.getchannel("A") if image.mode == "RGBA" else None
    if alpha is not None:
        low, high = alpha.getextrema()
        if low == 255:
            image = image.convert("RGB")
        elif {low, high} <= {0, 255}:
            image = image.copy()
            px = image.load()
            x, y = next(
                (
                    (x, y)
                    for y in range(image.height)
                    for x in range(image.width)
                    if px[x, y][3] == high
                ),
                (0, 0),
            )
            r, g, b, a = px[x, y]
            px[x, y] = (r, g, b, 254 if a == 255 else 1)
    image.save(out, format="PNG")
    return out.getvalue()


def _quarter(rotation):
    return int(round(float(rotation or 0) / 90)) % 4 * 90


def _turned_png(png, angle):
    """`png` turned clockwise by a quarter-turn multiple, as fresh PNG bytes."""
    from PIL import Image

    image = Image.open(io.BytesIO(png)).convert("RGBA")
    return _png(image.rotate(-angle, expand=True))


def _preset_png(page_size, box, name):
    """A preset stamp rasterized (4x) from a scratch page, with the rect it
    occupies once fitted to the preset's aspect."""
    fitz = load_fitz()
    scratch = fitz.open()
    try:
        sp = scratch.new_page(width=page_size[0], height=page_size[1])
        annot = sp.add_stamp_annot(box, stamp=getattr(fitz, f"STAMP_{name}"))
        fitted = fitz.Rect(annot.rect)
        pix = sp.get_pixmap(matrix=fitz.Matrix(4, 4), clip=fitted, alpha=True)
        return pix.tobytes("png"), fitted
    finally:
        scratch.close()


def _add_stamp(page, obj, image_paths):
    """A native Stamp annotation. Rotation is baked into the bitmap (presets
    are rasterized only when turned), so the appearance stream is plain and
    survives any later edit of the page."""
    fitz = load_fitz()
    box = rect(obj["rect"])
    spec = obj["stamp"]
    angle = _quarter(obj.get("rotation", 0))
    if spec["kind"] == "preset":
        if angle == 0:
            annot = page.add_stamp_annot(box, stamp=getattr(fitz, f"STAMP_{spec['name']}"))
            subject = spec["name"]
            return annot, subject, annot.info.get("content", "")
        png, fitted = _preset_png((page.rect.width, page.rect.height), box, spec["name"])
        annot = page.add_stamp_annot(_turned_box(fitted, angle), stamp=_turned_png(png, angle))
        annot.set_name(spec["name"])
        return annot, spec["name"], spec["name"]
    if spec["kind"] == "text":
        png, name, subject = _stamp_text_png(spec["text"], spec["color"], box), "Text", spec["text"]
        contents = spec["text"]
    else:
        path = (image_paths or {}).get(spec["assetId"])
        if not path or not os.path.isfile(path):
            raise InputError(f"image {spec['assetId']} is missing", "ASSET_MISSING")
        png, name, subject, contents = _stamp_image_png(path, box), "Image", spec["assetId"], ""
    png = _turned_png(png, angle)
    annot = page.add_stamp_annot(_turned_box(box, angle) if angle else box, stamp=png)
    annot.set_name(name)
    return annot, subject, contents


LABEL_SIZE = 10
LABEL_GAP = 3


def _centroid(points):
    """Area centroid of a polygon, or the bounding-box center when it is flat."""
    twice = cx = cy = 0.0
    for i, (x0, y0) in enumerate(points):
        x1, y1 = points[(i + 1) % len(points)]
        cross = x0 * y1 - x1 * y0
        twice += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(twice) < 1e-9:
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    return cx / (3 * twice), cy / (3 * twice)


def _label_spot(kind, points):
    """Page point the label's baseline center sits at, for polygon and
    polyline measures: the centroid for an area; for a perimeter or a
    polyline distance the middle of the last segment (the longest one for a
    distance), lifted so the text clears the stroke."""
    if kind == "area":
        x, y = _centroid(points)
        return x, y + LABEL_SIZE / 3
    segments = list(zip(points, points[1:], strict=False))
    if kind == "distance":
        segments = [max(segments, key=lambda s: math.dist(s[0], s[1]))]
    (x0, y0), (x1, y1) = segments[-1]
    return (x0 + x1) / 2, (y0 + y1) / 2 - LABEL_GAP


def _pdf_literal(text):
    """A PDF literal string of `text` in WinAnsi (the label's characters are
    Latin-1: digits, the unit and a superscript two)."""
    out = []
    for byte in text.encode("cp1252", errors="replace"):
        char = chr(byte)
        out.append("\\" + char if char in "()\\" else char if 32 <= byte < 127 else f"\\{byte:03o}")
    return "(" + "".join(out) + ")"


def _label_font(doc):
    xref = doc.get_new_xref()
    doc.update_object(
        xref,
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
    )
    return xref


def _stamp_label(page, annot, label, spot):
    """Append `label`, centered on `spot` (page coordinates), to the annotation's
    appearance stream and grow /BBox and /Rect to hold it. update() rebuilds the
    appearance from scratch, so this runs after the last update()."""
    fitz = load_fitz()
    doc = page.parent
    kind, value = doc.xref_get_key(annot.xref, "AP/N")
    if kind != "xref":
        return
    ap = int(value.split()[0])
    width = fitz.get_text_length(label, fontname="helv", fontsize=LABEL_SIZE)
    x, y = spot[0] - width / 2, spot[1]
    box = fitz.Rect(x, y - LABEL_SIZE, x + width, y + LABEL_SIZE * 0.3)
    px, py = fitz.Point(x, y) * page.transformation_matrix
    stream = doc.xref_stream(ap) + (
        f"\nq\nBT\n0 g\n/SOLbl {LABEL_SIZE} Tf\n{px:.3f} {py:.3f} Td\n"
        f"{_pdf_literal(label)} Tj\nET\nQ\n"
    ).encode("latin-1")
    doc.update_stream(ap, stream)
    doc.xref_set_key(ap, "Resources/Font/SOLbl", f"{_label_font(doc)} 0 R")
    grown = fitz.Rect(annot.rect) | box
    pdf_grown = grown * page.transformation_matrix
    doc.xref_set_key(
        ap, "BBox", f"[{pdf_grown.x0:.3f} {pdf_grown.y0:.3f} {pdf_grown.x1:.3f} {pdf_grown.y1:.3f}]"
    )
    # MuPDF's set_rect is ignored for polygons (the rect follows the vertices),
    # so /Rect is written raw. That marks the annotation stale: the next
    # annotation added to the page rebuilds its appearance, which is why labels
    # are drawn last (PageKeeper.settle).
    doc.xref_set_key(
        annot.xref,
        "Rect",
        f"[{pdf_grown.x0:.3f} {pdf_grown.y0:.3f} {pdf_grown.x1:.3f} {pdf_grown.y1:.3f}]",
    )


def _render_measure(page, annot, label, kind):
    """(Re)build a measure's appearance so the saved file shows its value.

    A Line uses the standard caption (/Cap, /CP /Top), which MuPDF draws along
    the line; /Contents is only the caption's source, so it is set to the bare
    label while update() runs and restored after (a user comment can follow the
    label there). Polylines and polygons have no caption in PDF, so the label
    is appended to the appearance stream."""
    doc = page.parent
    subtype = annot.type[1]
    if subtype == "Line":
        saved = annot.info.get("content", "")
        doc.xref_set_key(annot.xref, "Cap", "true")
        doc.xref_set_key(annot.xref, "CP", "/Top")
        annot.set_info(content=label)
        annot.update()
        annot.set_info(content=saved)
        return
    annot.update()
    points = [tuple(v) for v in annot.vertices]
    _stamp_label(page, annot, label, _label_spot(kind, points))


def _is_measure(page, annot):
    return page.parent.xref_get_key(annot.xref, "SnapLabel")[0] == "string"


def _finish_measure(page, annot, keeper):
    """Draw a measure's label now, or leave it to the keeper when the
    appearance would be rebuilt by the next annotation on the page."""
    if keeper is not None and annot.type[1] != "Line":
        keeper.track_measure(annot.xref)
    else:
        refresh_measure(page, annot)


def refresh_measure(page, annot):
    """Redraw the label of an existing measure after its geometry changed;
    a no-op for annotations that carry no measure label."""
    kind, label = page.parent.xref_get_key(annot.xref, "SnapLabel")
    if kind != "string":
        return
    _, subject = page.parent.xref_get_key(annot.xref, "Subj")
    _render_measure(page, annot, label, subject.lower())


def _add_measure(page, obj):
    """Line, PolyLine or Polygon whose /Contents is the measured value, whose
    /IT marks it as a dimension and whose appearance shows the label (see
    _render_measure). distance with two points is a Line drawn left to right
    (bottom to top when vertical) so its caption reads upright, with a tick at
    each end; more points are a PolyLine summed along its segments; perimeter
    is a closed Polygon (a Line when only two points); area is a Polygon."""
    fitz = load_fitz()
    doc = page.parent
    kind = obj["kind"]
    pts = [_xy(p) for p in obj["points"]]
    scale = obj["scale"]
    unit = scale["unit"]
    if kind == "area":
        if len(pts) < 3:
            raise InputError("an area needs at least three points", "INVALID_SETTINGS")
        label = measure_label(measure_area(pts, scale), unit, area=True)
        annot, dimension = page.add_polygon_annot(pts), "PolygonDimension"
    elif kind == "perimeter" and len(pts) >= 3:
        label = measure_label(measure_length(pts, scale, closed=True), unit)
        annot, dimension = page.add_polygon_annot(pts), "PolygonDimension"
    else:
        label = measure_label(measure_length(pts, scale), unit)
        if len(pts) == 2:
            (x0, y0), (x1, y1) = pts
            if x1 < x0 - 1e-6 or (abs(x1 - x0) <= 1e-6 and y1 > y0):
                pts = pts[::-1]
            annot, dimension = page.add_line_annot(pts[0], pts[1]), "LineDimension"
        else:
            annot, dimension = page.add_polyline_annot(pts), "PolyLineDimension"
        annot.set_line_ends(fitz.PDF_ANNOT_LE_BUTT, fitz.PDF_ANNOT_LE_BUTT)
    _style(annot, obj.get("color", "#e11d48"), width=obj.get("width", 1))
    doc.xref_set_key(annot.xref, "IT", f"/{dimension}")
    annot.set_info(content=label, subject=kind.capitalize())
    # The bare label, for redrawing after the geometry moves (/Contents may hold more).
    doc.xref_set_key(annot.xref, "SnapLabel", fitz.get_pdf_str(label))
    return annot, label


def delete_annotation(page, xref):
    """Delete an annotation, its replies and its popup; a Link xref deletes the
    link. Returns whether anything was removed."""
    fitz = load_fitz()
    for x, kind, _ in page.annot_xrefs():
        if x != xref:
            continue
        if kind == fitz.PDF_ANNOT_LINK:
            return delete_link_by_xref(page, xref)
        if kind == fitz.PDF_ANNOT_WIDGET:
            return False
        annot = _find_annot(page, xref)
        if annot is None:
            return False
        _delete_children(page, xref)
        page.delete_annot(annot)
        return True
    return False


def add_annotation(page, obj, author, date, image_paths=None, warnings=None, keeper=None):
    """Create one markup, note, ink, shape, stamp or measure object.

    Returns {"xref": int, "replies": [xref, ...]}. A replacesXref annotation is
    replaced: its comment thread moves to the new one and is updated from meta
    as a patch would (see _take_over); when it is gone already ANNOT_NOT_FOUND
    is added to `warnings` and the new one is still created. A polygon or
    polyline measure's label is drawn by `keeper.settle()` when a PageKeeper is
    given, else at once (fine when nothing is added to the page afterwards)."""
    _assert_unrotated(page)
    kind = obj["type"]
    replaces = int(obj["replacesXref"]) if obj.get("replacesXref") else None
    replaced = _find_annot(page, replaces) if replaces else None
    # Its thread moves to the new annotation, so it is deleted only after that exists.
    replaced_info = dict(replaced.info or {}) if replaced else None
    if replaces and replaced is None and not delete_annotation(page, replaces):
        if warnings is not None:
            warnings.append(
                warning("ANNOT_NOT_FOUND", obj.get("id"), "the annotation to replace was not found")
            )
    meta = obj.get("meta")
    if kind == "markup":
        annot = _add_markup(page, obj)
    elif kind == "note":
        annot = _add_note(page, obj)
    elif kind == "ink":
        annot = _add_ink(page, obj)
    elif kind == "shape":
        annot = _add_shape(page, obj)
    elif kind == "stamp":
        annot, subject, contents = _add_stamp(page, obj, image_paths)
        # /Subj always names the stamp; /Contents shows it until a comment replaces it.
        annot.set_info(content=contents, subject=subject)
        if not contents:
            page.parent.xref_set_key(annot.xref, "Contents", "null")
    elif kind == "measure":
        annot, label = _add_measure(page, obj)
        _finish_measure(page, annot, keeper)
        extra = (meta or {}).get("contents")
        meta = {**(meta or {}), "contents": f"{label}\n{extra}" if extra else label}
    else:
        raise InputError(f"unsupported annotation type: {kind}", "INVALID_SETTINGS")
    if replaced_info is not None:
        replies = _take_over(page, annot, replaces, replaced_info, meta, author, date)
        return {"xref": annot.xref, "replies": replies}
    replies = apply_meta(page, annot, meta, author, date)
    return {"xref": annot.xref, "replies": replies}


def _take_over(page, annot, old_xref, old_info, meta, author, date):
    """Make `annot` the edited version of annotation `old_xref`: its replies
    and review states are re-linked to `annot` before the old one is deleted
    (PyMuPDF deletes /IRT children with their parent), and the thread is then
    diffed against meta like a patch, so replies keep their authors and dates.
    The annotation keeps the original author and creation date. Returns the
    xrefs of replies created."""
    doc = page.parent
    new_xref = annot.xref
    for child in _children(page, old_xref):
        doc.xref_set_key(child.xref, "IRT", f"{new_xref} 0 R")
    delete_annotation(page, old_xref)
    annot = _find_annot(page, new_xref)
    annot.set_info(
        title=old_info.get("title") or author,
        creationDate=old_info.get("creationDate") or pdf_date(date),
        modDate=pdf_date(date),
    )
    return update_meta(page, annot, meta or {}, author, date)


# Types whose /Rect PyMuPDF rebuilds from their geometry, so set_rect is ignored:
# the geometry key holding the points is rewritten instead.
_GEOMETRY_KEY = {
    "Highlight": "QuadPoints",
    "Underline": "QuadPoints",
    "StrikeOut": "QuadPoints",
    "Squiggly": "QuadPoints",
    "Ink": "InkList",
    "Line": "L",
    "PolyLine": "Vertices",
    "Polygon": "Vertices",
}


def _move_geometry(page, annot, new_rect, keeper=None):
    """Move (and scale) a vertex-defined annotation so its /Rect becomes
    `new_rect`. The points are mapped from their own bounding box to the new
    rect shrunk by the padding the old rect had around them (stroke width,
    highlight rounding), then update() rebuilds the appearance and /Rect."""
    fitz = load_fitz()
    doc = page.parent
    key = _GEOMETRY_KEY[annot.type[1]]
    strokes = annot.vertices
    if annot.type[1] != "Ink":
        strokes = [strokes]
    points = [p for stroke in strokes for p in stroke]
    if not points:
        return
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    box = fitz.Rect(min(xs), min(ys), max(xs), max(ys))
    old = annot.rect
    pad = (box.x0 - old.x0, box.y0 - old.y0, old.x1 - box.x1, old.y1 - box.y1)
    target = fitz.Rect(
        new_rect.x0 + pad[0], new_rect.y0 + pad[1], new_rect.x1 - pad[2], new_rect.y1 - pad[3]
    )
    if target.x1 < target.x0 or target.y1 < target.y0:
        target = new_rect

    def mapped(value, lo, hi, new_lo, new_hi):
        if hi - lo < 1e-6:
            return new_lo + (new_hi - new_lo) / 2
        return new_lo + (value - lo) * (new_hi - new_lo) / (hi - lo)

    to_pdf = page.transformation_matrix

    def pdf_pair(point):
        x = mapped(point[0], box.x0, box.x1, target.x0, target.x1)
        y = mapped(point[1], box.y0, box.y1, target.y0, target.y1)
        q = fitz.Point(x, y) * to_pdf
        return f"{q.x:.4f} {q.y:.4f}"

    groups = ["[" + " ".join(pdf_pair(p) for p in stroke) + "]" for stroke in strokes]
    doc.xref_set_key(
        annot.xref, key, groups[0] if key != "InkList" else "[" + " ".join(groups) + "]"
    )
    annot.update()
    if _is_measure(page, annot):
        _finish_measure(page, annot, keeper)


def patch_annotation(page, obj, author, date, keeper=None):
    """annotPatch: move or resize (rect) and update the comment thread (meta).
    Returns False when the xref is not an annotation of this page. Replies it
    creates are tracked on `keeper` (a PageKeeper) when one is given."""
    _assert_unrotated(page)
    annot = _find_annot(page, int(obj["xref"]))
    if annot is None:
        return False
    if obj.get("rect"):
        if annot.type[1] in _GEOMETRY_KEY:
            _move_geometry(page, annot, rect(obj["rect"]), keeper)
        else:
            annot.set_rect(rect(obj["rect"]))
    meta = obj.get("meta")
    if meta is not None:
        created = update_meta(page, annot, meta, author, date)
        if keeper:
            keeper.track(created)
    else:
        annot.set_info(modDate=pdf_date(date))
    return True


def apply_annotations(page, objects, author, date, image_paths=None, warnings=None, keeper=None):
    """Deletes, patches, then new annotations, for one page's objects.

    Returns {objectId: xref} for every created annotation. Missing xrefs add
    ANNOT_NOT_FOUND to `warnings`. The page's replies are settled at the end
    (see PageKeeper); pass the orchestrator's `keeper` to settle there instead
    and keep replies from earlier steps on the same page in view."""
    warnings = warnings if warnings is not None else []
    own = keeper is None
    keeper = PageKeeper(page) if own else keeper
    created = {}
    for obj in objects:
        if obj["type"] == "annotDelete" and not delete_annotation(page, int(obj["xref"])):
            warnings.append(warning("ANNOT_NOT_FOUND", obj["id"], "the annotation was not found"))
    for obj in objects:
        if obj["type"] == "annotPatch" and not patch_annotation(page, obj, author, date, keeper):
            warnings.append(warning("ANNOT_NOT_FOUND", obj["id"], "the annotation was not found"))
    for obj in objects:
        if obj["type"] in ("markup", "note", "ink", "shape", "stamp", "measure"):
            made = add_annotation(page, obj, author, date, image_paths, warnings, keeper)
            created[obj["id"]] = made["xref"]
            keeper.track(made["replies"])
    if own:
        keeper.settle()
    return created
