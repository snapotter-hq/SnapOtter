#!/usr/bin/env bash
# Exports one platform of a SnapOtter image as a desktop runtime artifact.
# The image is never started: the export comes from `docker create`, and the
# only changes are the ones in the desktop runtime plan.
#   build-runtime.sh <platform> <image> <runtime-version> <out-root>
# platform   linux-amd64 or macos-arm64
# image      normally docker.io/snapotter/snapotter@sha256:<that platform's manifest digest>
# Writes the artifacts and parts-<platform>.json to <out-root>/<runtime-version>/.
# linux-amd64 writes two: the tar (Linux, and Windows when it can't attach a
# disk) and the same tree as a VHDX for Windows (make-vhdx.sh).
# macos-arm64 also needs <out-root>/<runtime-version>/kernel/{Image,initrd.img}
# from build-kernel.sh. SNAPOTTER_NO_PULL=1 skips the pull (local test images).
set -euo pipefail
platform=${1:?platform}
image=${2:?image}
rv=${3:?runtime version}
root=${4:?out root}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# shellcheck source=kernel/pins.sh
# shellcheck disable=SC1091
. "$here/kernel/pins.sh"
HELPER=snapotter-runtime-helper:bookworm
case $platform in
  linux-amd64) arch=amd64 need_gb=24 ;;
  macos-arm64) arch=arm64 need_gb=16 ;;
  *) echo "platform must be linux-amd64 or macos-arm64" >&2; exit 2 ;;
esac
[[ $rv =~ ^[0-9]+\.[0-9]+\.[0-9]+-r[1-9][0-9]*$ ]] || { echo "bad runtime version $rv" >&2; exit 2; }
for tool in docker python3 zstd node; do
  command -v "$tool" > /dev/null || { echo "missing $tool" >&2; exit 1; }
done
mkdir -p "$root/$rv"
out=$(cd "$root/$rv" && pwd)
work=$out/work-$platform
free_gb=$(($(df --output=avail -k "$out" | tail -n 1) / 1024 / 1024))
[ "$free_gb" -ge "$need_gb" ] || { echo "need $need_gb GB free under $out, have $free_gb" >&2; exit 1; }
manifest_tool() { node "$repo/scripts/desktop/runtime-manifest.mjs" "$@"; }
name() { manifest_tool name --runtime-version "$rv" --platform "$platform" --role "$1"; }
# --log-driver none: the tar step streams the whole rootfs on stdout, and the
# default json-file driver would also log it, about 4x its size on disk.
helper() {
  docker run --rm -i --log-driver none --pull never --network none -v "$work:/w" -v "$here/overlay:/overlay:ro" \
    -v "$here/assemble-rootfs.sh:/assemble-rootfs.sh:ro" -v "$here/make-vhdx.sh:/make-vhdx.sh:ro" "$HELPER" "$@"
}
cid=
cleanup() {
  if [ -n "$cid" ]; then docker rm -f "$cid" > /dev/null 2>&1 || true; fi
  # The tree is root-owned, so only the helper can remove it.
  if [ -d "$work" ]; then docker run --rm --pull never -v "$out:/o" "$HELPER" rm -rf "/o/work-$platform" || true; fi
}
trap cleanup EXIT

# Whatever is in the overlay directory ships, so it must be exactly what git
# has: no edits, no strays, and no ignored files such as __pycache__.
stray=$(git -C "$repo" status --porcelain --ignored -- docker/desktop/overlay)
[ -z "$stray" ] || { printf 'docker/desktop/overlay is not clean:\n%s\n' "$stray" >&2; exit 1; }

