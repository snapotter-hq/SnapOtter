import datetime
import json
import os
import shutil
import socket
import subprocess
import sys

import pytest

fitz = pytest.importorskip("fitz")
pytest.importorskip("pyhanko")

HERE = os.path.dirname(__file__)
PYTHON_DIR = os.path.join(HERE, "..")
sys.path.insert(0, HERE)
sys.path.insert(0, PYTHON_DIR)

# cryptography is a hard dependency of pyHanko, so the pyhanko skip covers it.
from cryptography import x509  # noqa: E402
from cryptography.hazmat.primitives import hashes, serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from cryptography.hazmat.primitives.serialization import pkcs12  # noqa: E402
from cryptography.x509.oid import NameOID  # noqa: E402

from doc_editor_sigs import list_signatures  # noqa: E402
from pdfedit_common import InputError  # noqa: E402
from pdfedit_fixtures import make_pdf  # noqa: E402
from pdfedit_forms import create_fields  # noqa: E402

CERT_PW = "correct horse"
SIGN = os.path.join(PYTHON_DIR, "doc_editor_sign.py")
SIGS = os.path.join(PYTHON_DIR, "doc_editor_sigs.py")


@pytest.fixture(scope="module")
def p12(tmp_path_factory):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Ada Signer")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=30))
        .sign(key, hashes.SHA256())
    )
    data = pkcs12.serialize_key_and_certificates(
        b"ada", key, cert, None, serialization.BestAvailableEncryption(CERT_PW.encode())
    )
    path = tmp_path_factory.mktemp("cert") / "ada.p12"
    path.write_bytes(data)
    return str(path)


def run_cli(script, args):
    proc = subprocess.run(
        [sys.executable, script, json.dumps(args)], capture_output=True, text=True
    )
    lines = proc.stdout.strip().splitlines()
    assert len(lines) == 1, proc.stdout + proc.stderr
    return proc.returncode, json.loads(lines[0]), proc


def sign_args(tmp_path, p12, src, field, **kw):
    args = {
        "input": src,
        "output": os.path.join(str(tmp_path), "signed.pdf"),
        "password": None,
        "cert": p12,
        "certPassword": CERT_PW,
        "field": field,
        "reason": "I approve",
        "location": "Singapore",
        "contactInfo": "ada@example.com",
    }
    args.update(kw)
    return args


def sign_ok(tmp_path, p12, src, field, **kw):
    args = sign_args(tmp_path, p12, src, field, **kw)
    code, out, proc = run_cli(SIGN, args)
    assert code == 0 and out["ok"], out
    return args["output"], out


def test_unsigned_pdf_has_no_signatures(tmp_path):
    assert list_signatures(make_pdf(tmp_path), None) == []
    code, out, _ = run_cli(SIGS, {"input": make_pdf(tmp_path)})
    assert code == 0 and out["signatures"] == []


def test_invisible_signature_is_intact(tmp_path, p12):
    path, out = sign_ok(tmp_path, p12, make_pdf(tmp_path), {"kind": "invisible"})
    assert out["field"] == "Signature1"
    code, res, _ = run_cli(SIGS, {"input": path})
    (sig,) = res["signatures"]
    assert code == 0
    assert sig["field"] == "Signature1"
    assert sig["signer"] == "Ada Signer"
    assert sig["intact"] is True
    assert sig["coversWholeDocument"] is True
    assert sig["modifiedAfter"] is False
    assert sig["trusted"] is False
    assert sig["signedAt"]


def test_visible_new_field_lands_in_the_u_rect(tmp_path, p12):
    src = make_pdf(tmp_path)
    page = fitz.open(src)[0]
    field = {
        "kind": "new",
        "pageIndex": 0,
        "rect": {"x0": 100, "y0": 600, "x1": 300, "y1": 660},
        "pageTransform": list(page.transformation_matrix),
    }
    path, _ = sign_ok(tmp_path, p12, src, field)
    widget = next(iter(fitz.open(path)[0].widgets()))
    assert widget.field_type_string == "Signature"
    assert tuple(round(v, 1) for v in widget.rect) == (100, 600, 300, 660)
    (sig,) = list_signatures(path, None)
    assert sig["intact"] is True


