# shellcheck shell=bash disable=SC2034
# Pinned inputs for the macOS runtime's kernel and the export helper (spike
# A2). Sourced by build-kernel.sh, build-runtime.sh and check-runtime.sh. The
# deb.debian.org pool URL disappears once Debian ships the next kernel;
# snapshot.debian.org keeps every file it has seen. A kernel security fix means
# new pins here and a new runtime revision.
KVER=6.1.0-54-cloud-arm64
KERNEL_DEB=linux-image-6.1.0-54-cloud-arm64_6.1.190-1_arm64.deb
# One snapshot.debian.org timestamp for the kernel package and for every
# package the initrd build installs, so the initrd rebuilds byte for byte.
SNAPSHOT=20261017T153814Z
KERNEL_DEB_URL=https://snapshot.debian.org/archive/debian-security/$SNAPSHOT/pool/updates/main/l/linux-signed-arm64/$KERNEL_DEB
KERNEL_DEB_SHA256=378a048fa9b5bfd830e628393decb2d348dd6a89a5bbe0b3aa598c94ff2f355d
# Debian's cloud-arm64 vmlinuz is already a raw arm64 Image ("ARMd" at 0x38),
# which is what vfkit needs, so it is copied, never decompressed.
KERNEL_IMAGE_SHA256=6683b5fae5944edbf72168c20ec9fa0ad0d7a025adf34cf676cbcf41e2b84fb3
# mkinitramfs stamps every file with this time instead of the build's, which
# is what makes INITRD_SHA256 stable. It is SNAPSHOT as seconds.
SOURCE_DATE_EPOCH=1792251494
INITRD_SHA256=9b7ad0fe52fd2cbf2ad4c7fe13cae2a4a8892722c72c852803a04b270fbd1140
DEBIAN_BOOKWORM=debian:bookworm@sha256:d74df7598108a173a621eda4d58a2adbf850b2d9a9d81bc2cca1a6c21174a880
