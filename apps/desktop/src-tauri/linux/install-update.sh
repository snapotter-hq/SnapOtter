#!/bin/sh
# Installed as /usr/lib/snapotter/install-update and run as root by pkexec
# (com.snapotter.desktop.policy) to update an installed .deb:
#   install-update SHA256 VERSION < package.deb
# The app has checked the package's release signature in memory and pipes
# those same bytes here, so there is never a file a user-owned process could
# swap after the check. The checksum catches a pipe that ended early.
# apt does the install, so its lock, holds and dependencies all apply, and
# our apt repository sees the same package at the same version.
# Exit codes: 3 damaged copy, 4 not our package, 5 apt failed, 6 not installed.
set -eu
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C DEBIAN_FRONTEND=noninteractive
# The app going away must not stop dpkg halfway through.
trap '' HUP INT TERM PIPE
dir=$(mktemp -d /var/tmp/snapotter-update.XXXXXX)
trap 'rm -rf "$dir"' EXIT
deb=$dir/snapotter.deb
cat >"$deb"
echo "$1  $deb" | sha256sum --check --status || exit 3
[ "$(dpkg-deb -f "$deb" Package)" = snapotter ] || exit 4
[ "$(dpkg-deb -f "$deb" Version)" = "$2" ] || exit 4
umask 022
apt-get install -y --no-remove -o DPkg::Lock::Timeout=120 "$deb" </dev/null || exit 5
[ "$(dpkg-query -W -f '${db:Status-Status} ${Version}' snapotter)" = "installed $2" ] || exit 6