@pytest.mark.parametrize("rotate", [90, 180, 270])
def test_visible_signature_on_a_rotated_cropped_page(tmp_path, p12, rotate):
    src = make_pdf(
        tmp_path,
        pages=[{"w": 612, "h": 792, "cropbox": (20, 30, 520, 700), "rotate": rotate}],
    )
    doc = fitz.open(src)
    doc[0].set_rotation(0)
    transform = list(doc[0].transformation_matrix)
    u = {"x0": 50, "y0": 80, "x1": 250, "y1": 140}
    path, _ = sign_ok(
        tmp_path,
        p12,
        src,
        {"kind": "new", "pageIndex": 0, "rect": u, "pageTransform": transform},
    )
    out = fitz.open(path)
    assert out[0].rotation == rotate
    widget = next(iter(out[0].widgets()))
    # PyMuPDF reports annotation rects in the unrotated frame, which is the
    # frame U-space is defined in.
    got = tuple(round(v, 1) for v in widget.rect)
    want = (u["x0"], u["y0"], u["x1"], u["y1"])
    assert got == pytest.approx(want, abs=0.2)
    # The rect is where the user drew it once the page rotation is applied too.
    shown = widget.rect * out[0].rotation_matrix
    box = fitz.Rect(*want) * out[0].rotation_matrix
    assert tuple(shown) == pytest.approx(tuple(box), abs=0.2)
    (sig,) = list_signatures(path, None)
    assert sig["intact"] is True


def test_page_transform_is_computed_when_omitted(tmp_path, p12):
    src = make_pdf(tmp_path, pages=[{"cropbox": (20, 30, 520, 700), "rotate": 90}])
    u = {"x0": 50, "y0": 80, "x1": 250, "y1": 140}
    path, _ = sign_ok(tmp_path, p12, src, {"kind": "new", "pageIndex": 0, "rect": u})
    widget = next(iter(fitz.open(path)[0].widgets()))
    assert tuple(widget.rect) == pytest.approx((50, 80, 250, 140), abs=0.2)


def test_existing_empty_field_is_signed(tmp_path, p12):
    doc = fitz.open(make_pdf(tmp_path))
    create_fields(
        doc[0],
        [
            {
                "id": "s1",
                "type": "formField",
                "fieldType": "signature",
                "name": "Approver",
                "rect": {"x0": 72, "y0": 300, "x1": 200, "y1": 340},
            }
        ],
        [],
    )
    src = os.path.join(str(tmp_path), "form.pdf")
    doc.save(src)
    path, out = sign_ok(tmp_path, p12, src, {"kind": "existing", "name": "Approver"})
    assert out["field"] == "Approver"
    (sig,) = list_signatures(path, None)
    assert sig["field"] == "Approver" and sig["intact"] is True


def test_missing_existing_field(tmp_path, p12):
    args = sign_args(tmp_path, p12, make_pdf(tmp_path), {"kind": "existing", "name": "Nope"})
    code, out, _ = run_cli(SIGN, args)
    assert code == 1 and out["code"] == "FIELD_NOT_FOUND"
    assert not os.path.exists(args["output"])


def test_modification_after_signing_is_reported(tmp_path, p12):
    path, _ = sign_ok(tmp_path, p12, make_pdf(tmp_path), {"kind": "invisible"})
    doc = fitz.open(path)
    doc[0].add_text_annot((300, 300), "late note")
    doc.saveIncr()
    doc.close()
    (sig,) = list_signatures(path, None)
    assert sig["modifiedAfter"] is True
    assert sig["coversWholeDocument"] is False
    assert sig["modificationLevel"] in {"ANNOTATIONS", "OTHER", "FORM_FILLING"}


def test_tampered_bytes_are_not_intact(tmp_path, p12):
    path, _ = sign_ok(tmp_path, p12, make_pdf(tmp_path), {"kind": "invisible"})
    data = bytearray(open(path, "rb").read())
    at = data.index(b"I approve")
    data[at : at + 9] = b"I APPROVE"
    open(path, "wb").write(data)
    (sig,) = list_signatures(path, None)
    assert sig["intact"] is False


def test_wrong_cert_password(tmp_path, p12):
    args = sign_args(tmp_path, p12, make_pdf(tmp_path), {"kind": "invisible"}, certPassword="nope")
    code, out, proc = run_cli(SIGN, args)
    assert code == 1 and out["code"] == "CERT_PASSWORD"
    assert "nope" not in proc.stdout + proc.stderr
    assert not os.path.exists(args["output"])


