#!/usr/bin/env bash
# Launcher refresh tests (#6707): a refresh killed at any step must leave a
# launcher the next start can repair, and must never touch /data or /runtimes.
# Run on a Linux Docker host after build.sh:
#   bash tests/refresh.sh
#
# The steps in shell_start are the ones distro.rs's ready_launcher sends
# through wsl.exe; keep the two the same. The distro is the exported tar
# unpacked on a volume and entered with chroot, because overlayfs, unlike the
# distro's ext4, can't exchange two directories from an image layer.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
TAR=$HERE/../dist/launcher-rootfs.tar
C=so-p5-launcher-refresh-$$
[ -f "$TAR" ] || { echo "run build.sh first"; exit 1; }
trap 'docker rm -f -v "$C" >/dev/null 2>&1' EXIT
docker run -d --privileged --name "$C" -v /w -v "$(dirname "$TAR"):/dist:ro" \
  -v "$HERE:/tests:ro" so-p5-launcher:test sleep 2147483647 >/dev/null
docker exec "$C" sh /tests/refresh-in-container.sh
