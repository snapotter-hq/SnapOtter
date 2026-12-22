#!/usr/bin/env python3
"""Certificate-sign a PDF for the PDF editor (pyHanko, incremental update).

Runs last in the export chain, after apply and any qpdf encrypt or linearize:
a signature covers the final bytes, so nothing may rewrite the file after it.
Network access is never needed: no timestamp authority, no revocation fetch.

Args: input, output, password (open password of an encrypted input, or null),
cert (PKCS#12 path), certPassword, field, reason, location, contactInfo.
field is one of:
  {"kind": "existing", "name": str}
  {"kind": "new", "pageIndex": int, "rect": U-space rect}
  {"kind": "invisible"}
For "new", pageTransform (6 numbers) is the page's PyMuPDF transformation matrix
at rotation 0; without it the matrix is computed from the input page.

U-space is the rotation-0, y-down frame of the cropped page. The widget rect
lives in the page's unrotated PDF user space, so the inverse of that matrix
places it, and the page's /Rotate then carries it with the page content. The
widget keeps pyHanko's rotate_with_page flag so its appearance turns with the
page instead of staying upright against a rotated page.
"""

import os

from pdfedit_common import InputError, load_fitz, run

FIELD_PREFIX = "Signature"


def load_signer(cert_path, cert_password):
    """A pyHanko SimpleSigner from a PKCS#12 file.

    SimpleSigner.load_pkcs12 swallows every failure and returns None, which
    cannot tell a wrong password from a damaged file, so the bytes are loaded
    directly. Messages never carry the password.
    """
    from asn1crypto import pkcs12 as asn1_pkcs12
    from pyhanko.sign import signers

    try:
        with open(cert_path, "rb") as fh:
            data = fh.read()
    except OSError:
        raise InputError("cannot read the certificate file", "CERT_INVALID") from None
    try:
        asn1_pkcs12.Pfx.load(data).native
    except Exception:  # noqa: BLE001
        raise InputError("not a PKCS#12 certificate file", "CERT_INVALID") from None

    password = (cert_password or "").encode("utf-8")
    # An archive with no password and one with an empty password are different
    # to the PKCS#12 reader, so an empty entry tries both.
    attempts = [password] if password else [None, b""]
    for attempt in attempts:
        try:
            return signers.SimpleSigner.load_pkcs12_data(data, other_certs=[], passphrase=attempt)
        except ValueError:
            continue
    raise InputError("wrong certificate password", "CERT_PASSWORD")


def widget_names(doc):
    names = set()
    for page in doc:
        for widget in page.widgets() or []:
            names.add(widget.field_name)
    return names


def free_field_name(taken):
    index = 1
    while f"{FIELD_PREFIX}{index}" in taken:
        index += 1
    return f"{FIELD_PREFIX}{index}"


def user_space_box(fitz, doc, page_index, rect, transform):
    """A U-space rect as an (x0, y0, x1, y1) box in PDF user space, y up."""
    if not 0 <= page_index < doc.page_count:
        raise InputError("signature page is out of range", "PAGE_OUT_OF_RANGE")
    if transform is None:
        # transformation_matrix drops the CropBox offset on a rotated page, so
        # the rotation-0 matrix is read from a copy with the rotation cleared.
        page = doc[page_index]
        page.set_rotation(0)
        matrix = page.transformation_matrix
    else:
        if not isinstance(transform, (list, tuple)) or len(transform) != 6:
            raise InputError("pageTransform must be six numbers", "INVALID_SETTINGS")
        matrix = fitz.Matrix(*(float(v) for v in transform))
    try:
        u = fitz.Rect(float(rect["x0"]), float(rect["y0"]), float(rect["x1"]), float(rect["y1"]))
    except (KeyError, TypeError, ValueError):
        raise InputError("invalid signature rect", "INVALID_SETTINGS") from None
    box = fitz.Rect(u).transform(~matrix)
    box.normalize()
    if box.is_empty or box.is_infinite:
        raise InputError("signature rect is empty", "INVALID_SETTINGS")
    return (float(box.x0), float(box.y0), float(box.x1), float(box.y1))


