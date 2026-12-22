#!/usr/bin/env python3
"""Makes a test runtime out of a real Linux one, for the engine update test.

  make-runtime.py <rootfs.tar.zst or - for stdin> <out root> <version> [--drop a,b] [--bad]

Writes <out root>/<version>/ with the artifact and an unsigned manifest; sign
it with docker/desktop/sign-manifest.sh. --drop leaves out path prefixes, so
the test needs less disk. --bad makes a runtime that damages the database and
then never comes up, which is what a rollback has to undo.
"""
import argparse
import collections
import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile

API_RUN = "etc/s6-overlay/s6-rc.d/snapotter/run"
BAD_RUN = b"""#!/command/with-contenv sh
echo "engine update test: damaging the database" >&2
for psql in /usr/lib/postgresql/*/bin/psql; do
  s6-setuidgid snapotter "$psql" "$DATABASE_URL" -c 'DROP OWNED BY CURRENT_USER CASCADE' >&2
done
exit 1
"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument("source")
    p.add_argument("root")
    p.add_argument("version")
    p.add_argument("--drop", default="")
    p.add_argument("--bad", action="store_true")
    a = p.parse_args()
    drop = tuple(d for d in a.drop.split(",") if d)
    replace = {"etc/snapotter/runtime-version": f"{a.version}\n".encode()}
    if a.bad:
        replace[API_RUN] = BAD_RUN
    out = os.path.join(a.root, a.version)
    os.makedirs(out, exist_ok=True)
    name = f"snapotter-runtime-{a.version}-linux-amd64.tar.zst"
    target = os.path.join(out, name)

    stdin = sys.stdin.buffer if a.source == "-" else open(a.source, "rb")
    unzip = subprocess.Popen(["zstd", "-dcq", "--long=27"], stdin=stdin, stdout=subprocess.PIPE)
    source = tarfile.open(fileobj=unzip.stdout, mode="r|")
    zipped = subprocess.Popen(["zstd", "-q", "-3", "-T0", "-f", "-o", target], stdin=subprocess.PIPE)
    copy = tarfile.open(fileobj=zipped.stdin, mode="w|", format=tarfile.PAX_FORMAT)
    replaced = set()
    installed = 0
    sizes = collections.Counter()

    def dropped(path):
        return path.removeprefix("./").startswith(drop) if drop else False

    for m in source:
        path = m.name.removeprefix("./")
        # A link to a file that is left out would point nowhere.
        if dropped(path) or (m.islnk() and dropped(m.linkname)):
            continue
        body = source.extractfile(m) if m.isreg() else None
        if path in replace:
            body = io.BytesIO(replace[path])
            m.size = len(replace[path])
            replaced.add(path)
        installed += (m.size + 4095) // 4096 * 4096 + 512
        sizes["/".join(path.split("/")[:3])] += m.size
        copy.addfile(m, body)
    copy.close()
    zipped.stdin.close()
    if zipped.wait() or unzip.wait():
        sys.exit("zstd failed")
    if replaced != set(replace):
        sys.exit(f"not in the runtime: {set(replace) - replaced}")
    unpacked = int(subprocess.check_output(f"zstd -dcq '{target}' | wc -c", shell=True))
    with open(target, "rb") as f:
        sha = hashlib.file_digest(f, "sha256").hexdigest()
    manifest = {
        "schema": 1,
        "runtime_version": a.version,
        "image_version": "0.0.0",
        "image": "engine-update-test",
        "image_index_digest": "sha256:" + "0" * 64,
        "pg_major": 17,
        "min_shell_version": "2.4.0",
        "built_at": "2026-01-01T00:00:00Z",
        "source_revision": "0" * 40,
        "artifacts": [
            {
                "platform": "linux-amd64",
                "role": "rootfs-tar",
                "file": name,
                "size": os.path.getsize(target),
                "sha256": sha,
                "unpacked_size": unpacked,
                "installed_bytes": installed,
                "image_digest": "sha256:" + "0" * 64,
            }
        ],
    }
    with open(os.path.join(out, "runtime-manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    print(a.version, os.path.getsize(target) >> 20, "MiB,", installed >> 20, "MiB installed")
    print("largest:", ", ".join(f"{k} {v >> 20}" for k, v in sizes.most_common(14)))


main()
