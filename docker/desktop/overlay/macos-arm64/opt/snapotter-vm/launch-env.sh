# shellcheck shell=sh
# Sourced by vm-init.sh, and by the overlay unit test with its own fail and
# say. load_launch_env <file> exports the launch environment: KEY=VALUE lines
# padded with NUL bytes. Values go through export untouched, so nothing in them
# is expanded or run, and no line is ever printed: one holds the session token.
# Anything wrong fails closed, because booting without the launch env means
# booting without the desktop flag and its token.

load_launch_env() {
  envtext=$(tr -d '\000' < "$1") || fail "read launch env disk"
  count=0
  while IFS= read -r line; do
    case $line in
      '') continue ;;
      [A-Z_]*=*) ;;
      *) fail "launch env line $((count + 1)) is not KEY=VALUE" ;;
    esac
    key=${line%%=*}
    case $key in
      *[!A-Z0-9_]*) fail "launch env key on line $((count + 1)) is not [A-Z0-9_]" ;;
      # These would change what the rest of the boot runs or how it parses.
      PATH | IFS | LD_PRELOAD | LD_LIBRARY_PATH) fail "launch env may not set $key" ;;
    esac
    # shellcheck disable=SC2163 # exports KEY=VALUE as written, on purpose
    export "$line"
    count=$((count + 1))
  done << EOT
$envtext
EOT
  [ "$count" -gt 0 ] || fail "launch env disk is empty"
  say "launch env: $count variables"
}
