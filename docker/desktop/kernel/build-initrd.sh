#!/bin/sh
# Builds the kernel Image and initrd for the macOS runtime. Runs as root in
# an arm64 debian:bookworm container with the output directory at /w and the
# pins at /pins.sh. OWNER (uid:gid) gets the two files at the end.
set -eu
# shellcheck disable=SC1091
. /pins.sh
export DEBIAN_FRONTEND=noninteractive SOURCE_DATE_EPOCH
# Every package from the pinned snapshot. check-valid-until=no because a
# snapshot's Release files expire; apt still checks their signatures, which is
# why plain http (the image has no CA bundle) is safe here.
rm -f /etc/apt/sources.list.d/debian.sources
cat > /etc/apt/sources.list << EOF
deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$SNAPSHOT/ bookworm main
deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$SNAPSHOT/ bookworm-updates main
deb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/$SNAPSHOT/ bookworm-security main
EOF
apt-get update -qq
# INITRD=No stops the kernel postinst building its default MODULES=most initrd.
INITRD=No apt-get install -y -qq --no-install-recommends "/w/$KERNEL_DEB" initramfs-tools zstd > /dev/null
# Only these modules (and their dependencies) go in, force-loaded in order.
# The runtime has no /lib/modules, so nothing can be loaded after the initrd.
sed -i 's/^MODULES=.*/MODULES=list/' /etc/initramfs-tools/initramfs.conf
cat > /etc/initramfs-tools/modules << 'EOF'
virtio_pci
virtio_blk
virtio_net
virtio_console
virtio_rng
vsock
vmw_vsock_virtio_transport_common
vmw_vsock_virtio_transport
EOF
mkinitramfs -o /w/initrd.img "$KVER"
cp "/boot/vmlinuz-$KVER" /w/Image
echo "--- modules in the initrd:"
lsinitramfs /w/initrd.img | grep '\.ko$' | sed 's|.*/||' | sort
chown "$OWNER" /w/Image /w/initrd.img
got=$(sha256sum /w/initrd.img | cut -d ' ' -f 1)
if [ "$got" != "$INITRD_SHA256" ]; then
  echo "initrd sha256 $got, pinned $INITRD_SHA256: the build is not reproducible or the pins changed" >&2
  exit 1
fi
