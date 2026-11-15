#!/bin/sh
# Unit tests for lib.sh, run inside the launcher image:
#   docker run --rm -v "$PWD/tests:/tests:ro" so-p5-launcher:test sh /tests/unit.sh
set -u
# shellcheck source-path=SCRIPTDIR source=../rootfs/opt/launcher/lib.sh
. /opt/launcher/lib.sh

failed=0
check() {
  # check NAME EXPECTED ACTUAL
  if [ "$2" = "$3" ]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s: expected %s, got %s\n' "$1" "$2" "$3"
    failed=1
  fi
}
result() { if "$@"; then printf 'accept'; else printf 'reject'; fi; }

for v in 2.3.0-r1 10.20.30-r12; do check "version $v" accept "$(result valid_version "$v")"; done
for v in '' 2.3.0 2.3.0-r0 2.3-r1 ../2.3.0-r1 2.3.0-r1/x '2.3.0-r1 x' v2.3.0-r1; do
  check "version '$v'" reject "$(result valid_version "$v")"
done

while IFS= read -r case_line; do
  case "$case_line" in '' | '#'*) continue ;; esac
  want=${case_line%%|*}
  line=${case_line#*|}
  got=accept
  key=${line%%=*}
  value=${line#*=}
  if [ "$key" = "$line" ]; then
    got=reject
  elif ! valid_env_key "$key" || ! valid_env_value "$value"; then
    got=reject
  fi
  check "env '$line'" "$want" "$got"
done </tests/env-cases.txt

check "alive self" accept "$(result alive "$$")"
check "alive nonsense" reject "$(result alive 999999999)"
check "init pid absent" reject "$(result ns_init_pid)"

# A live PID that isn't a namespace init (a reused PID) must never pass.
STATE=$(mktemp -d)
printf '%s\n' "$$" >"$STATE/init.pid"
check "init pid of a plain process" reject "$(result ns_init_pid)"
printf 'x1\n' >"$STATE/init.pid"
check "init pid not a number" reject "$(result ns_init_pid)"
rm -rf "$STATE"

# relay_log passes new lines on, and past the cap rotates the log once and
# keeps reading what the writer appends after.
D=$(mktemp -d)
LOG=$D/runtime.log
: >"$LOG"
exec 4<"$LOG"
printf 'one\n' >>"$LOG"
check "relay under the cap" one "$(relay_log "$LOG" 100)"
check "under the cap nothing rotates" absent "$([ -e "$LOG.1" ] && echo present || echo absent)"
head -c 200 /dev/zero | tr '\0' x >>"$LOG"
printf '\n' >>"$LOG"
relay_log "$LOG" 100 >"$D/out"
check "relay over the cap passes the new bytes" 201 "$(wc -c <"$D/out" | tr -d ' ')"
check "the rotated copy holds the newest cap bytes" 100 "$(wc -c <"$LOG.1" | tr -d ' ')"
check "the log starts again empty" 0 "$(wc -c <"$LOG" | tr -d ' ')"
printf 'two\n' >>"$LOG"
check "relay reads the restarted log from its start" two "$(relay_log "$LOG" 100)"
exec 4<&-
rm -rf "$D"

exit "$failed"
