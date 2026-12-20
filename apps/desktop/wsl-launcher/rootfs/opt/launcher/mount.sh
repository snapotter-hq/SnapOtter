#!/bin/sh
# mount.sh RUNTIME_VERSION FS_UUID: install a runtime from a disk the shell
# has attached (wsl --mount --vhd --bare): mount it read-only at
# /runtimes/<ver>, check it holds that runtime, and write the marker that
# says it's installed. boot.sh mounts it again on every later start.
set -eu
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
VER=${1:-}
UUID=${2:-}
valid_version "$VER" || die 64 "bad runtime version"
valid_uuid "$UUID" || die 64 "bad filesystem UUID"
mkdir -p "$STATE"
# remove.sh takes the same lock, so it never unmounts a disk mid-install.
exec 8>"$STATE/extract.lock"
flock -n 8 || die 75 "another install is running"
[ ! -e "$RUNTIMES/$VER.complete" ] || die 73 "runtime $VER is already installed"
rc=0
mount_disk "$VER" "$UUID" || rc=$?
case $rc in
  0) ;;
  "$DISK_NOT_ATTACHED") die "$DISK_NOT_ATTACHED" "no attached disk has filesystem $UUID" ;;
  65) die 65 "the disk is not runtime $VER" ;;
  *) die 1 "cannot mount the disk" ;;
esac
# Written whole, then renamed, so status.sh never reads half a UUID.
printf '%s\n' "$UUID" >"$RUNTIMES/.$VER.disk.tmp" || die 74 "cannot write the install marker"
mv "$RUNTIMES/.$VER.disk.tmp" "$RUNTIMES/$VER.disk" || die 74 "cannot write the install marker"
echo "mount: installed $VER"
