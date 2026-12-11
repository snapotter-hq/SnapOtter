"""Extract the images embedded in a PDF at their native resolution (PyMuPDF).

Args:
    {
      "path": in,
      "outDir": dir,
      "pages": [1-based page numbers] | null (all pages),
      "minSize": int (skip images narrower or shorter than this),
      "format": "original" | "png" | "jpg"
    }

Writes one file per image into outDir and prints a single JSON line:

    {"ok": true, "pages": n, "selectedPages": [...], "images": [...],
     "skippedSmall": n, "skippedLarge": n, "skippedMasks": n, "duplicates": n}

The embedder's own bytes are kept when `format` is "original" and they are
usable on their own (RGB or gray, no soft mask). Everything else is decoded
through MuPDF, which converts CMYK and indexed colour spaces to RGB and can
merge a soft mask into an alpha channel. That keeps the output viewable
outside a PDF reader instead of emitting a raw CMYK JPEG that most viewers
show inverted.
"""
import json
import os
import sys

# A single hostile document must not exhaust the worker: anything past these
# bounds stops with a message the user can act on (a page range, a higher
# minSize) instead of an OOM kill.
MAX_IMAGES = 1000
MAX_IMAGE_PIXELS = 100_000_000
MAX_TOTAL_BYTES = 512 * 1024 * 1024

# Formats a browser or an image editor opens directly. MuPDF's other raw
# stream formats (jbig2, jpx, j2k) are valid in a PDF but not files someone
# wants out of one, so those are decoded to PNG instead.
ORIGINAL_EXTS = {"png", "jpeg", "jpg", "bmp", "gif", "tiff", "webp"}
EXT_ALIASES = {"jpeg": "jpg"}

FORMAT_ERROR = "format must be one of original, png, jpg"


def fail(message, code=None):
    payload = {"error": message}
    if code:
        payload["code"] = code
    print(json.dumps(payload))
    sys.exit(1)


def output_ext(raw, has_alpha):
    """Extension for an image kept as-is, or "png" when the raw bytes need decoding.

    A soft mask cannot ride along in the raw stream, and CMYK or indexed
    streams are not viewable files on their own, so those decode to PNG.
    """
    if has_alpha:
        return "png"
    if raw.get("colorspace") not in (1, 3):
        return "png"
    cs_name = str(raw.get("cs-name") or "")
    if "indexed" in cs_name.lower():
        return "png"
    ext = str(raw.get("ext") or "").lower()
    if ext in ORIGINAL_EXTS:
        return EXT_ALIASES.get(ext, ext)
    return "png"


def image_filename(page, index, ext):
    """Deterministic, collision-free name: page-<n>-img-<k>.<ext>."""
    return f"page-{page}-img-{index}.{ext}"


def resolve_pages(selected, total):
    """Turn a null/empty selection into every page, keeping the caller's order."""
    if not selected:
        return list(range(1, total + 1))
    pages = []
    seen = set()
    for page in selected:
        number = int(page)
        if number < 1 or number > total:
            fail(f"Page {number} is out of range for a {total}-page document", "PAGE_OUT_OF_RANGE")
        if number not in seen:
            seen.add(number)
            pages.append(number)
    return pages


