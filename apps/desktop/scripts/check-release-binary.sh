#!/usr/bin/env bash
# Fails if a desktop bundle carries the fleet-test feature (plan §1.5).
# Takes a binary, a .deb or an AppImage. Plan 6's release workflow runs it on
# every bundle before signing.
set -euo pipefail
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
# /usr/bin/grep: some shells alias grep to tools that skip binary files.
if LC_ALL=C /usr/bin/grep -aq snapotter-fleet-test-build "$bin"; then
  echo "check-release-binary: $f contains the fleet-test feature" >&2
  exit 1
fi
echo "check-release-binary: $f has no test hooks"
