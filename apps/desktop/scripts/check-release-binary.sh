#!/usr/bin/env bash
# Fails if a desktop bundle carries the fleet-test feature, a PE debug
# directory, the builder's profile path, or the development server URL.
# Takes a binary, a .deb or an AppImage. Plan 6's release workflow runs it on
# every bundle before signing. With SNAPOTTER_DESKTOP_SYMBOLS=1 an exe may name
# snapotter-desktop.pdb, without a path, since crash reports need the link.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
f=$(realpath "${1:?usage: check-release-binary.sh <binary|.deb|.AppImage>}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
case "$f" in
  *.deb)
    dpkg-deb -x "$f" "$work/x"
    bin="$work/x/usr/bin/snapotter"
    ;;
  *.AppImage)
    (cd "$work" && "$f" --appimage-extract >/dev/null)
    bin="$work/squashfs-root/usr/bin/snapotter"
    ;;
  *) bin="$f" ;;
esac
if [ ! -f "$bin" ]; then
  echo "check-release-binary: no binary at $bin" >&2
  exit 1
fi
node "$here/check-release-binary.mjs" "$bin" "$f"
echo "check-release-binary: $f has no test hooks or build metadata"
