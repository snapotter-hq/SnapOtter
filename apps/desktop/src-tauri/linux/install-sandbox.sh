#!/bin/sh
# Run as root by the SnapOtter AppImage, once, on hosts that restrict
# unprivileged user namespaces (Ubuntu 24.04 and later). Installs a root-owned
# bwrap where an AppArmor profile can name it, and that profile.
#   pkexec /bin/sh -s -- install <bwrap> <sha256>   (this script on stdin)
#   pkexec /bin/sh -s -- remove
# The app pipes the script in rather than naming a file: a script file in a
# directory the user owns could be swapped after polkit asked for consent.
set -eu
umask 077
DEST_DIR=/usr/local/lib/snapotter
PROFILE=/etc/apparmor.d/snapotter-bwrap-local

apparmor_on() {
  [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null 2>&1
}

not_regular() {
  [ ! -f "$1" ] || [ -L "$1" ]
}

# Copies <src> once into the root-owned directory <into> and checks that copy.
# The source sits in a directory the user owns, so it is read exactly once:
# everything after this works on the copy, which nobody else can change.
copy_verified() {
  src=$1
  want=$2
  into=$3
  if not_regular "$src"; then
    echo "install-sandbox: the bwrap to install is not a regular file" >&2
    exit 4
  fi
  # -P copies a symlink swapped in after the check as a symlink, which the
  # second check then refuses, instead of reading whatever it points at.
  cp -P -- "$src" "$into/bwrap"
  if not_regular "$into/bwrap"; then
    echo "install-sandbox: the bwrap to install is not a regular file" >&2
    exit 4
  fi
  got=$(sha256sum "$into/bwrap" | cut -d' ' -f1)
  if [ "$got" != "$want" ]; then
    echo "install-sandbox: checksum mismatch" >&2
    exit 3
  fi
}

do_install() {
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  copy_verified "$1" "$2" "$work"
  umask 022
  install -d -o root -g root -m 0755 "$DEST_DIR"
  install -o root -g root -m 0755 "$work/bwrap" "$DEST_DIR/bwrap.new"
  mv -f "$DEST_DIR/bwrap.new" "$DEST_DIR/bwrap"
  cat >"$PROFILE.new" <<'PROFILE_EOF'
# SnapOtter: lets this root-owned copy of bwrap create the user namespaces the
# desktop runtime's sandbox needs on Ubuntu 24.04 and later. Nothing else
# gains the permission; /usr/bin/bwrap stays restricted.
abi <abi/4.0>,
include <tunables/global>

profile snapotter-bwrap-local /usr/local/lib/snapotter/bwrap flags=(unconfined) {
  userns,
  include if exists <local/snapotter-bwrap-local>
}
PROFILE_EOF
  if apparmor_on && apparmor_parser -Q "$PROFILE.new" >/dev/null 2>&1; then
    mv -f "$PROFILE.new" "$PROFILE"
    apparmor_parser -r -W "$PROFILE"
  else
    # Older AppArmor (Ubuntu 22.04, Debian 12) can't parse abi 4.0 or the
    # userns rule, and those systems don't restrict the sandbox anyway.
    rm -f "$PROFILE.new"
  fi
}

do_remove() {
  if [ -f "$PROFILE" ] && apparmor_on; then
    apparmor_parser -R "$PROFILE" 2>/dev/null || true
  fi
  rm -f "$PROFILE" "$PROFILE.new" "$DEST_DIR/bwrap" "$DEST_DIR/bwrap.new"
  rmdir "$DEST_DIR" 2>/dev/null || true
}

main() {
  case "${1:-}" in
    install) do_install "${2:?bwrap path}" "${3:?sha256}" ;;
    remove) do_remove ;;
    *)
      echo "usage: install-sandbox.sh install <bwrap> <sha256> | remove" >&2
      exit 2
      ;;
  esac
}

# The shell reads this script from stdin; the whole of it has been parsed by
# the time main runs, and nothing main starts can read the pipe.
main "$@" </dev/null
