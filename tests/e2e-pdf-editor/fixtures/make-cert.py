"""Write a self-signed PKCS#12 certificate for the certificate-signing e2e.

argv: out path, password, common name. cryptography ships with pyHanko, which
the editor's signing already needs, so the .venv always has it.
"""
import datetime
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID


def main(out, password, common_name):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])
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
        b"e2e", key, cert, None, serialization.BestAvailableEncryption(password.encode())
    )
    with open(out, "wb") as handle:
        handle.write(data)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3])
