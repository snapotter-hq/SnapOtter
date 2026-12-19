#!/bin/sh
# remove.sh RUNTIME_VERSION: delete one installed runtime. Refuses while any
# runtime runs, because boot.sh holds the lock for the runtime's whole life,
# and while an install runs, because it owns its partial tree.
set -eu
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
VER=${1:-}
valid_version "$VER" || die 64 "bad runtime version"
mkdir -p "$STATE"
exec 9>"$STATE/boot.lock"
flock -n 9 || die 75 "a runtime is running"
exec 8>"$STATE/extract.lock"
flock -n 8 || die 75 "an install is running"
# The markers first: a remove cut short must not leave a half-deleted tree
# that status.sh still calls installed.
rm -f "${RUNTIMES:?}/$VER.complete" "$RUNTIMES/$VER.disk"
# A disk runtime's folder is its mount point. The shell detaches the disk
# once this returns, so it has to be unmounted first, and never emptied:
# rm -rf on a mount that failed to go would reach into the disk.
if mountpoint -q "$RUNTIMES/$VER" 2>/dev/null; then
  umount "$RUNTIMES/$VER" || die 1 "cannot unmount the disk of runtime $VER"
fi
rm -rf "${RUNTIMES:?}/$VER" "$RUNTIMES/.partial-$VER"
