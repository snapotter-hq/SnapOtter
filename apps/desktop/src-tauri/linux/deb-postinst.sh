#!/bin/sh
# Installs and loads the AppArmor profile that lets /usr/lib/snapotter/bwrap
# create the user namespaces SnapOtter's sandbox needs on Ubuntu 24.04 and
# later. Older AppArmor (Ubuntu 22.04, Debian 12) has neither the abi 4.0
# include nor the userns rule, and those systems allow unprivileged user
# namespaces anyway, so the profile is only copied to /etc/apparmor.d when
# apparmor_parser can parse it. A failure doesn't fail the install: the app
# explains how to load it.
set -e
SOURCE=/usr/share/snapotter/snapotter-bwrap.apparmor
PROFILE=/etc/apparmor.d/snapotter-bwrap
if [ "$1" = configure ] && [ -d /sys/kernel/security/apparmor ] &&
  command -v apparmor_parser >/dev/null 2>&1; then
  if apparmor_parser -Q "$SOURCE" >/dev/null 2>&1; then
    install -d -m 0755 /etc/apparmor.d
    install -m 0644 "$SOURCE" "$PROFILE"
    apparmor_parser -r -W "$PROFILE" ||
      echo "SnapOtter: the AppArmor profile didn't load; the app will show how to fix it." >&2
  fi
fi
exit 0
