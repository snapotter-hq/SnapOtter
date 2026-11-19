#!/usr/bin/env bash
# Builds tests/fake-runtime/dist/fake-runtime.tar (0.0.9-r1) on a Docker host.
set -euo pipefail
cd "$(dirname "$0")"
docker build --pull=false -t so-p5-fake-runtime:test .
mkdir -p dist
CID=$(docker create so-p5-fake-runtime:test /bin/true)
trap 'docker rm -f "$CID" >/dev/null' EXIT
docker export "$CID" | python3 -I -c '
import sys, tarfile
drop = {".dockerenv", "etc/hosts", "etc/hostname", "etc/mtab"}
tin = tarfile.open(fileobj=sys.stdin.buffer, mode="r|")
tout = tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.PAX_FORMAT)
for m in tin:
    if m.name.lstrip("./") in drop:
        continue
    tout.addfile(m, tin.extractfile(m) if m.isfile() else None)
tout.close()
' >dist/fake-runtime.tar
du -h dist/fake-runtime.tar