# The same snapshot as the initrd build, so the helper's e2fsprogs, tar and
# qemu-img never drift between two builds of one revision. check-valid-until=no
# because a snapshot's Release files expire; apt still checks their signatures.
docker build -q -t "$HELPER" - > /dev/null << EOF
FROM $DEBIAN_BOOKWORM
RUN rm -f /etc/apt/sources.list.d/debian.sources && \\
  echo 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$SNAPSHOT/ bookworm main' > /etc/apt/sources.list && \\
  echo 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$SNAPSHOT/ bookworm-updates main' >> /etc/apt/sources.list && \\
  echo 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/$SNAPSHOT/ bookworm-security main' >> /etc/apt/sources.list && \\
  apt-get update -qq && \\
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends e2fsprogs qemu-utils > /dev/null && \\
  rm -rf /var/lib/apt/lists/*
EOF

[ "${SNAPOTTER_NO_PULL:-}" = 1 ] || docker pull -q --platform "linux/$arch" "$image" > /dev/null
got=$(docker image inspect "$image" --format '{{.Architecture}}')
[ "$got" = "$arch" ] || { echo "$image is $got, not $arch" >&2; exit 1; }
case $image in
  *@sha256:*) image_digest=${image##*@} ;;
  *) image_digest=$(docker image inspect "$image" --format '{{.Id}}') ;;
esac

cleanup
mkdir -p "$work"
docker image inspect "$image" --format '{{json .Config}}' | python3 -I "$here/image-env.py" > "$work/image-env"
cid=$(docker create --platform "linux/$arch" "$image")
docker export "$cid" | helper sh /assemble-rootfs.sh "$platform" "$rv"
docker rm "$cid" > /dev/null
cid=
pg_major=$(cat "$work/pg-major")
# Every timestamp the export writes is clamped to the image's own creation
# time, so two exports of one digest give the same bytes.
epoch=$(date -u -d "$(docker image inspect "$image" --format '{{.Created}}')" +%s)
installed=$(cat "$work/installed-bytes")
# A UUID and hash seed from the runtime version and a fixed clock make the
# superblock repeatable. mke2fs -d still copies each file's ctime and atime,
# which no build controls, so a disk image is not byte for byte reproducible.
uuid_of() { python3 -I -c 'import sys, uuid; print(uuid.uuid5(uuid.NAMESPACE_URL, sys.argv[1]))' "$1"; }

# --long=27 caps the zstd window at 128 MiB. The shell's decoder (extract.rs
# MAX_WINDOW_LOG) holds a buffer that size while it unpacks and refuses a bigger
# window, so change both together. --long=31 cost ~2 GiB of RAM on every first run.
if [ "$platform" = linux-amd64 ]; then
  file=$(name rootfs-tar)
  # exthdr.name drops the PID GNU tar puts in each PAX header name by default.
  helper tar --format=posix --numeric-owner --xattrs --xattrs-include='*' --sort=name \
    --mtime="@$epoch" --clamp-mtime \
    --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime \
    -C /w/rootfs -cf - . |
    zstd -q -19 --long=27 -T0 -f -o "$out/$file"
  unpacked=$(zstd -dc --long=27 "$out/$file" | wc -c | tr -d ' ')
  # After the tar, which must not see the disk's extra mount point, and last:
  # make-vhdx.sh deletes the tree once the disk holds it.
  vhdx_uuid=$(uuid_of "snapotter-runtime:$rv:rootfs-vhdx")
  helper sh /make-vhdx.sh "$vhdx_uuid" "$(uuid_of "snapotter-runtime:$rv:rootfs-vhdx:hash-seed")" "$epoch"
  disk=$(name rootfs-vhdx)
  disk_bytes=$(stat -c %s "$work/rootfs.vhdx")
  disk_sha=$(sha256sum "$work/rootfs.vhdx" | cut -d ' ' -f 1)
  zstd -q -19 --long=27 -T0 -f "$work/rootfs.vhdx" -o "$out/$disk"
  manifest_tool part --dir "$out" --platform "$platform" --runtime-version "$rv" \
    --image-digest "$image_digest" --pg-major "$pg_major" --entry "rootfs-tar=$unpacked,$installed" \
    --entry "rootfs-vhdx=$disk_bytes,$disk_bytes,$vhdx_uuid,$disk_sha"
else
  for f in Image initrd.img; do
    [ -f "$out/kernel/$f" ] || { echo "missing $out/kernel/$f: run build-kernel.sh first" >&2; exit 1; }
  done
  echo "$KERNEL_IMAGE_SHA256  $out/kernel/Image" | shasum -a 256 -c - > /dev/null
  echo "$INITRD_SHA256  $out/kernel/initrd.img" | shasum -a 256 -c - > /dev/null
  fs_uuid=$(uuid_of "snapotter-runtime:$rv:rootfs-ext4")
  hash_seed=$(uuid_of "snapotter-runtime:$rv:rootfs-ext4:hash-seed")
  # 15% slack plus 512 MiB keeps mke2fs -d from running out of inodes or blocks.
  # shellcheck disable=SC2016
  helper sh -c 'set -eu
    used=$(du -sm /w/rootfs | cut -f 1)
    size=$((used * 115 / 100 + 512))
    E2FSPROGS_FAKE_TIME=$3 mke2fs -q -t ext4 -L snapotter-root -O ^has_journal -m 0 \
      -U "$1" -E "hash_seed=$2" -d /w/rootfs /w/rootfs.img "${size}M"
    e2fsck -fn /w/rootfs.img > /dev/null' sh "$fs_uuid" "$hash_seed" "$epoch"
  rootfs=$(name rootfs-ext4)
  zstd -q -19 --long=27 -T0 -f "$work/rootfs.img" -o "$out/$rootfs"
  img_bytes=$(stat -c %s "$work/rootfs.img")
  zstd -q -19 -f "$out/kernel/Image" -o "$out/$(name kernel)"
  zstd -q -19 -f "$out/kernel/initrd.img" -o "$out/$(name initrd)"
  kernel_bytes=$(stat -c %s "$out/kernel/Image")
  initrd_bytes=$(stat -c %s "$out/kernel/initrd.img")
  manifest_tool part --dir "$out" --platform "$platform" --runtime-version "$rv" \
    --image-digest "$image_digest" --pg-major "$pg_major" \
    --entry "rootfs-ext4=$img_bytes,$img_bytes" \
    --entry "kernel=$kernel_bytes,$kernel_bytes" \
    --entry "initrd=$initrd_bytes,$initrd_bytes"
fi
echo "built $platform for $rv in $out"
