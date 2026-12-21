"""Font resolution for the pdf editor: catalog files, script fallback, glyph coverage.

The catalog itself lives in packages/shared/src/pdf-editor/fonts.ts. The API
resolves it to absolute paths and hands this module a `font_paths` map, so this
file only mirrors the two facts it cannot be told: which catalog fonts cover a
script, and which Base-14 face stands in for an uninstalled font.
"""

import atexit
import os
import shutil
import struct
import sys
import tempfile
import unicodedata

from pdfedit_common import load_fitz

STYLES = ("regular", "bold", "italic", "boldItalic")

# Mirrors PDF_EDITOR_FONTS[].scripts, in preference order per script.
SCRIPT_FONTS = {
    "Latin": ["noto-sans"],
    "Greek": ["noto-sans"],
    "Cyrillic": ["noto-sans"],
    "Arabic": ["noto-sans-arabic"],
    "Hebrew": ["noto-sans-hebrew"],
    "Devanagari": ["noto-sans-devanagari"],
    "Bengali": ["noto-sans-bengali"],
    "Thai": ["noto-sans-thai"],
    "Han": ["noto-sans-cjk-sc", "noto-sans-cjk-jp", "noto-sans-cjk-tc", "noto-sans-cjk-kr"],
    "Hiragana": ["noto-sans-cjk-jp", "noto-sans-cjk-sc"],
    "Katakana": ["noto-sans-cjk-jp", "noto-sans-cjk-sc"],
    "Hangul": ["noto-sans-cjk-kr", "noto-sans-cjk-sc"],
}
CJK_SCRIPTS = {"Han", "Hiragana", "Katakana", "Hangul"}
SHAPING_SCRIPTS = {"Arabic", "Hebrew", "Devanagari", "Bengali", "Thai"}

_BUILTINS = {
    "helv": {"regular": "helv", "bold": "hebo", "italic": "heit", "boldItalic": "hebi"},
    "tiro": {"regular": "tiro", "bold": "tibo", "italic": "tiit", "boldItalic": "tibi"},
    "cour": {"regular": "cour", "bold": "cobo", "italic": "coit", "boldItalic": "cobi"},
}

# (start, end inclusive, script)
_RANGES = [
    (0x0590, 0x05FF, "Hebrew"),
    (0xFB1D, 0xFB4F, "Hebrew"),
    (0x0600, 0x06FF, "Arabic"),
    (0x0750, 0x077F, "Arabic"),
    (0x08A0, 0x08FF, "Arabic"),
    (0xFB50, 0xFDFF, "Arabic"),
    (0xFE70, 0xFEFF, "Arabic"),
    (0x0900, 0x097F, "Devanagari"),
    (0x0980, 0x09FF, "Bengali"),
    (0x0E00, 0x0E7F, "Thai"),
    (0x3040, 0x309F, "Hiragana"),
    (0x30A0, 0x30FF, "Katakana"),
    (0x31F0, 0x31FF, "Katakana"),
    (0xAC00, 0xD7AF, "Hangul"),
    (0x1100, 0x11FF, "Hangul"),
    (0x3130, 0x318F, "Hangul"),
    (0x2E80, 0x2FDF, "Han"),
    (0x3000, 0x303F, "Han"),
    (0x3400, 0x4DBF, "Han"),
    (0x4E00, 0x9FFF, "Han"),
    (0xF900, 0xFAFF, "Han"),
    (0xFF00, 0xFFEF, "Han"),
    (0x20000, 0x2FA1F, "Han"),
    (0x0370, 0x03FF, "Greek"),
    (0x0400, 0x052F, "Cyrillic"),
]


def script_of(ch):
    """Script name for a character by code point range; 'Latin' for the rest."""
    cp = ord(ch)
    for start, end, script in _RANGES:
        if start <= cp <= end:
            return script
    return "Latin"


def needs_shaping(text):
    """True when the text has code points that need complex-script shaping."""
    return any(script_of(c) in SHAPING_SCRIPTS for c in text)


def _ignorable(ch):
    return ch.isspace() or unicodedata.category(ch) in ("Cc", "Cf")


def has_all_glyphs(font, text):
    """Whether `font` has a glyph for every visible character of `text`."""
    return all(_ignorable(c) or font.has_glyph(ord(c)) for c in text)


def _builtin_family(font_id):
    if "mono" in font_id or font_id == "courier":
        return "cour"
    if "serif" in font_id and "sans" not in font_id or font_id == "times":
        return "tiro"
    return "helv"


def _style_key(bold, italic):
    if bold and italic:
        return "boldItalic"
    if bold:
        return "bold"
    return "italic" if italic else "regular"


def _style_chain(style):
    # Same fallback as resolveFontStyle in fonts.ts.
    if style == "boldItalic":
        return ["boldItalic", "bold", "regular"]
    return [style, "regular"] if style != "regular" else ["regular"]


