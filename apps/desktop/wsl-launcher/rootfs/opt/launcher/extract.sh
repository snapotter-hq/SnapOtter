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
[ ! -e "$RUNTIMES/$VER.complete" ] || die 73 "runtime $VER is already installed"
PART="$RUNTIMES/.partial-$VER"
# A failed or interrupted extract leaves nothing for the next one to trip on.
trap 'rm -rf "$PART"' EXIT
rm -rf "$PART"
mkdir -p "$PART"
tar -x -p --numeric-owner --xattrs --xattrs-include='*' -f - -C "$PART" || die 74 "tar failed"
if [ ! -d "$PART/data" ] || [ ! -f "$PART/etc/snapotter/image-env" ]; then
  die 65 "not a SnapOtter runtime"
fi
grep -qx "$VER" "$PART/etc/snapotter/runtime-version" || die 65 "runtime-version does not say $VER"
# The mount point enter.sh binds WSL's GPU libraries onto. The image doesn't
# ship it, and the read-only runtime can't grow it later.
mkdir -p "$PART/usr/lib/wsl"
rm -rf "${RUNTIMES:?}/$VER"
mv "$PART" "$RUNTIMES/$VER"
sync
: >"$RUNTIMES/$VER.complete" || die 74 "cannot write the install marker"
du -sk "$RUNTIMES/$VER" | awk '{ print "extract: installed_kb=" $1 }'
