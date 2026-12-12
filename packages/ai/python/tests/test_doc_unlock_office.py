"""doc_unlock_office decides which package to decrypt and how to report it.

The real msoffcrypto call is a thin library shim, so the branches are exercised
here with a stand-in module; the fleet and Docker lanes run the real decryption
against a fixture.
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import doc_unlock_office  # noqa: E402


class InvalidKeyError(Exception):
    pass


class DecryptionError(Exception):
    pass


class _OfficeFile:
    encrypted = True
    password = "right"
    failure = None

    def __init__(self, source):
        self._source = source

    def is_encrypted(self):
        return self.encrypted

    def load_key(self, password):
        if self.failure is not None:
            raise self.failure
        self._password = password

    def decrypt(self, target):
        if self._password != self.password:
            raise InvalidKeyError("The file could not be decrypted with this password")
        target.write(b"decrypted-bytes")


def _run(monkeypatch, args):
    import types

    fake = types.ModuleType("msoffcrypto")
    fake.OfficeFile = _OfficeFile
    monkeypatch.setitem(sys.modules, "msoffcrypto", fake)
    monkeypatch.setattr(sys, "argv", ["doc_unlock_office.py", json.dumps(args)])
    doc_unlock_office.main()


def test_plain_package_is_copied_through(tmp_path, monkeypatch, capsys):
    source = tmp_path / "plain.xlsx"
    source.write_bytes(b"plain-bytes")
    target = tmp_path / "out.xlsx"
    _OfficeFile.encrypted = False
    _OfficeFile.failure = None

    _run(monkeypatch, {"path": str(source), "out": str(target), "password": "whatever"})

    assert json.loads(capsys.readouterr().out) == {"ok": True, "decrypted": False}
    assert target.read_bytes() == b"plain-bytes"


def test_correct_password_decrypts(tmp_path, monkeypatch, capsys):
    source = tmp_path / "encrypted.xlsx"
    source.write_bytes(b"ole")
    target = tmp_path / "out.xlsx"
    _OfficeFile.encrypted = True
    _OfficeFile.failure = None

    _run(monkeypatch, {"path": str(source), "out": str(target), "password": "right"})

    assert json.loads(capsys.readouterr().out) == {"ok": True, "decrypted": True}
    assert target.read_bytes() == b"decrypted-bytes"


def test_wrong_password_is_a_coded_input_error(tmp_path, monkeypatch, capsys):
    source = tmp_path / "encrypted.xlsx"
    source.write_bytes(b"ole")
    _OfficeFile.encrypted = True
    _OfficeFile.failure = None

    _run(monkeypatch, {"path": str(source), "out": str(tmp_path / "out.xlsx"), "password": "nope"})

    body = json.loads(capsys.readouterr().out)
    assert body["ok"] is False
    assert body["code"] == "INVALID_PASSWORD"


def test_unsupported_encryption_is_not_reported_as_a_wrong_password(tmp_path, monkeypatch, capsys):
    source = tmp_path / "legacy.xls"
    source.write_bytes(b"ole")
    _OfficeFile.encrypted = True
    _OfficeFile.failure = ValueError("Unsupported encryption method")

    _run(monkeypatch, {"path": str(source), "out": str(tmp_path / "out.xlsx"), "password": "pw"})

    body = json.loads(capsys.readouterr().out)
    assert body["ok"] is False
    assert body["code"] == "ENCRYPTION_UNSUPPORTED"
    _OfficeFile.failure = None


def test_missing_path_exits_nonzero(monkeypatch, capsys):
    monkeypatch.setitem(sys.modules, "msoffcrypto", None)
    monkeypatch.setattr(sys, "argv", ["doc_unlock_office.py", json.dumps({"password": "pw"})])
    try:
        doc_unlock_office.main()
    except SystemExit as exc:
        assert exc.code == 1
    else:
        raise AssertionError("main() should exit 1 without path/out")
    assert json.loads(capsys.readouterr().out)["error"] == "missing path/out"


def test_missing_library_is_reported(tmp_path, monkeypatch, capsys):
    monkeypatch.setitem(sys.modules, "msoffcrypto", None)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "doc_unlock_office.py",
            json.dumps({"path": str(tmp_path / "in.xlsx"), "out": str(tmp_path / "o.xlsx")}),
        ],
    )
    try:
        doc_unlock_office.main()
    except SystemExit as exc:
        assert exc.code == 1
    else:
        raise AssertionError("main() should exit 1 when msoffcrypto is missing")
    assert json.loads(capsys.readouterr().out)["error"] == "msoffcrypto-tool not installed"