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
    # The Windows disk: its decompressed sha256, then the same export rules
    # read back through debugfs.
    read -r uuid sha < <(python3 -I -c '
import json, sys
disk = [a for a in json.load(open(sys.argv[1]))["artifacts"] if a["role"] == "rootfs-vhdx"]
print(disk[0]["fs_uuid"], disk[0]["unpacked_sha256"]) if disk else sys.exit("parts-linux-amd64.json has no rootfs-vhdx")
' "$dir/parts-linux-amd64.json")
    tmp=$(mktemp -d "$dir/check.XXXXXX")
    trap 'docker run --rm --pull never -v "$tmp:/c" snapotter-runtime-helper:bookworm rm -rf /c/rootfs.img > /dev/null 2>&1; rm -rf "$tmp"' EXIT
    zstd -q -d --long=27 "$dir/$(name rootfs-vhdx)" -o "$tmp/rootfs.vhdx"
    echo "$sha  $tmp/rootfs.vhdx" | shasum -a 256 -c - > /dev/null
    echo "vhdx sha256 ok"
    docker run --rm --pull never --network none -v "$tmp:/c" -v "$here/check-runtime-vhdx.sh:/check.sh:ro" \
      snapotter-runtime-helper:bookworm sh -c 'qemu-img convert -f vhdx -O raw /c/rootfs.vhdx /c/rootfs.img &&
        rm /c/rootfs.vhdx && sh /check.sh "$1" "$2"' sh "$rv" "$uuid"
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
