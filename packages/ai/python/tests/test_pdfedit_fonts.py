import os
import struct
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_common import InputError, hex_to_rgb, rgb_to_hex, run  # noqa: E402
from pdfedit_fixtures import font_file_from_builtin  # noqa: E402
from pdfedit_fonts import FontResolver, has_all_glyphs, needs_shaping, ttc_face_bytes  # noqa: E402


def test_segment_falls_back_to_builtin_and_cjk_when_noto_missing():
    resolver = FontResolver({"noto-sans:regular": None, "noto-sans-cjk-sc:regular": None})
    runs = resolver.segment("Hello 世界", "noto-sans")
    assert runs == [("Hello ", "noto-sans:regular"), ("世界", "builtin:cjk")]


def test_segment_prefers_installed_font_for_covered_chars(tmp_path):
    path = font_file_from_builtin(tmp_path, "helv")
    resolver = FontResolver({"noto-sans:regular": path})
    runs = resolver.segment("Hello", "noto-sans")
    assert runs == [("Hello", "noto-sans:regular")]
    font, insert_name, file, builtin = resolver.font_for("noto-sans", False, False)
    assert file == path
    assert builtin == "helv"
    assert insert_name != "helv"


def test_segment_uses_installed_script_font(tmp_path):
    cjk_file = os.path.join(str(tmp_path), "cjk.ttf")
    with open(cjk_file, "wb") as f:
        f.write(fitz.Font("cjk").buffer)
    resolver = FontResolver({"noto-sans-cjk-sc:regular": cjk_file})
    assert resolver.segment("a世", "noto-sans") == [
        ("a", "noto-sans:regular"),
        ("世", "noto-sans-cjk-sc:regular"),
    ]


def test_segment_style_picks_bold_builtin():
    resolver = FontResolver({})
    assert resolver.segment("Hi", "noto-serif", bold=True) == [("Hi", "noto-serif:bold")]
    assert resolver.font_by_key("noto-serif:bold")[1] == "tibo"


def test_whitespace_joins_the_neighbouring_run():
    resolver = FontResolver({})
    runs = resolver.segment("世 界", "noto-sans")
    assert runs == [("世 界", "builtin:cjk")]


def test_font_for_unknown_style_key_uses_builtin():
    resolver = FontResolver({})
    font, insert_name, file, builtin = resolver.font_for("courier", True, True)
    assert (insert_name, file, builtin) == ("cobi", None, "cobi")


def test_needs_shaping():
    assert needs_shaping("مرحبا")
    assert needs_shaping("नमस्ते")
    assert not needs_shaping("Hello")
    assert not needs_shaping("世界")


def test_has_all_glyphs():
    helv = fitz.Font("helv")
    assert has_all_glyphs(helv, "Hello world\n")
    assert not has_all_glyphs(helv, "世界")
    assert has_all_glyphs(helv, " \t​")


def test_ttc_face_extraction(tmp_path):
    ttf = fitz.Font("cjk").buffer
    num = struct.unpack(">H", ttf[4:6])[0]
    dir_len = 12 + 16 * num
    ttc_header = 12 + 4 * 2
    face_size = dir_len
    body_start = ttc_header + 2 * face_size
    records, body = [], b""
    for i in range(num):
        tag, chk, off, length = struct.unpack(">4sIII", ttf[12 + 16 * i : 28 + 16 * i])
        records.append((tag, chk, body_start + len(body), length))
        body += ttf[off : off + length] + b"\0" * (-length % 4)
    face = ttf[:12] + b"".join(struct.pack(">4sIII", *r) for r in records)
    ttc = b"ttcf" + struct.pack(">III", 0x00010000, 2, ttc_header) + struct.pack(">I", ttc_header + face_size)
    ttc += face + face + body
    path = os.path.join(str(tmp_path), "fake.ttc")
    with open(path, "wb") as f:
        f.write(ttc)
    assert fitz.Font(fontbuffer=ttc_face_bytes(path, 1)).has_glyph(0x4E16)
    resolver = FontResolver({"noto-sans-cjk-sc:regular": f"{path}#1"})
    runs = resolver.segment("世", "noto-sans")
    assert runs == [("世", "noto-sans-cjk-sc:regular")]
    assert resolver.font_for("noto-sans-cjk-sc")[2].endswith(".ttf")


def test_color_helpers():
    assert hex_to_rgb("#ff0000") == (1.0, 0.0, 0.0)
    assert rgb_to_hex((1, 0, 0)) == "#ff0000"
    assert rgb_to_hex(None) is None
    assert rgb_to_hex((0.5,)) == "#808080"
    with pytest.raises(InputError) as err:
        hex_to_rgb("red")
    assert err.value.code == "INVALID_SETTINGS"


def test_run_prints_ok_and_error_lines(capsys):
    run(lambda args: {"n": args["n"]}, ["x", '{"n": 3}'])
    assert capsys.readouterr().out.strip() == '{"ok": true, "n": 3}'

    def bad(_):
        raise InputError("nope", "PASSWORD_REQUIRED")

    # A coded answer exits 0: the docs bridge turns any nonzero exit into a
    # generic failure and drops the code.
    with pytest.raises(SystemExit) as exit_info:
        run(bad, ["x", "{}"])
    assert exit_info.value.code == 0
    assert capsys.readouterr().out.strip() == '{"error": "nope", "code": "PASSWORD_REQUIRED"}'

    with pytest.raises(SystemExit) as crash:
        run(lambda _: 1 / 0, ["x", "{}"])
    assert crash.value.code == 1
    assert '"error"' in capsys.readouterr().out


def test_missing_bold_falls_back_to_installed_regular_file(tmp_path):
    path = font_file_from_builtin(tmp_path, "helv")
    resolver = FontResolver(
        {
            "noto-sans:regular": path,
            "noto-sans:bold": None,
            "noto-sans:italic": None,
            "noto-sans:boldItalic": None,
        }
    )
    for bold, italic in ((True, False), (False, True), (True, True)):
        _font, _name, file, _builtin = resolver.font_for("noto-sans", bold, italic)
        assert file == path


def test_bold_italic_prefers_installed_bold_over_regular(tmp_path):
    regular = font_file_from_builtin(tmp_path, "helv", "regular.ttf")
    bold = font_file_from_builtin(tmp_path, "hebo", "bold.ttf")
    resolver = FontResolver(
        {"noto-sans:regular": regular, "noto-sans:bold": bold, "noto-sans:boldItalic": None}
    )
    assert resolver.font_for("noto-sans", True, True)[2] == bold
    assert resolver.font_for("noto-sans", False, True)[2] == regular


def test_nothing_installed_uses_builtin():
    resolver = FontResolver({"noto-sans:regular": None, "noto-sans:bold": "/no/such/file.ttf"})
    assert resolver.font_for("noto-sans", True, False)[2:] == (None, "hebo")