def ttc_face_bytes(path, index):
    """Standalone sfnt bytes for one face of a .ttc collection.

    PyMuPDF opens only face 0 of a collection, and the Noto CJK catalog entries
    are faces 1 to 4 of one file, so the face is cut out into its own font.
    """
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"ttcf":
        return data
    count = struct.unpack(">I", data[8:12])[0]
    if index >= count:
        raise ValueError(f"face {index} not in {path}")
    face = struct.unpack(">I", data[12 + 4 * index : 16 + 4 * index])[0]
    tag, num_tables = data[face : face + 4], struct.unpack(">H", data[face + 4 : face + 6])[0]
    header_len = 12 + 16 * num_tables
    records = []
    body = b""
    for i in range(num_tables):
        rec = data[face + 12 + 16 * i : face + 28 + 16 * i]
        t_tag, checksum, offset, length = struct.unpack(">4sIII", rec)
        records.append((t_tag, checksum, header_len + len(body), length))
        body += data[offset : offset + length] + b"\0" * (-length % 4)
    out = tag + data[face + 4 : face + 12] + b"".join(struct.pack(">4sIII", *r) for r in records)
    return out + body


class FontResolver:
    """Resolves editor fonts to PyMuPDF fonts and picks per-character fallbacks."""

    def __init__(self, font_paths):
        self.font_paths = dict(font_paths or {})
        self._fonts = {}
        self._tmp = None

    def _tmp_dir(self):
        if self._tmp is None:
            self._tmp = tempfile.mkdtemp(prefix="pdfedit-fonts-")
            atexit.register(shutil.rmtree, self._tmp, ignore_errors=True)
        return self._tmp

    def _installed_file(self, font_id, style):
        """A loadable standalone font file for the catalog key, or None.

        Walks the same style chain as resolveFontStyle in fonts.ts, skipping
        styles that are missing or not installed.
        """
        for candidate in _style_chain(style):
            spec = self.font_paths.get(f"{font_id}:{candidate}")
            if not spec:
                continue
            path, _, face = spec.partition("#")
            if not os.path.isfile(path):
                continue
            if face and path.lower().endswith(".ttc"):
                out = os.path.join(self._tmp_dir(), f"{font_id}-{candidate}-{face}.ttf")
                if not os.path.exists(out):
                    with open(out, "wb") as f:
                        f.write(ttc_face_bytes(path, int(face)))
                return out
            return path
        return None

    def font_by_key(self, key):
        """(fitz.Font, insert_name, file_or_None, builtin_name) for a key from segment().

        `file` is None for built-in faces. The special key "builtin:cjk" is the
        PyMuPDF fallback CJK font; callers embed it from `font.buffer`.
        """
        if key in self._fonts:
            return self._fonts[key]
        fitz = load_fitz()
        font_id, _, style = key.partition(":")
        if font_id == "builtin":
            name = style
            result = (fitz.Font(name), name, None, name)
        else:
            family = _builtin_family(font_id)
            builtin = _BUILTINS[family][style]
            file = self._installed_file(font_id, style)
            font = None
            if file:
                try:
                    font = fitz.Font(fontfile=file)
                except Exception as exc:  # noqa: BLE001
                    print(f"pdfedit_fonts: cannot load {file}: {exc}", file=sys.stderr)
                    file = None
            if font is None:
                result = (fitz.Font(builtin), builtin, None, builtin)
            else:
                insert = "pe" + "".join(c if c.isalnum() else "_" for c in key)
                result = (font, insert, file, builtin)
        self._fonts[key] = result
        return result

    def font_for(self, font_id, bold=False, italic=False):
        """Resolve a catalog font and style. Falls back to the Base-14 face when
        the file is not installed."""
        return self.font_by_key(f"{font_id}:{_style_key(bold, italic)}")

    def segment(self, text, preferred_id, bold=False, italic=False):
        """Split text into [(run_text, font_key)] runs, one font per run.

        Each character uses the preferred font when it has the glyph, else an
        installed catalog font for the character's script, else a built-in face
        (PyMuPDF's CJK fallback for CJK scripts).
        """
        style = _style_key(bold, italic)
        preferred_key = f"{preferred_id}:{style}"
        preferred = self.font_by_key(preferred_key)[0]
        builtin_key = f"builtin:{self.font_by_key(preferred_key)[3]}"
        runs = []
        current_key = None
        for ch in text:
            if _ignorable(ch):
                key = current_key or preferred_key
            else:
                key = self._key_for_char(ch, preferred, preferred_key, builtin_key, style)
            if runs and runs[-1][1] == key:
                runs[-1] = (runs[-1][0] + ch, key)
            else:
                runs.append((ch, key))
            current_key = key
        return runs

    def _key_for_char(self, ch, preferred, preferred_key, builtin_key, style):
        cp = ord(ch)
        if preferred.has_glyph(cp):
            return preferred_key
        script = script_of(ch)
        for font_id in SCRIPT_FONTS.get(script, []):
            if self._installed_file(font_id, style) is None:
                continue
            key = f"{font_id}:{style}"
            if self.font_by_key(key)[0].has_glyph(cp):
                return key
        if self.font_by_key(builtin_key)[0].has_glyph(cp):
            return builtin_key
        if script in CJK_SCRIPTS and self.font_by_key("builtin:cjk")[0].has_glyph(cp):
            return "builtin:cjk"
        return preferred_key
