"""New page content for the pdf editor: text boxes, images, whiteout and links.

Every function needs the page at rotation 0 (the orchestrator turns it off and
restores it), so object geometry in U-space and PyMuPDF page coordinates are one
frame. `rect` is the object's box before rotation; `rotation` turns it
clockwise about the rect's center, in degrees, as the canvas does.

PyMuPDF only rotates by multiples of 90 (insert_htmlbox, insert_image, FreeText
/Rotate). Rotated content is therefore laid out upright on a scratch page or
bitmap and placed turned: show_pdf_page(rotate=...) for text, Pillow for images.
"""

import io
import math
import os
import re

from pdfedit_common import InputError, hex_to_rgb, load_fitz, rect, require_unrotated, warning
from pdfedit_fonts import has_all_glyphs, needs_shaping
from pdfedit_text import _is_rtl, segment_runs, styled_spans

_ALIGN_CSS = {"left": "left", "center": "center", "right": "right", "justify": "justify"}
_ALIGN_ANNOT = {"left": 0, "center": 1, "right": 2, "justify": 0}
IMAGE_FORMATS = {"PNG", "JPEG", "WEBP"}
# Longest side, in pixels, of the bitmap an image is resampled to when it has to be re-encoded.
MAX_IMAGE_SIDE = 4096
# Pixel density, in dpi of the placed size, above which a re-encoded image is downscaled.
MAX_DPI = 300
JPEG_QUALITY = 92
_EPS = 1e-6


def _assert_unrotated(page):
    require_unrotated(page, "pdfedit_content")


def _normalized(rotation):
    return float(rotation or 0) % 360


def _is_quarter_turn(angle):
    return abs(angle / 90 - round(angle / 90)) < _EPS


