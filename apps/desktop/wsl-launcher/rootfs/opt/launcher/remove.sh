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
# The marker first: a remove cut short must not leave a half-deleted tree
# that status.sh still calls installed.
rm -f "${RUNTIMES:?}/$VER.complete"
rm -rf "${RUNTIMES:?}/$VER" "$RUNTIMES/.partial-$VER"
