"""Decrypt a password-protected Office package with msoffcrypto.

Args: {"path": in, "out": out, "password": "..."}.
Prints {"ok": true, "decrypted": bool} or {"ok": false, "code": "...", "error": "..."}.

A package that isn't encrypted is copied through so the caller can strip
protection from the same input in one request.
"""
import json
import shutil
import sys


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out = args.get("path"), args.get("out")
    password = args.get("password") or ""
    if not path or not out:
        print(json.dumps({"error": "missing path/out"}))
        sys.exit(1)
    try:
        import msoffcrypto
    except ImportError:
        print(json.dumps({"error": "msoffcrypto-tool not installed"}))
        sys.exit(1)

    try:
        with open(path, "rb") as source:
            office = msoffcrypto.OfficeFile(source)
            if not office.is_encrypted():
                shutil.copyfile(path, out)
                print(json.dumps({"ok": True, "decrypted": False}))
                return
            # msoffcrypto 6.1.0's verify_password rejects a valid key for Agile
            # packages written by other encoders ("Key verification failed"), so
            # let decrypt() do the check: a wrong password raises InvalidKeyError
            # before anything is written, and a right one decrypts the package.
            office.load_key(password=password)
            with open(out, "wb") as target:
                office.decrypt(target)
        print(json.dumps({"ok": True, "decrypted": True}))
    except Exception as exc:  # noqa: BLE001
        # msoffcrypto's InvalidKeyError/DecryptionError mean the password is
        # wrong; anything else means this package's encryption isn't supported.
        name = type(exc).__name__
        if name in ("InvalidKeyError", "DecryptionError") or "password" in str(exc).lower():
            print(json.dumps({"ok": False, "code": "INVALID_PASSWORD", "error": str(exc) or name}))
        else:
            print(
                json.dumps(
                    {"ok": False, "code": "ENCRYPTION_UNSUPPORTED", "error": str(exc) or name}
                )
            )


if __name__ == "__main__":
    main()
