#!/bin/sh
# Loads the AppArmor profile that lets /usr/lib/snapotter/bwrap create the
# user namespaces SnapOtter's sandbox needs on Ubuntu 24.04 and later. A
# failure doesn't fail the install: the app explains how to load it.
set -e
if [ "$1" = configure ] && [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null 2>&1; then
  apparmor_parser -r -W /etc/apparmor.d/snapotter-bwrap ||
    echo "SnapOtter: the AppArmor profile didn't load; the app will show how to fix it." >&2
fi
exit 0
