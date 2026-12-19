#!/bin/sh
# Unloads and removes the AppArmor profile installed by deb-postinst.sh
# before dpkg removes the package's own files. The profile is generated on
# systems whose apparmor_parser understands it, so it is not a conffile and
# stays absent elsewhere. User data in ~/.local/share/snapotter stays, per
# Debian practice (spec §5.3).
set -e
PROFILE=/etc/apparmor.d/snapotter-bwrap
case "$1" in
  remove | deconfigure)
    if [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null 2>&1; then
      apparmor_parser -R "$PROFILE" 2>/dev/null || true
    fi
    rm -f "$PROFILE"
    ;;
esac
exit 0
