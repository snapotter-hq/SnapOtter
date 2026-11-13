#!/bin/sh
# Unloads the sandbox's AppArmor profile before dpkg removes its file. User
# data in ~/.local/share/snapotter stays, per Debian practice (spec §5.3).
set -e
case "$1" in
  remove | deconfigure)
    if [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null 2>&1; then
      apparmor_parser -R /etc/apparmor.d/snapotter-bwrap 2>/dev/null || true
    fi
    ;;
esac
exit 0
