#!/bin/sh
# Run as root through pkexec by the SnapOtter AppImage, once, on hosts that
# restrict unprivileged user namespaces (Ubuntu 24.04 and later). Installs a
# root-owned bwrap where an AppArmor profile can name it, and that profile.
#   install-sandbox.sh install <bwrap> <sha256>
#   install-sandbox.sh remove
set -eu
umask 022
DEST_DIR=/usr/local/lib/snapotter
PROFILE=/etc/apparmor.d/snapotter-bwrap-local

apparmor_on() {
  [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null 2>&1
}

case "${1:-}" in
  install)
    src=${2:?bwrap path}
    want=${3:?sha256}
    # The file came from a directory the user owns; install only the bytes
    # the app asked for.
    got=$(sha256sum "$src" | cut -d' ' -f1)
    if [ "$got" != "$want" ]; then
      echo "install-sandbox: checksum mismatch" >&2
      exit 3
    fi
    install -d -o root -g root -m 0755 "$DEST_DIR"
    install -o root -g root -m 0755 "$src" "$DEST_DIR/bwrap.new"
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
    mv -f "$PROFILE.new" "$PROFILE"
    if apparmor_on; then
      apparmor_parser -r -W "$PROFILE"
    fi
    ;;
  remove)
    if [ -f "$PROFILE" ] && apparmor_on; then
      apparmor_parser -R "$PROFILE" 2>/dev/null || true
    fi
    rm -f "$PROFILE" "$DEST_DIR/bwrap"
    rmdir "$DEST_DIR" 2>/dev/null || true
    ;;
  *)
    echo "usage: install-sandbox.sh install <bwrap> <sha256> | remove" >&2
    exit 2
    ;;
esac
