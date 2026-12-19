"""Map page-fraction placements onto PyMuPDF page space (shared by doc_sign,
doc_redact and doc_annotate).

The browser sends fractions of the page as pdf.js draws it: top-left origin,
page rotation (/Rotate) and CropBox already applied. PyMuPDF's drawing, image
and redaction calls take coordinates in the UNROTATED page, with the origin at
the CropBox's top-left corner, so a rect built from fractions of `page.rect`
lands in the wrong place on any page with a non-zero /Rotate (#4835). Rotated
pages also drift if `page.derotation_matrix` is trusted on a page that has a
CropBox offset, so the mapping is done here, by hand, with plain arithmetic.

Callers wrap their per-page work in `upright(page)`, which holds the page at
rotation 0 and restores /Rotate afterwards; inside it `placement_rect` gives
the rect to hand to PyMuPDF. Text drawn upright on a rotated page needs
`rotate=<page rotation>` on insert_textbox, which `upright` yields.
"""
from contextlib import contextmanager


def unrotate_rect(width, height, rotation, fx, fy, fw, fh):
    """(x0, y0, x1, y1) in unrotated, crop-relative page space for a rect given
    as fractions of the page as displayed. `width`/`height` are the page size at
    rotation 0. Pure arithmetic so it runs without PyMuPDF."""
    rot = rotation % 360
    if rot in (90, 270):
        vw, vh = height, width
    else:
        vw, vh = width, height
    corners = [
        (fx * vw, fy * vh),
        ((fx + fw) * vw, fy * vh),
        ((fx + fw) * vw, (fy + fh) * vh),
        (fx * vw, (fy + fh) * vh),
    ]
    mapped = []
    for vx, vy in corners:
        if rot == 90:
            mapped.append((vy, height - vx))
        elif rot == 180:
            mapped.append((width - vx, height - vy))
        elif rot == 270:
            mapped.append((width - vy, vx))
        else:
            mapped.append((vx, vy))
    xs = [p[0] for p in mapped]
    ys = [p[1] for p in mapped]
    return (min(xs), min(ys), max(xs), max(ys))


def unrotate_point(width, height, rotation, fx, fy):
    """Same mapping for one point (fractions of the displayed page)."""
    x0, y0, _, _ = unrotate_rect(width, height, rotation, fx, fy, 0, 0)
    return (x0, y0)


@contextmanager
def upright(page):
    """Hold `page` at rotation 0 for the duration, then restore /Rotate. Yields
    the original rotation."""
    rotation = page.rotation
    if rotation:
        page.set_rotation(0)
    try:
        yield rotation
    finally:
        if rotation:
            page.set_rotation(rotation)


def placement_rect(fitz, page, rotation, fx, fy, fw, fh):
    """fitz.Rect for fractions of the displayed page. Call inside `upright`."""
    r = page.rect
    return fitz.Rect(*unrotate_rect(r.width, r.height, rotation, fx, fy, fw, fh))


def placement_point(fitz, page, rotation, fx, fy):
    """fitz.Point for a fraction point of the displayed page. Call inside `upright`."""
    r = page.rect
    return fitz.Point(*unrotate_point(r.width, r.height, rotation, fx, fy))
