#!/usr/bin/env bash
# Reads a platform's artifacts back the way the shell will (decompress, then
# inspect) and checks the export rules.
#   check-runtime.sh <platform> <dir named after its runtime version>
set -euo pipefail
platform=${1:?platform}
dir=$(cd "${2:?dir}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# shellcheck source=kernel/pins.sh
# shellcheck disable=SC1091
. "$here/kernel/pins.sh"
rv=$(basename "$dir")
name() { node "$repo/scripts/desktop/runtime-manifest.mjs" name --runtime-version "$rv" --platform "$platform" --role "$1"; }
case $platform in
  linux-amd64)
    zstd -dc --long=27 "$dir/$(name rootfs-tar)" | python3 -I "$here/check-runtime-tar.py" "$rv"
    ;;
  macos-arm64)
    tmp=$(mktemp -d "$dir/check.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    zstd -q -d --long=27 --sparse "$dir/$(name rootfs-ext4)" -o "$tmp/rootfs.img"
    zstd -q -d "$dir/$(name kernel)" -o "$tmp/Image"
    echo "$KERNEL_IMAGE_SHA256  $tmp/Image" | shasum -a 256 -c - > /dev/null
    [ "$(dd if="$tmp/Image" bs=1 skip=56 count=4 2> /dev/null)" = ARMd ] ||
      { echo "FAIL the kernel is not a raw arm64 Image" >&2; exit 1; }
    zstd -q -d "$dir/$(name initrd)" -o "$tmp/initrd.img"
    echo "$INITRD_SHA256  $tmp/initrd.img" | shasum -a 256 -c - > /dev/null
    echo "kernel and initrd ok"
    docker run --rm --pull never --network none -v "$tmp:/c:ro" -v "$here/check-runtime-ext4.sh:/check.sh:ro" \
      snapotter-runtime-helper:bookworm sh /check.sh "$rv"
    ;;
  *)
    echo "platform must be linux-amd64 or macos-arm64" >&2
    exit 2
    ;;
esac
