#!/bin/sh
# Stands in for the image's entrypoint.sh in the launcher tests. Records the
# environment, mounts and identity it got, serves /api/v1/readyz on
# HOST:PORT, and stops cleanly on SIGTERM like s6-overlay's stage 3. Its
# two output lines show boot.sh relaying the runtime's output.
set -eu
mkdir -p /data/fake /tmp/www/api/v1
env | sort >/data/fake/env.txt
cat /proc/self/mountinfo >/data/fake/mountinfo.txt
printf '%s\n' "$$" >/data/fake/pid.txt
if touch /usr/.ro-probe 2>/dev/null; then
  printf 'rw\n' >/data/fake/root.txt
else
  printf 'ro\n' >/data/fake/root.txt
fi
printf 'ok\n' >/tmp/www/api/v1/readyz
rm -f /data/fake/stopped.txt
httpd -f -p "${HOST}:${PORT}" -h /tmp/www &
HTTPD=$!
echo "fake: serving on ${HOST}:${PORT}"
# /data/fake/slow-stop makes the stop take 3 s, like a real stage 3, so a
# test can land a second signal on the launcher mid-stop.
on_term() {
  kill "$HTTPD"
  if [ -e /data/fake/slow-stop ]; then sleep 3; fi
  printf 'clean\n' >/data/fake/stopped.txt
  echo "fake: stopped cleanly"
  exit 0
}
trap on_term TERM
wait "$HTTPD"
