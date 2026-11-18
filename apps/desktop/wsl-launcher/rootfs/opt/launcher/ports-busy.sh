#!/bin/sh
# ports-busy.sh [PORT...]: print each PORT something in WSL already listens
# on, or with no argument every port something listens on. Every WSL2 distro
# shares one network namespace (spec 3.2 control 4), so another distro's
# Postgres on 5432 shows up here.
set -eu
for _p in "$@"; do
  case "$_p" in '' | *[!0-9]*) exit 64 ;; esac
done
if [ "$#" -eq 0 ]; then
  # Local address is column 2 (hex ADDR:PORT), state 0A is LISTEN.
  awk 'FNR > 1 && $4 == "0A" { print substr($2, length($2) - 3) }' /proc/net/tcp /proc/net/tcp6 2>/dev/null | sort -u |
    while IFS= read -r _hex; do printf '%d\n' "0x$_hex"; done
  exit 0
fi
for _p in "$@"; do
  _hex=$(printf '%04X' "$_p")
  if awk -v h=":$_hex" 'FNR > 1 && $4 == "0A" && substr($2, length($2) - 4) == h { found = 1 } END { exit !found }' /proc/net/tcp /proc/net/tcp6 2>/dev/null; then
    printf '%s\n' "$_p"
  fi
done
