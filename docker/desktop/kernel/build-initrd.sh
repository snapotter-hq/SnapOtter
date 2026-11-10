#!/bin/sh
# Builds the kernel Image and initrd for the macOS runtime. Runs as root in
# an arm64 debian:bookworm container with the output directory at /w and the
# pins at /pins.sh. OWNER (uid:gid) gets the two files at the end.
set -eu
. /pins.sh
export DEBIAN_FRONTEND=noninteractive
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
