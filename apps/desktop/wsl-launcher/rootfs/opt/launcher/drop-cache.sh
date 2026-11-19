#!/bin/sh
# drop-cache.sh: flush and drop the page cache once (lib.sh drop_page_cache).
# Kept as a script so tar's checkpoint action can run it.
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
drop_page_cache || true
