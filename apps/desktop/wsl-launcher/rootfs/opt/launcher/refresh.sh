#!/bin/sh
# refresh.sh VERSION: put the launcher this script was unpacked with in place
# of the live one. The shell unpacks its bundled tar into a staging folder on
# the distro's disk and runs the copy in there, so any older launcher can be
# replaced, a broken one included.
#
# A refresh can be killed at any point (#6707). Until the exchange below the
# live launcher is the old one, whole, and after it the new one, whole. Its
# VERSION moves with it, so status.sh asks for another refresh until then.
set -eu
# A function, called on the last line: a script cut short is a syntax error
# or does nothing, never half of the swap.
main() {
  _new=$(cd "${0%/*}" && pwd)
  _stage=${_new%/opt/launcher}
  # shellcheck source-path=SCRIPTDIR source=lib.sh
  . "$_new/lib.sh"
  case "$_stage" in /opt/?*) ;; *) die 64 "not a staged launcher: $_new" ;; esac
  launcher_intact "$_new" || die 65 "the new launcher is damaged"
  [ "$(cat "$_new/VERSION")" = "${1:-}" ] || die 65 "the new launcher is not version ${1:-}"
  [ -s "$_stage/etc/wsl.conf" ] || die 65 "the new launcher has no wsl.conf"
  # On disk before the swap, or a power cut could leave the new names on
  # empty files.
  sync -f "$_new" 2>/dev/null || sync
  mv "$_stage/etc/wsl.conf" /etc/wsl.conf || die 74 "cannot replace wsl.conf"
  mkdir -p "$LIB"
  exch "$_new" "$LIB" || die 74 "cannot swap the launcher"
  sync -f "$LIB" 2>/dev/null || sync
  # Only the old scripts are left in there. The next refresh clears it too.
  rm -rf "$_stage"
}
main "$@"
