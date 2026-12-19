"""Stamp signature images onto a PDF and save a flattened copy.
Args: {"input": in, "output": out, "signatures": [paths], "placements": [
  {"sig": idx, "page": 0-based, "x": 0..1, "y": 0..1, "w": 0..1, "h": 0..1}
]}. Coordinates are page fractions, top-left origin. Each signature PNG is
already rotated; insert_image is always axis-aligned. Page rotation and a
CropBox offset are handled by doc_place. Prints {"ok": true,
"placed": N}. insert_image draws into page content, so output is flattened."""
import json
import sys


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path = args.get("input")
    out = args.get("output")
    signatures = args.get("signatures") or []
    placements = args.get("placements") or []
    if not path or not out or not isinstance(placements, list) or not placements:
        print(json.dumps({"error": "missing input/output/placements"}))
        sys.exit(1)
    try:
        # PyMuPDF's message system writes to sys.stdout by default, and MuPDF
        # damage diagnostics ("error: cannot find object in xref (14 0 R)")
        # are routed through it. This stdout is a one-JSON-line protocol; keep
        # library messages on stderr (#843/#898, Sentry NODE-5M/NODE-60).
        # Redirect before importing fitz so the alias deprecation notice lands
        # on stderr too.
        import pymupdf

        pymupdf.set_messages(stream=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        # Degraded mode: MuPDF noise will share the JSON channel. Leave a
        # breadcrumb on stderr so the failed redirect is visible in bridge logs.
        print(f"[doc_sign] pymupdf message redirect unavailable: {exc}", file=sys.stderr)
    try:
        import fitz
        from doc_place import placement_rect, upright
    except ImportError:
        print(json.dumps({"error": "PyMuPDF not installed"}))
        sys.exit(1)
    try:
        doc = fitz.open(path)
        try:
            page_count = doc.page_count
            for p in placements:
                page_no = p.get("page")
                sig_idx = p.get("sig")
                if not isinstance(page_no, int) or page_no < 0 or page_no >= page_count:
                    print(
                        json.dumps(
                            {
                                "error": f"page index {page_no} out of range (0..{page_count - 1})",
                                "code": "PAGE_OUT_OF_RANGE",
                            }
                        )
                    )
                    # A coded answer, not a crash: exit 0 so the caller reads
                    # the code instead of the bridge losing it to a generic
                    # nonzero-exit failure.
                    sys.exit(0)
                if not isinstance(sig_idx, int) or sig_idx < 0 or sig_idx >= len(signatures):
                    print(
                        json.dumps(
                            {"error": f"signature index {sig_idx} out of range", "code": "INVALID_SETTINGS"}
                        )
                    )
                    sys.exit(0)
                page = doc[page_no]
                # Fractions of the page as displayed; PyMuPDF wants the unrotated
                # page's coordinates, so rotated pages are mapped by doc_place.
                with upright(page) as rotation:
                    rect = placement_rect(
                        fitz, page, rotation, float(p["x"]), float(p["y"]), float(p["w"]), float(p["h"])
                    )
                    with open(signatures[sig_idx], "rb") as f:
                        # The signature PNG is upright; on a rotated page the
                        # stamp must turn the other way so it reads upright.
                        page.insert_image(
                            rect, stream=f.read(), keep_proportion=False, rotate=rotation
                        )
            doc.save(out, garbage=4, deflate=True)
        finally:
            doc.close()
        print(json.dumps({"ok": True, "placed": len(placements)}))
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": str(exc).strip() or type(exc).__name__}))
        sys.exit(1)


if __name__ == "__main__":
    main()
