#!/usr/bin/env bash
# Copies the build host's bwrap into the bundle: the .deb installs it at
# /usr/lib/snapotter/bwrap and the AppImage ships it for its pkexec helper
# (spec §4.4). bubblewrap 0.8.0 or later, for --disable-userns.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
src=${BWRAP_SOURCE:-/usr/bin/bwrap}
if [ ! -x "$src" ]; then
  echo "stage-bwrap: $src is missing; install the bubblewrap package" >&2
  exit 1
fi
version=$("$src" --version | awk '{print $2}')
case "$version" in
  0.[0-7].*)
    echo "stage-bwrap: bubblewrap $version is older than 0.8.0" >&2
    exit 1
    ;;
esac
install -m 0755 "$src" "$here/src-tauri/linux/bwrap"
echo "staged bubblewrap $version"
ldd "$here/src-tauri/linux/bwrap" | awk '{print "  links " $1}'
