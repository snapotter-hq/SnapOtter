#!/bin/sh
# Runs as root in the export helper (build-runtime.sh), after the tar: turns
# the assembled tree into the Windows disk (rootfs-vhdx), an ext4 filesystem
# in a dynamic VHDX that the shell attaches with `wsl --mount --vhd --bare`
# and the launcher mounts read-only. That skips unpacking 7 GB into the
# distro, which ran at 12-25 MB/s on a laptop.
#   make-vhdx.sh <fs uuid> <hash seed> <epoch> [<work>, default /w]
# Consumes <work>/rootfs: the tree is deleted once the filesystem holds it.
# The UUID is the runtime version's own: every distro's disk is labelled the
# same way, so the launcher finds this one by UUID (blkid -U).
set -eu
uuid=$1
seed=$2
epoch=$3
W=${4:-/w}
R=$W/rootfs
# The superblock and the check stamps take the image's creation time.
export E2FSPROGS_FAKE_TIME="$epoch"
# The mount point enter.sh binds WSL's GPU libraries onto. A read-only disk
# can't grow it later (extract.sh makes it for the tar, after the export).
install -d -m 755 "$R/usr/lib/wsl"
# Inodes for every entry plus a quarter: mke2fs's default ratio would
# reserve several times that, and the inode tables would grow the file.
entries=$(find "$R" | wc -l)
used=$(du -sm "$R" | cut -f 1)
size=$((used * 115 / 100 + 512))
mke2fs -q -t ext4 -L snapotter-root -O ^has_journal -m 0 -N $((entries + entries / 4 + 4096)) \
  -U "$uuid" -E "hash_seed=$seed" -d "$R" "$W/rootfs.img" "${size}M"
# resize2fs -M wants a fresh check first, and leaves the smallest
# filesystem the data fits in.
e2fsck -fy "$W/rootfs.img" > /dev/null
resize2fs -M "$W/rootfs.img" > /dev/null 2>&1
e2fsck -fn "$W/rootfs.img" > /dev/null
# Nothing reads the tree again, and the conversion needs its 7 GB.
rm -rf "$R"
# 1 MiB blocks, dynamic: blocks the filesystem never wrote take no space.
qemu-img convert -f raw -O vhdx -o subformat=dynamic,block_size=1M "$W/rootfs.img" "$W/rootfs.vhdx"
rm -f "$W/rootfs.img"
