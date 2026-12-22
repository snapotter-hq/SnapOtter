#!/usr/bin/env python3
"""Uploads one verified desktop runtime version to the R2 bucket behind dl.snapotter.com.

Owner-gated: only desktop-runtime.yml's publish job runs it, after the
publish-images approval and the release-key signature. It uploads the artifacts
the manifest lists, downloads each one back from the public URL and checks its
hash, then uploads the manifest signature and the manifest, nothing else, so a
reader who can fetch the manifest can fetch everything it names. A version is
taken once its manifest is up: the same manifest again is a finished upload,
another one is refused (bump the revision instead). Without a manifest nobody
can have used the version, so a run that stopped halfway can be repeated.
Objects land under the path of runtime-hosting.json's baseUrl, as
<prefix>/<runtime version>/<file>, and are immutable.

R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET come from
the environment; the keys reach the aws CLI as AWS_* variables, never argv.
AWS names the CLI to run (tests pass a stub). rehearse-publish.mjs sets
R2_ENDPOINT and SNAPOTTER_RUNTIME_BASE to run this against a local bucket.

Usage: upload-runtime.py <dir named after its runtime version>
       upload-runtime.py --check-only <dir>   validate the upload set, no network
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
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


def hosting_base():
    """Where the shells download from, taken from the one hosting file."""
    hosting = json.loads((Path(__file__).resolve().parent / "runtime-hosting.json").read_text())
    return hosting["baseUrl"].rstrip("/")


def key_prefix():
    """The bucket path of that URL."""
    url = urlsplit(hosting_base())
    prefix = url.path.strip("/")
    if url.scheme != "https" or not prefix or ".." in prefix.split("/"):
        sys.exit("runtime-hosting.json baseUrl needs an https URL with a path prefix")
    return prefix


def served_sha256(url):
    """The hash of what the public URL serves, streamed: these files are gigabytes."""
    request = urllib.request.Request(
        url, headers={"User-Agent": "snapotter-release", "Cache-Control": "no-cache"}
    )
    for attempt in range(1, 6):
        try:
            digest = hashlib.sha256()
            with urllib.request.urlopen(request, timeout=120) as response:
                for chunk in iter(lambda: response.read(1 << 20), b""):
                    digest.update(chunk)
            return digest.hexdigest()
        except OSError as error:
            if attempt == 5:
                sys.exit(f"{url}: {error}")
            time.sleep(3 * attempt)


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
    endpoint = ["--endpoint-url", os.environ.get("R2_ENDPOINT")
                or f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com"]
    bucket = os.environ["R2_BUCKET"]
    public = os.environ.get("SNAPOTTER_RUNTIME_BASE") or hosting_base()
    vdir = f"{prefix}/{rv}"

    keys = subprocess.run(
        [aws, "s3api", "list-objects-v2", *endpoint, "--bucket", bucket, "--prefix", f"{vdir}/",
         "--query", "Contents[].[Key]", "--output", "text"],
        env=env, capture_output=True, text=True, check=True,
    ).stdout.split()
    if f"{vdir}/{MANIFEST}" in keys:
        with tempfile.TemporaryDirectory() as tmp:
            stored = Path(tmp) / MANIFEST
            subprocess.run(
                [aws, "s3", "cp", *endpoint, "--only-show-errors",
                 f"s3://{bucket}/{vdir}/{MANIFEST}", str(stored)],
                env=env, check=True,
            )
            if stored.read_bytes() != (directory / MANIFEST).read_bytes():
                sys.exit(f"{rv} already exists under {vdir}/; bump the revision instead")
        print(f"{rv} is already uploaded with this manifest")
        return

    def put(name):
        content_type = CONTENT_TYPES.get(Path(name).suffix, "application/octet-stream")
        subprocess.run(
            [aws, "s3", "cp", *endpoint, "--only-show-errors", "--content-type", content_type,
             "--cache-control", IMMUTABLE, str(directory / name), f"s3://{bucket}/{vdir}/{name}"],
            env=env, check=True,
        )
        print(f"uploaded {vdir}/{name}")

    def check_served(name):
        url = f"{public}/{rv}/{name}"
        if served_sha256(url) != sha256(directory / name):
            sys.exit(f"{url} serves other bytes than this build")
        print(f"ok {url}")

    # The manifest goes last: it is what a shell fetches first.
    artifacts = files[len(SIGNED):]
    for name in artifacts:
        put(name)
    for name in artifacts:
        check_served(name)
    for name in (MANIFEST + ".sig", MANIFEST):
        put(name)
        check_served(name)
    print(f"uploaded {rv} to {bucket}")


if __name__ == "__main__":
    main()
