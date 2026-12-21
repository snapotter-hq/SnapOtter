#!/usr/bin/env bash
# Builds bubblewrap 0.9.0 from source against this host's glibc.
# Ubuntu 22.04's bubblewrap is 0.6.1 (no --disable-userns), and Ubuntu 24.04's
# package is linked against glibc 2.38. Linux bundles target Ubuntu 22.04
# (glibc 2.35), Debian 12 (2.36) and 24.04 (2.39), so the release build runs on
# Ubuntu 22.04 and compiles bwrap here. BWRAP_TARBALL may name a local copy of
# bubblewrap-0.9.0.tar.xz.
#   build-bwrap-compatible.sh <output-file>
set -euo pipefail
version=0.9.0
sha256=c6347eaced49ac0141996f46bba3b089e5e6ea4408bc1c43bab9f2d05dd094e1
out=${1:?usage: build-bwrap-compatible.sh <output-file>}
for tool in meson ninja pkg-config objdump sha256sum; do
  command -v "$tool" >/dev/null || {
    echo "build-bwrap-compatible: missing $tool (install meson ninja-build binutils)" >&2
    exit 1
  }
done
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tarball=${BWRAP_TARBALL:-}
if [ -z "$tarball" ]; then
  tarball="$work/bubblewrap-$version.tar.xz"
  curl -fsSL -o "$tarball" \
    "https://github.com/containers/bubblewrap/releases/download/v$version/bubblewrap-$version.tar.xz"
fi
echo "$sha256  $tarball" | sha256sum -c - >/dev/null
tar -xf "$tarball" -C "$work"
meson setup "$work/build" "$work/bubblewrap-$version" --prefix=/usr \
  -Dman=disabled -Dtests=false -Dbash_completion=disabled -Dzsh_completion=disabled >/dev/null
ninja -C "$work/build" bwrap >/dev/null
mkdir -p "$(dirname "$out")"
install -m 0755 "$work/build/bwrap" "$out"
"$out" --version
# Refuse a bwrap that would only run on the build host.
if objdump -T "$out" | grep -o 'GLIBC_[0-9.]*' | awk -F_ '{print $2}' |
  awk -F. '($1 > 2) || ($1 == 2 && $2 > 35) { found = 1 } END { exit !found }'; then
  echo "build-bwrap-compatible: $out needs a GLIBC newer than 2.35" >&2
  exit 1
fi
