#!/bin/sh
# drop-cache.sh: drop the clean page cache once, without a sync (lib.sh
# drop_clean_cache). Kept as a script so tar's checkpoint action can run it
# during an extract that has no memory cgroup of its own.
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
drop_clean_cache || true