def plan_field(fitz, path, password, field):
    """(field name, SigFieldSpec or None, existing_fields_only)."""
    from pyhanko.sign import fields

    kind = (field or {}).get("kind")
    doc = fitz.open(path)
    try:
        if doc.needs_pass:
            if not password:
                raise InputError("password required", "PASSWORD_REQUIRED")
            if not doc.authenticate(password):
                raise InputError("wrong password", "WRONG_PASSWORD")
        taken = widget_names(doc)
        if kind == "existing":
            name = field.get("name")
            if not name:
                raise InputError("existing field needs a name", "INVALID_SETTINGS")
            return name, None, True
        if kind == "invisible":
            name = free_field_name(taken)
            return name, fields.SigFieldSpec(sig_field_name=name), False
        if kind == "new":
            name = free_field_name(taken)
            page_index = int(field.get("pageIndex", -1))
            box = user_space_box(fitz, doc, page_index, field.get("rect"), field.get("pageTransform"))
            return name, fields.SigFieldSpec(sig_field_name=name, on_page=page_index, box=box), False
        raise InputError("unknown signature field kind", "INVALID_SETTINGS")
    finally:
        doc.close()


def check_existing_field(reader_writer, name):
    from pyhanko.sign import fields

    for found, value, _ref in fields.enumerate_sig_fields(reader_writer):
        if found == name:
            if value is not None:
                raise InputError("that signature field is already signed", "FIELD_ALREADY_SIGNED")
            return
    raise InputError("signature field not found", "FIELD_NOT_FOUND")


def pin_encrypt_dictionary(writer):
    """Give a direct /Encrypt dictionary an object number.

    pyHanko skips encrypting the encryption dictionary by its object number, so
    a file that inlines the dictionary in the trailer (MuPDF does, qpdf does
    not) cannot be rewritten as it stands.
    """
    from pyhanko.pdf_utils import generic

    if not isinstance(writer._encrypt, generic.IndirectObject):
        writer._encrypt = writer.add_object(writer._encrypt)


def sign(args):
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.pdf_utils.misc import PdfReadError
    from pyhanko.sign import signers

    fitz = load_fitz()
    source = args.get("input")
    output = args.get("output")
    if not source or not output:
        raise InputError("missing input or output", "INVALID_SETTINGS")
    if os.path.abspath(source) == os.path.abspath(output):
        raise InputError("output must differ from input", "INVALID_SETTINGS")
    cert = args.get("cert")
    if not cert:
        raise InputError("missing certificate", "CERT_INVALID")

    password = args.get("password")
    field = dict(args.get("field") or {})
    if args.get("pageTransform") is not None:
        field["pageTransform"] = args["pageTransform"]
    signer = load_signer(cert, args.get("certPassword"))
    name, spec, existing_only = plan_field(fitz, source, password, field)

    meta = signers.PdfSignatureMetadata(
        field_name=name,
        md_algorithm="sha256",
        reason=args.get("reason") or None,
        location=args.get("location") or None,
        contact_info=args.get("contactInfo") or None,
    )
    with open(source, "rb") as src, open(output, "wb") as out:
        try:
            writer = IncrementalPdfFileWriter(src, strict=False)
            if writer.prev.encrypted:
                if not password:
                    raise InputError("password required", "PASSWORD_REQUIRED")
                writer.encrypt(password.encode("utf-8"))
                pin_encrypt_dictionary(writer)
        except PdfReadError:
            raise InputError("cannot open the PDF for signing", "WRONG_PASSWORD") from None
        if existing_only:
            check_existing_field(writer, name)
        signers.sign_pdf(
            writer,
            meta,
            signer=signer,
            new_field_spec=spec,
            existing_fields_only=existing_only,
            output=out,
        )
    return {"field": name}


def main(args):
    try:
        return sign(args)
    except BaseException:
        _discard(args.get("output"))
        raise


def _discard(path):
    """A half-written signed file must not be mistaken for a result."""
    if path and os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            pass


if __name__ == "__main__":
    run(main)
