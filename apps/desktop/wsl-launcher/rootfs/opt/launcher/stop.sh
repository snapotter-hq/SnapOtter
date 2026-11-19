#!/bin/sh
# stop.sh [DEADLINE_S]: stop the runtime the way `docker stop` does (spec 4.2
# Shutdown). SIGTERM to the namespace init runs s6-overlay's stage 3; at the
# deadline SIGKILL ends the whole PID namespace.
set -u
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
DEADLINE=${1:-15}
case "$DEADLINE" in '' | *[!0-9]*) die 64 "bad deadline" ;; esac
PID=$(ns_init_pid) || exit 0
kill -TERM "$PID" 2>/dev/null || exit 0
i=0
while alive "$PID" && [ "$i" -lt "$DEADLINE" ]; do
  sleep 1
  i=$((i + 1))
done
if alive "$PID"; then
  printf 'stop: runtime still up after %ss, killing it\n' "$DEADLINE" >&2
  kill -KILL "$PID" 2>/dev/null
  exit 1
fi
exit 0
