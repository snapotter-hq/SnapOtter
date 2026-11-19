#!/usr/bin/env bash
# Builds the launcher image and exports it as dist/launcher-rootfs.tar, the
# file the NSIS installer bundles and the shell passes to wsl --import.
# Run on a Linux host with Docker (ubuntu_gpu), never on the shared Mac VM.
set -euo pipefail
cd "$(dirname "$0")"
TAG=so-p5-launcher:test
docker build --pull=false -t "$TAG" .
mkdir -p dist
CID=$(docker create "$TAG" /bin/true)
trap 'docker rm -f "$CID" >/dev/null' EXIT
docker export "$CID" >dist/launcher-rootfs.tar.tmp
# docker export leaves Docker's placeholders; WSL writes hosts, hostname and
# resolv.conf itself (wsl.conf [network]), so drop them from the tar.
python3 -I - dist/launcher-rootfs.tar.tmp dist/launcher-rootfs.tar <<'PY'
import sys, tarfile
src, dst = sys.argv[1], sys.argv[2]
drop = {".dockerenv", "etc/hosts", "etc/hostname", "etc/resolv.conf", "etc/mtab"}
with tarfile.open(src) as tin, tarfile.open(dst, "w", format=tarfile.PAX_FORMAT) as tout:
    for m in tin:
        if m.name.lstrip("./") in drop:
            continue
        tout.addfile(m, tin.extractfile(m) if m.isfile() else None)
PY
rm -f dist/launcher-rootfs.tar.tmp
sha256sum dist/launcher-rootfs.tar
du -h dist/launcher-rootfs.tar
