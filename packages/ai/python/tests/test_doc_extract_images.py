"""Image extraction from a PDF: native-resolution selection and naming.

The loop in doc_extract_images.extract() is what decides which image objects
become files, so it is exercised through a stubbed fitz: every case here is a
choice the real library only makes after decoding a PDF, and the Docker and
fleet runs cover the real decoder separately. Stdlib unittest: CI runners have
no pytest for this lane.
"""

import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest

PYTHON_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODULE_PATH = os.path.join(PYTHON_DIR, "doc_extract_images.py")


def _load_module():
    spec = importlib.util.spec_from_file_location("doc_extract_images_test", MODULE_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FakePixmap:
    def __init__(self, n=3, alpha=0, colorspace="rgb", width=1, height=1, data=None):
        self.n = n
        self.alpha = alpha
        self.colorspace = colorspace
        self.width = width
        self.height = height
        self._data = data

    def tobytes(self, kind, jpg_quality=None):
        return (self._data or b"PIX") + kind.encode()


class FakeDoc:
    """A document whose page image tuples and decoded pixmaps are declared up front."""

    def __init__(self, pages, raws, pixmaps):
        self.page_count = len(pages)
        self._pages = pages
        self._raws = raws
        self._pixmaps = pixmaps

    def __getitem__(self, index):
        return FakePage(self._pages[index])

    def extract_image(self, xref):
        return self._raws[xref]

    def pixmap(self, xref):
        return self._pixmaps[xref]


class FakePage:
    def __init__(self, images):
        self._images = images

    def get_images(self, full=True):
        return self._images


class FakeFitz:
    """Only the Pixmap constructors extract() uses."""

    csRGB = "csRGB"

    def __init__(self, doc):
        self.doc = doc

    def Pixmap(self, first, second=None):
        # Pixmap(doc, xref) decodes an image or a mask.
        if first is self.doc:
            return self.doc.pixmap(second)
        # Pixmap(pix, mask) merges a soft mask into alpha.
        if isinstance(first, FakePixmap) and isinstance(second, FakePixmap):
            return FakePixmap(
                n=first.n + 1, alpha=1, colorspace=first.colorspace, data=b"ALPHA"
            )
        # Pixmap(colorspace, pix) converts a CMYK/other pixmap to RGB.
        if first == self.csRGB:
            return FakePixmap(n=second.n, alpha=second.alpha, colorspace="rgb")
        raise AssertionError(f"unexpected Pixmap call: {first!r}, {second!r}")


def _raw(ext="jpeg", colorspace=3, cs_name="DeviceRGB"):
    return {
        "ext": ext,
        "colorspace": colorspace,
        "cs-name": cs_name,
        "image": b"RAW-" + ext.encode(),
        "width": 1,
        "height": 1,
        "smask": 0,
    }


class OutputExtTest(unittest.TestCase):
    def setUp(self):
        self.mod = _load_module()

    def test_rgb_stream_keeps_its_own_format(self):
        self.assertEqual(self.mod.output_ext(_raw("jpeg"), False), "jpg")
        self.assertEqual(self.mod.output_ext(_raw("png"), False), "png")

    def test_soft_mask_forces_a_decoded_png(self):
        self.assertEqual(self.mod.output_ext(_raw("jpeg"), True), "png")

    def test_cmyk_and_indexed_streams_decode_to_png(self):
        self.assertEqual(self.mod.output_ext(_raw("jpeg", colorspace=4), False), "png")
        self.assertEqual(self.mod.output_ext(_raw("png", colorspace=1, cs_name="Indexed"), False), "png")

    def test_raw_formats_that_are_not_files_decode_to_png(self):
        # A JBIG2 stream is valid inside a PDF and useless as a standalone file.
        self.assertEqual(self.mod.output_ext(_raw("jbig2"), False), "png")

    def test_filename_is_page_and_order(self):
        self.assertEqual(self.mod.image_filename(3, 2, "png"), "page-3-img-2.png")


class ResolvePagesTest(unittest.TestCase):
    def setUp(self):
        self.mod = _load_module()

    def test_none_selects_every_page_in_order(self):
        self.assertEqual(self.mod.resolve_pages(None, 3), [1, 2, 3])

    def test_explicit_selection_is_deduplicated_and_ordered(self):
        self.assertEqual(self.mod.resolve_pages([3, 1, 3], 3), [3, 1])

    def test_a_page_past_the_end_is_the_callers_error(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            with self.assertRaises(SystemExit):
                self.mod.resolve_pages([4], 3)
        payload = json.loads(out.getvalue().strip())
        self.assertEqual(payload["code"], "PAGE_OUT_OF_RANGE")


class ExtractTest(unittest.TestCase):
    def setUp(self):
        self.mod = _load_module()

    def _run(self, mod_doc, pages, min_size=0, fmt="original"):
        with tempfile.TemporaryDirectory() as out_dir:
            mod = self.mod
            report = mod.extract(
                mod_doc,
                FakeFitz(mod_doc),
                {"pages": pages, "minSize": min_size, "format": fmt},
                out_dir,
            )
            written = {}
            for name in sorted(os.listdir(out_dir)):
                with open(os.path.join(out_dir, name), "rb") as fh:
                    written[name] = fh.read()
        return report, written

    def test_keeps_embedder_bytes_and_skips_a_reused_image(self):
        big = (1, 0, 300, 200, 8, "DeviceRGB", "", "Im1", "DCTDecode", 0)
        icon = (2, 0, 24, 24, 8, "DeviceRGB", "", "Im2", "DCTDecode", 0)
        doc = FakeDoc(
            [[big], [big, icon]],
            {1: _raw("jpeg"), 2: _raw("png")},
            {1: FakePixmap(), 2: FakePixmap()},
        )
        report, written = self._run(doc, None)
        self.assertEqual(
            [image["name"] for image in report["images"]],
            ["page-1-img-1.jpg", "page-2-img-1.png"],
        )
        self.assertEqual(report["duplicates"], 1)
        # The embedder's own JPEG bytes, untouched.
        self.assertEqual(written["page-1-img-1.jpg"], b"RAW-jpeg")

    def test_min_size_filters_on_native_dimensions(self):
        big = (1, 0, 300, 200, 8, "DeviceRGB", "", "Im1", "DCTDecode", 0)
        icon = (2, 0, 24, 24, 8, "DeviceRGB", "", "Im2", "DCTDecode", 0)
        doc = FakeDoc(
            [[big, icon]],
            {1: _raw("jpeg"), 2: _raw("jpeg")},
            {1: FakePixmap(), 2: FakePixmap()},
        )
        report, written = self._run(doc, None, min_size=32)
        self.assertEqual([image["name"] for image in report["images"]], ["page-1-img-1.jpg"])
        self.assertEqual(report["skippedSmall"], 1)
        self.assertEqual(list(written), ["page-1-img-1.jpg"])

    def test_soft_mask_is_merged_into_alpha(self):
        masked = (1, 9, 100, 80, 8, "DeviceRGB", "", "Im1", "", 0)
        doc = FakeDoc(
            [[masked]],
            {1: _raw("png")},
            {1: FakePixmap(), 9: FakePixmap(n=1, colorspace=None)},
        )
        report, written = self._run(doc, None, fmt="png")
        self.assertEqual(report["images"][0]["name"], "page-1-img-1.png")
        self.assertIn(b"ALPHA", written["page-1-img-1.png"])

    def test_jpeg_output_drops_the_alpha_channel(self):
        masked = (1, 9, 100, 80, 8, "DeviceRGB", "", "Im1", "", 0)
        doc = FakeDoc(
            [[masked]],
            {1: _raw("png")},
            {1: FakePixmap(), 9: FakePixmap(n=1, colorspace=None)},
        )
        report, _ = self._run(doc, None, fmt="jpg")
        self.assertEqual(report["images"][0]["ext"], "jpg")

    def test_more_images_than_the_cap_is_refused(self):
        images = [tuple([xref, 0, 10, 10, 8, "DeviceRGB", "", "Im", "DCTDecode", 0]) for xref in range(1, 1003)]
        raws = {xref: _raw("png") for xref in range(1, 1003)}
        pixmaps = {xref: FakePixmap() for xref in range(1, 1003)}
        doc = FakeDoc([images], raws, pixmaps)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            with self.assertRaises(SystemExit):
                self._run(doc, None)
        self.assertEqual(json.loads(out.getvalue().strip())["code"], "TOO_MANY_IMAGES")

    def test_an_empty_selection_reports_zero_images(self):
        doc = FakeDoc([[]], {}, {})
        report, written = self._run(doc, None)
        self.assertEqual(report["images"], [])
        self.assertEqual(written, {})


if __name__ == "__main__":
    unittest.main()