def test_unreadable_cert(tmp_path, p12):
    junk = os.path.join(str(tmp_path), "junk.p12")
    open(junk, "wb").write(b"not a certificate")
    args = sign_args(tmp_path, junk, make_pdf(tmp_path), {"kind": "invisible"})
    code, out, _ = run_cli(SIGN, args)
    assert code == 1 and out["code"] == "CERT_INVALID"
    args = sign_args(tmp_path, junk + ".missing", make_pdf(tmp_path), {"kind": "invisible"})
    code, out, _ = run_cli(SIGN, args)
    assert code == 1 and out["code"] == "CERT_INVALID"


def test_encrypted_pdf_is_signed_and_stays_encrypted(tmp_path, p12):
    src = make_pdf(tmp_path, password="s3cret")
    path, _ = sign_ok(tmp_path, p12, src, {"kind": "invisible"}, password="s3cret")
    doc = fitz.open(path)
    assert doc.needs_pass
    assert doc.authenticate("s3cret")
    assert "Hello" in doc[0].get_text()
    (sig,) = list_signatures(path, "s3cret")
    assert sig["intact"] is True


@pytest.mark.skipif(shutil.which("qpdf") is None, reason="qpdf not installed")
def test_qpdf_encrypted_pdf_is_signed(tmp_path, p12):
    """The production order: apply, qpdf encrypt, then sign."""
    plain = make_pdf(tmp_path)
    src = os.path.join(str(tmp_path), "qpdf-enc.pdf")
    subprocess.run(
        ["qpdf", "--encrypt", "s3cret", "owner99", "256", "--", plain, src], check=True
    )
    path, _ = sign_ok(tmp_path, p12, src, {"kind": "invisible"}, password="s3cret")
    check = subprocess.run(
        ["qpdf", "--password=s3cret", "--check", path], capture_output=True, text=True
    )
    assert check.returncode == 0, check.stdout + check.stderr
    (sig,) = list_signatures(path, "s3cret")
    assert sig["intact"] is True


def test_encrypted_pdf_needs_its_password(tmp_path, p12):
    src = make_pdf(tmp_path, password="s3cret")
    args = sign_args(tmp_path, p12, src, {"kind": "invisible"})
    code, out, _ = run_cli(SIGN, args)
    assert code == 1 and out["code"] == "PASSWORD_REQUIRED"
    args = sign_args(tmp_path, p12, src, {"kind": "invisible"}, password="hunter22")
    code, out, proc = run_cli(SIGN, args)
    assert code == 1 and out["code"] == "WRONG_PASSWORD"
    assert "hunter22" not in out["error"]


def test_second_signature_gets_a_new_field_name(tmp_path, p12):
    first, _ = sign_ok(tmp_path, p12, make_pdf(tmp_path), {"kind": "invisible"})
    second_args = sign_args(tmp_path, p12, first, {"kind": "invisible"})
    second_args["output"] = os.path.join(str(tmp_path), "twice.pdf")
    code, out, _ = run_cli(SIGN, second_args)
    assert code == 0 and out["field"] == "Signature2"
    sigs = list_signatures(second_args["output"], None)
    assert [s["field"] for s in sigs] == ["Signature1", "Signature2"]
    assert sigs[0]["modifiedAfter"] is True and sigs[0]["intact"] is True


def test_page_out_of_range(tmp_path, p12):
    field = {"kind": "new", "pageIndex": 4, "rect": {"x0": 1, "y0": 1, "x1": 50, "y1": 50}}
    code, out, _ = run_cli(SIGN, sign_args(tmp_path, p12, make_pdf(tmp_path), field))
    assert code == 1 and out["code"] == "PAGE_OUT_OF_RANGE"


def test_validation_makes_no_network_connection(tmp_path, p12, monkeypatch):
    path, _ = sign_ok(tmp_path, p12, make_pdf(tmp_path), {"kind": "invisible"})

    def refuse(*_a, **_k):
        raise AssertionError("network access attempted")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket, "getaddrinfo", refuse)
    (sig,) = list_signatures(path, None)
    assert sig["intact"] is True


def test_sigs_encrypted_needs_password(tmp_path, p12):
    src = make_pdf(tmp_path, password="s3cret")
    path, _ = sign_ok(tmp_path, p12, src, {"kind": "invisible"}, password="s3cret")
    with pytest.raises(InputError) as err:
        list_signatures(path, None)
    assert err.value.code == "PASSWORD_REQUIRED"