def extract(doc, fitz, path_args, out_dir):
    """Walk the selected pages, write each new image, and return the report."""
    fmt = path_args.get("format") or "original"
    if fmt not in ("original", "png", "jpg"):
        fail(FORMAT_ERROR, "INVALID_FORMAT")
    min_size = int(path_args.get("minSize") or 0)
    quality = int(path_args.get("jpgQuality") or 90)

    try:
        total = doc.page_count
    except Exception as exc:  # noqa: BLE001
        fail(str(exc).strip() or type(exc).__name__)
    if total < 1:
        fail("This PDF has no pages to read", "EMPTY_PDF")

    selected = resolve_pages(path_args.get("pages"), total)
    images = []
    seen_xrefs = set()
    skipped_small = 0
    skipped_large = 0
    skipped_masks = 0
    duplicates = 0
    total_bytes = 0

    for page_number in selected:
        page = doc[page_number - 1]
        try:
            refs = page.get_images(full=True)
        except Exception as exc:  # noqa: BLE001
            fail(str(exc).strip() or type(exc).__name__)
        index = 0
        for ref in refs:
            xref = int(ref[0])
            smask = int(ref[1]) if len(ref) > 1 else 0
            width = int(ref[2])
            height = int(ref[3])
            if xref in seen_xrefs:
                duplicates += 1
                continue
            seen_xrefs.add(xref)
            if min_size and (width < min_size or height < min_size):
                skipped_small += 1
                continue
            if width * height > MAX_IMAGE_PIXELS:
                skipped_large += 1
                continue

            raw = doc.extract_image(xref)
            ext = output_ext(raw, bool(smask))
            if fmt == "jpg":
                ext = "jpg"
            elif fmt == "png":
                ext = "png"

            if fmt == "original" and ext != "png":
                data = raw["image"]
            else:
                pix = fitz.Pixmap(doc, xref)
                try:
                    if smask:
                        mask = fitz.Pixmap(doc, smask)
                        pix = fitz.Pixmap(pix, mask)
                    if fmt == "jpg":
                        # JPEG has no alpha channel, and MuPDF refuses to write
                        # one; the base image is what an opaque JPEG holds.
                        if pix.alpha:
                            pix = fitz.Pixmap(doc, xref)
                        if pix.n not in (1, 3):
                            pix = fitz.Pixmap(fitz.csRGB, pix)
                        data = pix.tobytes("jpg", jpg_quality=quality)
                    else:
                        if pix.colorspace is None:
                            # An alpha-only mask on its own carries no colour.
                            skipped_masks += 1
                            continue
                        if pix.n == 4 and not pix.alpha:
                            pix = fitz.Pixmap(fitz.csRGB, pix)
                        data = pix.tobytes("png")
                finally:
                    pix = None

            if len(images) >= MAX_IMAGES:
                fail(
                    f"This PDF holds more than {MAX_IMAGES} images. Select a page range or raise the minimum size and try again.",
                    "TOO_MANY_IMAGES",
                )
            total_bytes += len(data)
            if total_bytes > MAX_TOTAL_BYTES:
                fail(
                    "This PDF holds more image data than fits in one run. Select a page range and try again.",
                    "TOO_MUCH_IMAGE_DATA",
                )

            index += 1
            name = image_filename(page_number, index, ext)
            with open(os.path.join(out_dir, name), "wb") as fh:
                fh.write(data)
            images.append(
                {
                    "page": page_number,
                    "name": name,
                    "width": width,
                    "height": height,
                    "size": len(data),
                    "ext": ext,
                }
            )

    return {
        "ok": True,
        "pages": total,
        "selectedPages": selected,
        "images": images,
        "skippedSmall": skipped_small,
        "skippedLarge": skipped_large,
        "skippedMasks": skipped_masks,
        "duplicates": duplicates,
    }


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out_dir = args.get("path"), args.get("outDir")
    if not path or not out_dir:
        fail("missing path/outDir")
    try:
        # MuPDF's message system writes to sys.stdout by default, and damage
        # diagnostics are routed through it. This stdout is a one-JSON-line
        # protocol; keep library messages on stderr (#843/#898).
        import pymupdf

        pymupdf.set_messages(stream=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        print(f"[doc_extract_images] pymupdf message redirect unavailable: {exc}", file=sys.stderr)
    try:
        import fitz
    except ImportError:
        fail("PyMuPDF not installed")

    try:
        doc = fitz.open(path)
    except Exception as exc:  # noqa: BLE001
        fail(str(exc).strip() or type(exc).__name__)
    try:
        if doc.needs_pass:
            fail("Password-protected PDFs are not supported", "PDF_PASSWORD_PROTECTED")
        report = extract(doc, fitz, args, out_dir)
    finally:
        doc.close()
    print(json.dumps(report))


if __name__ == "__main__":
    main()
