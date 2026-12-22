#!/usr/bin/env python3
"""List and check the embedded signatures of a PDF for the PDF editor.

Args: input, password (open password or null). Result: {"signatures": [...]},
one entry per signed field: field, signer (subject common name), signedAt (ISO
8601 or null), intact (the signed bytes still match the signature),
coversWholeDocument (the signature covers the file to its last byte),
modifiedAfter (the file changed after signing), modificationLevel and
trusted (always false: no trust roots are configured).

Validation never touches the network: allow_fetching is off, so no OCSP, CRL or
AIA request leaves the machine, and an unsigned PDF returns an empty list.
"""

from pdfedit_common import InputError, load_fitz, run


def signer_name(cert):
    """The subject common name of an asn1crypto certificate, else its summary."""
    if cert is None:
        return None
    native = cert.subject.native
    return native.get("common_name") or cert.subject.human_friendly


def describe(embedded, context):
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko.sign.validation.status import SignatureCoverageLevel

    entry = {
        "field": embedded.field_name,
        "signer": signer_name(getattr(embedded, "signer_cert", None)),
        "signedAt": None,
        "intact": False,
        "coversWholeDocument": False,
        "modifiedAfter": True,
        "modificationLevel": None,
        "trusted": False,
    }
    reported = embedded.self_reported_timestamp
    if reported is not None:
        entry["signedAt"] = reported.isoformat()
    try:
        status = validate_pdf_signature(embedded, context)
    except Exception:  # noqa: BLE001
        return entry
    entry["intact"] = bool(status.intact and status.valid)
    coverage = status.coverage
    entry["coversWholeDocument"] = coverage == SignatureCoverageLevel.ENTIRE_FILE
    entry["modifiedAfter"] = coverage != SignatureCoverageLevel.ENTIRE_FILE
    if status.modification_level is not None:
        entry["modificationLevel"] = status.modification_level.name
    return entry


def list_signatures(path, password):
    from pyhanko.pdf_utils.misc import PdfReadError
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko_certvalidator import ValidationContext

    context = ValidationContext(trust_roots=[], allow_fetching=False)
    with open(path, "rb") as fh:
        try:
            reader = PdfFileReader(fh, strict=False)
            if reader.encrypted:
                if not password:
                    raise InputError("password required", "PASSWORD_REQUIRED")
                reader.decrypt(password.encode("utf-8"))
            embedded = list(reader.embedded_signatures)
        except PdfReadError:
            raise InputError("cannot read the PDF", "WRONG_PASSWORD") from None
        return [describe(sig, context) for sig in embedded]


def main(args):
    load_fitz()
    path = args.get("input")
    if not path:
        raise InputError("missing input", "INVALID_SETTINGS")
    return {"signatures": list_signatures(path, args.get("password"))}


if __name__ == "__main__":
    run(main)
