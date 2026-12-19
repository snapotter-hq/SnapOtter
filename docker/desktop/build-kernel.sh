#!/usr/bin/env bash
# Builds the macOS runtime's kernel Image and initrd into <dir>/Image and
# <dir>/initrd.img. Needs a Docker host that runs arm64 containers natively
# (an arm64 runner or a Mac): there's no emulation on ubuntu_gpu.
#   build-kernel.sh <dir>
set -euo pipefail
out=${1:?usage: build-kernel.sh <dir>}
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=kernel/pins.sh
# shellcheck disable=SC1091
. "$here/kernel/pins.sh"
mkdir -p "$out"
out=$(cd "$out" && pwd)
# A .part file, so an interrupted or wrong download never sits under the
# final name for the next run to trust.
if [ ! -f "$out/$KERNEL_DEB" ]; then
  curl -fsSL -o "$out/$KERNEL_DEB.part" "$KERNEL_DEB_URL"
  echo "$KERNEL_DEB_SHA256  $out/$KERNEL_DEB.part" | shasum -a 256 -c - > /dev/null
  mv "$out/$KERNEL_DEB.part" "$out/$KERNEL_DEB"
fi
echo "$KERNEL_DEB_SHA256  $out/$KERNEL_DEB" | shasum -a 256 -c - > /dev/null
docker run --rm --platform linux/arm64 --name "so-desktop-kbuild-$$" -e "OWNER=$(id -u):$(id -g)" \
  -v "$out:/w" -v "$here/kernel/build-initrd.sh:/build-initrd.sh:ro" -v "$here/kernel/pins.sh:/pins.sh:ro" \
  "$DEBIAN_BOOKWORM" sh /build-initrd.sh
echo "$KERNEL_IMAGE_SHA256  $out/Image" | shasum -a 256 -c - > /dev/null
echo "kernel Image ok, initrd sha256 $(shasum -a 256 "$out/initrd.img" | cut -d ' ' -f 1)"