def _turned_box(box, angle):
    """The bounding box of `box` turned by `angle` degrees about its center."""
    fitz = load_fitz()
    rad = math.radians(angle)
    c, s = abs(math.cos(rad)), abs(math.sin(rad))
    cx, cy = (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2
    half_w = (box.width * c + box.height * s) / 2
    half_h = (box.width * s + box.height * c) / 2
    return fitz.Rect(cx - half_w, cy - half_h, cx + half_w, cy + half_h)


def _css_color(rgb):
    return "rgb({}, {}, {})".format(*(round(v * 255) for v in rgb))


def _keep_spaces(text):
    """Story layout collapses runs of spaces and drops leading ones. Only those
    become no-break spaces, so ordinary single spaces still extract as spaces."""
    text = re.sub(r"(?m)^ ", "\u00a0", text)
    return re.sub(r" {2,}", lambda m: "\u00a0" * (len(m.group()) - 1) + " ", text)


def _text_story(obj, fonts):
    """(html, css, archive, text) for a text box's text, wrapped to its width."""
    fitz = load_fitz()
    spec = obj["font"]
    family = spec["family"] if spec["family"] != "original" else "noto-sans"
    text = obj["text"]
    runs = segment_runs(fonts, _keep_spaces(text), family, bool(spec.get("bold")), bool(spec.get("italic")))
    archive = fitz.Archive()
    # <u> is ignored by the Story; the CSS property is honored per span.
    decoration = "text-decoration: underline;" if obj.get("underline") else ""
    parts, faces = styled_spans(runs, archive, decoration)
    body = "".join(parts).replace("\n", "<br>")
    direction = ' dir="rtl"' if _is_rtl(text) else ""
    border = obj.get("border")
    pad = float(border["width"]) if border else 0.0
    css = "\n".join(faces) + (
        # MuPDF's default <p> margin outranks a bare * rule by specificity, so
        # block elements are named: it would push the text down a line and
        # make a snug box shrink the text.
        f"\n* {{margin: 0; padding: 0;}}"
        f"\nbody, p, div {{margin: 0;}}"
        f"\nbody {{font-size: {float(obj['size'])}px; line-height: {float(obj.get('lineHeight', 1.2))};"
        f" white-space: normal; color: {_css_color(hex_to_rgb(obj['color']))};"
        f" text-align: {_ALIGN_CSS[obj.get('align', 'left')]}; padding: {pad}px;}}"
    )
    return f"<body{direction}><p>{body}</p></body>", css, archive


def _draw_box(page, box, obj):
    """Background fill and border, inside `box`, at the box's opacity."""
    background = obj.get("background")
    border = obj.get("border")
    opacity = float(obj.get("opacity", 1))
    if not background and not (border and border["width"] > 0):
        return
    width = float(border["width"]) if border else 0.0
    inset = box + (width / 2, width / 2, -width / 2, -width / 2) if border else box
    page.draw_rect(
        inset,
        color=hex_to_rgb(border["color"]) if border and width > 0 else None,
        fill=hex_to_rgb(background) if background else None,
        width=width,
        fill_opacity=opacity,
        stroke_opacity=opacity,
        overlay=True,
    )


def _write_story(page, box, obj, fonts):
    """Draw background, border and text into `box` on `page`. Returns the
    scale PyMuPDF had to shrink the text to (1 when it fit)."""
    _draw_box(page, box, obj)
    source, css, archive = _text_story(obj, fonts)
    # scale_low=0 shrinks a too-long text instead of dropping it; the caller
    # warns on the returned scale.
    _, scale = page.insert_htmlbox(
        box,
        source,
        css=css,
        archive=archive,
        scale_low=0,
        opacity=float(obj.get("opacity", 1)),
    )
    return scale


def _insert_content_text_box(page, obj, fonts, warnings):
    fitz = load_fitz()
    box = rect(obj["rect"])
    angle = _normalized(obj.get("rotation"))
    if box.width < 1 or box.height < 1:
        raise InputError(f"text box {obj.get('id')} is too small", "INVALID_SETTINGS")
    if angle == 0:
        scale = _write_story(page, box, obj, fonts)
    else:
        scratch = fitz.open()
        try:
            sp = scratch.new_page(width=box.width, height=box.height)
            scale = _write_story(sp, sp.rect, obj, fonts)
            # show_pdf_page turns counter-clockwise on the y-down page; the
            # target is the turned bounding box, so the scale stays 1.
            page.show_pdf_page(_turned_box(box, angle), scratch, 0, rotate=-angle)
        finally:
            scratch.close()
    if scale < 1:
        warnings.append(
            warning(
                "TEXT_OVERFLOW",
                obj.get("id"),
                "the text did not fit its box at the chosen size and was scaled down",
            )
        )


def _insert_annotation_text_box(page, obj, fonts, warnings):
    spec = obj["font"]
    family = spec["family"] if spec["family"] != "original" else "noto-sans"
    _, _, _, builtin = fonts.font_for(family, bool(spec.get("bold")), bool(spec.get("italic")))
    # The builtin face is what the annotation can draw; an installed Noto file
    # cannot be named from a FreeText default appearance.
    base = load_fitz().Font(builtin)
    if not has_all_glyphs(base, obj["text"]):
        warnings.append(
            warning(
                "FONT_FALLBACK",
                obj.get("id"),
                "an annotation text box can only use a standard font; some characters may not show",
            )
        )
    angle = _normalized(obj.get("rotation"))
    quarter = int(round(angle / 90)) % 4 * 90
    if not _is_quarter_turn(angle):
        warnings.append(
            warning(
                "ROTATION_SNAPPED",
                obj.get("id"),
                "an annotation text box turns in steps of 90 degrees; the nearest step was used",
            )
        )
    border = obj.get("border")
    annot = page.add_freetext_annot(
        rect(obj["rect"]),
        obj["text"],
        fontsize=float(obj["size"]),
        fontname=builtin,
        text_color=hex_to_rgb(obj["color"]),
        fill_color=hex_to_rgb(obj["background"]) if obj.get("background") else None,
        border_width=float(border["width"]) if border else 0,
        align=_ALIGN_ANNOT[obj.get("align", "left")],
        # PDF /Rotate on a FreeText is counter-clockwise.
        rotate=(360 - quarter) % 360,
        opacity=float(obj.get("opacity", 1)),
    )
    if border and border["width"] > 0 and border["color"].lower() != obj["color"].lower():
        _recolor_border(page.parent, annot, hex_to_rgb(border["color"]))
    return annot


def _recolor_border(doc, annot, rgb):
    """PyMuPDF strokes a plain FreeText border in the text color (a separate
    border color needs rich text), so the appearance stream's stroke color is
    rewritten. Viewers that regenerate the appearance fall back to the text color."""
    kind, value = doc.xref_get_key(annot.xref, "AP/N")
    if kind != "xref":
        return
    xref = int(value.split()[0])
    stream = doc.xref_stream(xref).decode("latin-1")
    color = " ".join(f"{v:.4f}".rstrip("0").rstrip(".") or "0" for v in rgb)
    patched, count = re.subn(r"[-\d. ]+ RG", f"{color} RG", stream, count=1)
    if count:
        doc.update_stream(xref, patched.encode("latin-1"))


def insert_text_box(page, obj, fonts, warnings):
    """Add one textBox object. Content mode writes into the page and returns
    None; annotation mode returns the new FreeText annot so the caller can
    apply its meta (contents, replies, status).

    Warnings: TEXT_OVERFLOW when the text had to shrink to fit, FONT_FALLBACK
    when an annotation box cannot draw some characters, ROTATION_SNAPPED when
    it was turned to the nearest multiple of 90 degrees."""
    _assert_unrotated(page)
    if obj.get("mode", "content") == "annotation":
        return _insert_annotation_text_box(page, obj, fonts, warnings)
    _insert_content_text_box(page, obj, fonts, warnings)
    return None


def draw_whiteout(page, obj):
    """Cover a rectangle with a flat color. It hides content, it does not remove it."""
    _assert_unrotated(page)
    page.draw_rect(
        rect(obj["rect"]),
        color=None,
        fill=hex_to_rgb(obj.get("color") or "#ffffff"),
        overlay=True,
    )


def _open_image(path):
    """(raw bytes, lazily decoded PIL image). Only the header is read here."""
    from PIL import Image, UnidentifiedImageError

    try:
        with open(path, "rb") as f:
            raw = f.read()
        image = Image.open(io.BytesIO(raw))
    except FileNotFoundError:
        raise InputError("an image asset is missing", "ASSET_MISSING") from None
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise InputError("image assets must be PNG, JPEG or WebP", "ASSET_TYPE") from None
    if image.format not in IMAGE_FORMATS:
        raise InputError("image assets must be PNG, JPEG or WebP", "ASSET_TYPE")
    return raw, image


def _has_alpha(image):
    return image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info


def _opacity_mask(opacity):
    """A 1x1 gray PNG: as an image mask it dims the whole picture without
    re-encoding it."""
    from PIL import Image

    out = io.BytesIO()
    Image.new("L", (1, 1), round(255 * opacity)).save(out, format="PNG")
    return out.getvalue()


def _encode(image, fmt):
    out = io.BytesIO()
    if fmt == "JPEG":
        image.save(out, format="JPEG", quality=JPEG_QUALITY)
    else:
        image.save(out, format="PNG")
    return out.getvalue()


def _decoded_for_box(image, box, crop, oriented):
    """The image decoded no larger than the box needs (MAX_DPI, MAX_IMAGE_SIDE),
    oriented, cropped and resampled down. JPEGs decode at a reduced scale, so a
    large photo never sits in memory at full size."""
    from PIL import Image, ImageOps

    want_w = min(box.width * MAX_DPI / 72, MAX_IMAGE_SIDE)
    want_h = min(box.height * MAX_DPI / 72, MAX_IMAGE_SIDE)
    frac_w = max(crop["x1"] - crop["x0"], 1e-3) if crop else 1.0
    frac_h = max(crop["y1"] - crop["y0"], 1e-3) if crop else 1.0
    if image.format == "JPEG":
        # draft keeps the result at least this large; the larger side covers a
        # transposed orientation too.
        side = math.ceil(max(want_w / frac_w, want_h / frac_h))
        image.draft(None, (side, side))
    image.load()
    work = ImageOps.exif_transpose(image) if oriented else image
    if crop:
        w, h = work.size
        left, right = sorted((round(crop["x0"] * w), round(crop["x1"] * w)))
        top, bottom = sorted((round(crop["y0"] * h), round(crop["y1"] * h)))
        if right - left < 1 or bottom - top < 1:
            raise InputError("an image has an empty crop", "INVALID_SETTINGS")
        work = work.crop((left, top, right, bottom))
    size = (min(work.width, max(1, math.ceil(want_w))), min(work.height, max(1, math.ceil(want_h))))
    if size != work.size:
        work = work.resize(size, Image.LANCZOS)
    return work


def insert_image(page, obj, asset_paths, warnings=None):
    """Place an image asset (PNG, JPEG or WebP) in the rect, rotated, cropped and
    at the requested opacity. `asset_paths` maps assetId to a file path.

    A plain PNG or JPEG, with or without opacity, is embedded as the original
    bytes. Cropping, rotation, WebP and EXIF-oriented JPEGs decode the image at
    no more than MAX_DPI for the placed size and re-encode it (JPEG stays JPEG)."""
    from PIL import Image

    _assert_unrotated(page)
    path = asset_paths.get(obj["assetId"])
    if not path or not os.path.isfile(path):
        raise InputError(f"image {obj['assetId']} is missing", "ASSET_MISSING")
    raw, image = _open_image(path)
    box = rect(obj["rect"])
    angle = _normalized(obj.get("rotation"))
    opacity = float(obj.get("opacity", 1))
    crop = obj.get("crop")
    alpha = _has_alpha(image)
    oriented = image.format == "JPEG" and image.getexif().get(0x0112, 1) != 1
    mask = _opacity_mask(opacity) if opacity < 1 and not alpha and angle == 0 else None

    if crop is None and angle == 0 and not oriented and image.format in ("PNG", "JPEG") and (opacity >= 1 or mask):
        page.insert_image(box, stream=raw, mask=mask, keep_proportion=False, overlay=True)
        return
    work = _decoded_for_box(image, box, crop, oriented)
    if angle == 0:
        if alpha:
            work = work.convert("RGBA")
            if opacity < 1:
                work.putalpha(work.getchannel("A").point(lambda v: round(v * opacity)))
            data = _encode(work, "PNG")
        else:
            keep_jpeg = image.format == "JPEG"
            data = _encode(work.convert("RGB"), "JPEG" if keep_jpeg else "PNG")
        page.insert_image(box, stream=data, mask=mask, keep_proportion=False, overlay=True)
        return
    # Resample to the box's proportions first so the turn cannot shear the
    # picture, then turn it on a transparent canvas and place the canvas in the
    # turned bounding box.
    work = work.convert("RGBA")
    if opacity < 1:
        work.putalpha(work.getchannel("A").point(lambda v: round(v * opacity)))
    k = min(MAX_DPI / 72, MAX_IMAGE_SIDE / max(box.width, box.height), max(work.width / box.width, work.height / box.height))
    upright = work.resize((max(1, round(box.width * k)), max(1, round(box.height * k))), Image.LANCZOS)
    turned = upright.rotate(-angle, resample=Image.BICUBIC, expand=True)
    page.insert_image(_turned_box(box, angle), stream=_encode(turned, "PNG"), keep_proportion=False, overlay=True)


def delete_link_by_xref(page, xref):
    """Delete the link annotation with this xref. Returns whether one was found.

    Looks at the page's /Annots directly: page.get_links() is cached per page
    object and misses links added since the page was loaded."""
    fitz = load_fitz()
    if not any(x == xref and kind == fitz.PDF_ANNOT_LINK for x, kind, _ in page.annot_xrefs()):
        return False
    page.delete_link({"xref": xref})
    return True


def insert_link(page, obj, page_map):
    """Add a URL link or a go-to-page link. `page_map` maps pageId to the output
    page index. A replacesXref link is removed first; returns whether the
    replaced link was found (True when nothing was replaced)."""
    fitz = load_fitz()
    _assert_unrotated(page)
    found = True
    if obj.get("replacesXref"):
        found = delete_link_by_xref(page, int(obj["replacesXref"]))
    target = obj["target"]
    link = {"from": rect(obj["rect"])}
    if target["kind"] == "url":
        link.update(kind=fitz.LINK_URI, uri=target["url"])
    else:
        if target["pageId"] not in page_map:
            raise InputError(f"link {obj['id']} targets a page that is not in the document", "INVALID_SETTINGS")
        link.update(
            kind=fitz.LINK_GOTO,
            page=int(page_map[target["pageId"]]),
            to=fitz.Point(0, float(target.get("y") or 0)),
        )
    page.insert_link(link)
    return found
