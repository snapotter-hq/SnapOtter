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

exit "$failed"
