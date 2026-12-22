#!/bin/sh
# extract.sh RUNTIME_VERSION: unpack the plain tar on stdin into
# /runtimes/<ver>. The shell has already checked the manifest signature and
# the archive's sha256 and decodes the zstd itself (spec 4.2 Install step 3),
# so zstd never reaches WSL.
set -eu
umask 022
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
VER=${1:-}
valid_version "$VER" || die 64 "bad runtime version"
mkdir -p "$STATE"
# Two extracts of one version would share the partial tree, and remove.sh
# deletes partial trees, so all of them take this lock.
exec 8>"$STATE/extract.lock"
flock -n 8 || die 75 "another install is running"
# Distinct statuses: 73 is a tar runtime already there (the shell keeps it),
# 76 is a disk runtime whose marker the shell must remove before a tar
# install, so an exit 73 can never be mistaken for a tar that was unpacked.
[ ! -e "$RUNTIMES/$VER.complete" ] || die 73 "runtime $VER is already installed"
[ ! -e "$RUNTIMES/$VER.disk" ] || die 76 "runtime $VER is installed from a disk"
PART="$RUNTIMES/.partial-$VER"
# An update unpacks while the runtime it replaces is in use.
renice -n 10 -p $$ >/dev/null 2>&1 || true
# A failed or interrupted extract leaves nothing for the next one to trip on,
# and no extract cgroup behind.
trap 'rm -rf "$PART"; extract_cgroup_leave' EXIT
rm -rf "$PART"
mkdir -p "$PART"
# Unpacking 7 GB would otherwise leave the VM holding all of it as cache (a
# 16 GB laptop with a 12 GB WSL cap ends up with most of the cap as cache).
# lib.sh's extract-time reclaim explains the two ways it's bounded. Without a
# cgroup, tar drops the clean cache every half GB of input: it counts
# records of 10240 bytes (20 blocks), so 51200 of them are 500 MB.
if extract_cgroup_enter; then
  IN_CGROUP=yes
  echo "extract: reclaim=cgroup"
  tar -x -p --numeric-owner --xattrs --xattrs-include='*' -f - -C "$PART" || die 74 "tar failed"
else
  IN_CGROUP=no
  echo "extract: reclaim=drop_caches"
  tar -x -p --numeric-owner --xattrs --xattrs-include='*' -f - -C "$PART" \
    --checkpoint=51200 --checkpoint-action='exec=/opt/launcher/drop-cache.sh' || die 74 "tar failed"
fi
if [ ! -d "$PART/data" ] || [ ! -f "$PART/etc/snapotter/image-env" ]; then
  die 65 "not a SnapOtter runtime"
fi
grep -qx "$VER" "$PART/etc/snapotter/runtime-version" || die 65 "runtime-version does not say $VER"
# The mount point enter.sh binds WSL's GPU libraries onto. The image doesn't
# ship it, and the read-only runtime can't grow it later.
mkdir -p "$PART/usr/lib/wsl"
rm -rf "${RUNTIMES:?}/$VER"
mv "$PART" "$RUNTIMES/$VER"
# The tree has to be on disk before the marker says it's installed. syncfs on
# the runtimes filesystem (this distro's own disk) only, not a VM-wide sync.
# A sync without -f is the fallback where it's missing.
sync -f "$RUNTIMES/$VER" 2>/dev/null || sync
: >"$RUNTIMES/$VER.complete" || die 74 "cannot write the install marker"
du -sk "$RUNTIMES/$VER" | awk '{ print "extract: installed_kb=" $1 }'
# The last of the cache is the tree just written, which nothing reads until
# the runtime boots, and it's clean now: drop it once.
extract_reclaim_end "$IN_CGROUP" || true
