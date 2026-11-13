#!/bin/sh
# status.sh: what the shell needs to know, as key=value lines.
set -u
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
printf 'launcher=%s\n' "$(cat "$LIB/VERSION")"
if ns_init_pid >/dev/null; then printf 'running=yes\n'; else printf 'running=no\n'; fi
_list=
for _marker in "$RUNTIMES"/*.complete; do
  [ -e "$_marker" ] || continue
  _v=${_marker##*/}
  _list="$_list${_list:+ }${_v%.complete}"
done
printf 'installed=%s\n' "$_list"
