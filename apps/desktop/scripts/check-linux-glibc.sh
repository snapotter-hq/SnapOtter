#!/usr/bin/env bash
# Fails when a Linux bundle carries an ELF file that needs a GLIBC newer than
# 2.35 (Ubuntu 22.04), the oldest distribution the .deb and AppImage support.
# Takes .deb or .AppImage files, or an already extracted directory.
#   check-linux-glibc.sh <bundle>...
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: check-linux-glibc.sh <bundle>..." >&2; exit 2; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
status=0
for bundle in "$@"; do
  bundle=$(realpath "$bundle")
  root=""
  case "$bundle" in
    *.deb)
      root="$work/deb"
      dpkg-deb -x "$bundle" "$root"
      ;;
    *.AppImage)
      root="$work/appimage"
      mkdir -p "$root"
      (cd "$root" && "$bundle" --appimage-extract >/dev/null)
      root="$root/squashfs-root"
      if [ ! -d "$root" ]; then
        echo "check-linux-glibc: $bundle: AppImage extraction produced no squashfs-root" >&2
        status=1
        continue
      fi
      ;;
    *)
      root="$bundle"
      ;;
  esac
  if ! python3 -I - "$root" "$bundle" <<'PY'
import os, re, subprocess, sys
root, label = sys.argv[1], os.path.basename(sys.argv[2])
if not os.path.isdir(root) or not os.access(root, os.R_OK | os.X_OK):
    print(f"check-linux-glibc: {label}: {root} is not a readable directory", file=sys.stderr)
    sys.exit(1)
bad = []
for base, _dirs, files in os.walk(root):
    for name in files:
        path = os.path.join(base, name)
        if os.path.islink(path):
            continue
        try:
            with open(path, "rb") as f:
                if f.read(4) != b"\x7fELF":
                    continue
        except OSError:
            continue
        try:
            proc = subprocess.run(["objdump", "-T", path], capture_output=True, text=True)
        except OSError as exc:
            print(f"check-linux-glibc: {label}: could not run objdump: {exc}", file=sys.stderr)
            sys.exit(1)
        if proc.returncode != 0:
            detail = proc.stderr.strip() or f"exit {proc.returncode}"
            print(
                f"check-linux-glibc: {label}: objdump failed on {os.path.relpath(path, root)}: {detail}",
                file=sys.stderr,
            )
            sys.exit(1)
        out = proc.stdout
        for ver in re.findall(r"GLIBC_(\d+)\.(\d+)(?:\.\d+)?", out):
            major, minor = int(ver[0]), int(ver[1])
            if major > 2 or (major == 2 and minor > 35):
                bad.append((os.path.relpath(path, root), f"GLIBC_{ver[0]}.{ver[1]}"))
if bad:
    for path, ver in sorted(set(bad))[:20]:
        print(f"check-linux-glibc: {label}: {path} needs {ver} (max 2.35)", file=sys.stderr)
    sys.exit(1)
PY
  then
    status=1
  fi
done
[ "$status" = 0 ] && echo "check-linux-glibc: all bundles need at most GLIBC 2.35"
exit "$status"
