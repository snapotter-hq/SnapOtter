#!/usr/bin/env python3
"""Uploads one verified desktop runtime version to the R2 bucket behind dl.snapotter.com.

Owner-gated: only desktop-runtime.yml's publish job runs it, after the
publish-images approval and the release-key signature. It uploads the artifacts
the manifest lists, then the manifest signature, then the manifest, nothing
else, so a reader who can fetch the manifest can fetch everything it names. It
refuses to touch a version that already exists (bump the revision instead).
Objects land under the path of runtime-hosting.json's baseUrl, as
<prefix>/<runtime version>/<file>, and are immutable.

R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET come from
the environment; the keys reach the aws CLI as AWS_* variables, never argv.
AWS names the CLI to run (tests pass a stub).

Usage: upload-runtime.py <dir named after its runtime version>
       upload-runtime.py --check-only <dir>   validate the upload set, no network
"""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

MANIFEST = "runtime-manifest.json"
SIGNED = [MANIFEST, MANIFEST + ".sig"]
IMMUTABLE = "public, max-age=31536000, immutable"
CONTENT_TYPES = {".json": "application/json", ".zst": "application/zstd"}


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def upload_set(directory):
    rv = directory.name
    for name in SIGNED:
        if not (directory / name).is_file():
            sys.exit(f"missing {name}")
    manifest = json.loads((directory / "runtime-manifest.json").read_bytes())
    if manifest.get("runtime_version") != rv:
        sys.exit(f"the manifest is for {manifest.get('runtime_version')}, not {rv}")
    files = list(SIGNED)
    for artifact in manifest["artifacts"]:
        name = artifact["file"]
        if "/" in name or "\\" in name or name.startswith("."):
            sys.exit(f"bad artifact name {name!r}")
        path = directory / name
        if not path.is_file():
            sys.exit(f"missing {name}")
        if path.stat().st_size != artifact["size"] or sha256(path) != artifact["sha256"]:
            sys.exit(f"{name} does not match the manifest")
        files.append(name)
    return rv, files


def key_prefix():
    """The bucket path the shells download from, taken from the one hosting file."""
    hosting = json.loads((Path(__file__).resolve().parent / "runtime-hosting.json").read_text())
    url = urlsplit(hosting["baseUrl"])
    prefix = url.path.strip("/")
    if url.scheme != "https" or not prefix or ".." in prefix.split("/"):
        sys.exit("runtime-hosting.json baseUrl needs an https URL with a path prefix")
    return prefix


def main():
    args = sys.argv[1:]
    check_only = args[:1] == ["--check-only"]
    if check_only:
        args = args[1:]
    if len(args) != 1:
        sys.exit(__doc__)
    directory = Path(args[0]).resolve()
    rv, files = upload_set(directory)
    print(f"upload set ok: {rv}, {len(files)} files")
    for name in files:
        print(f"  {name}")
    if check_only:
        return
    missing = [
        v
        for v in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET")
        if not os.environ.get(v)
    ]
    if missing:
        sys.exit(f"{missing[0]} is not set")
    prefix = key_prefix()
    env = {
        **os.environ,
        "AWS_ACCESS_KEY_ID": os.environ["R2_ACCESS_KEY_ID"],
        "AWS_SECRET_ACCESS_KEY": os.environ["R2_SECRET_ACCESS_KEY"],
        "AWS_DEFAULT_REGION": "auto",
        # R2 rejects the CRC checksums newer aws CLIs send by default.
        "AWS_REQUEST_CHECKSUM_CALCULATION": "when_required",
        "AWS_RESPONSE_CHECKSUM_VALIDATION": "when_required",
    }
    aws = os.environ.get("AWS", "aws")
    endpoint = ["--endpoint-url", f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com"]
    bucket = os.environ["R2_BUCKET"]
    vdir = f"{prefix}/{rv}"

    listing = subprocess.run(
        [aws, "s3api", "list-objects-v2", *endpoint, "--bucket", bucket, "--prefix", f"{vdir}/",
         "--max-keys", "1", "--query", "KeyCount", "--output", "text"],
        env=env, capture_output=True, text=True, check=True,
    ).stdout.strip()
    if listing not in ("0", "None"):
        sys.exit(f"{rv} already exists under {vdir}/; bump the revision instead")

    # Artifacts first, then the signature, the manifest last: it is what a
    # shell fetches first.
    for name in [*files[len(SIGNED):], MANIFEST + ".sig", MANIFEST]:
        content_type = CONTENT_TYPES.get(Path(name).suffix, "application/octet-stream")
        subprocess.run(
            [aws, "s3", "cp", *endpoint, "--only-show-errors", "--content-type", content_type,
             "--cache-control", IMMUTABLE, str(directory / name), f"s3://{bucket}/{vdir}/{name}"],
            env=env, check=True,
        )
        print(f"uploaded {vdir}/{name}")
    print(f"uploaded {rv} to {bucket}")

if __name__ == "__main__":
    main()
