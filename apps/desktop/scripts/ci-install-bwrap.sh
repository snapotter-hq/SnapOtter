#!/usr/bin/env bash
# Installs bwrap and the AppArmor profile where the .deb puts them (Task 20),
# so CI boots the runtime under the same policy users get (spec §8.2). Needs
# root, on a throwaway CI runner or a host the owner approved. The profile is
# copied to /etc/apparmor.d only when apparmor_parser can parse it, matching
# deb-postinst.sh; older runners (Ubuntu 22.04, apparmor 3.0) don't restrict
# unprivileged user namespaces and need no profile.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
src=${BWRAP_SOURCE:-}
if [ -z "$src" ] && [ -x "$here/src-tauri/linux/bwrap" ]; then
  src="$here/src-tauri/linux/bwrap"
fi
src=${src:-/usr/bin/bwrap}
install -d -m 0755 /usr/lib/snapotter /usr/share/snapotter
install -m 0755 "$src" /usr/lib/snapotter/bwrap
SOURCE="$here/src-tauri/linux/snapotter-bwrap.apparmor"
install -m 0644 "$SOURCE" /usr/share/snapotter/snapotter-bwrap.apparmor
if [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null 2>&1; then
  if apparmor_parser -Q "$SOURCE" >/dev/null 2>&1; then
    install -d -m 0755 /etc/apparmor.d
    install -m 0644 "$SOURCE" /etc/apparmor.d/snapotter-bwrap
    apparmor_parser -r -W /etc/apparmor.d/snapotter-bwrap
  fi
fi
/usr/lib/snapotter/bwrap --unshare-user --uid 1000 --gid 1000 --disable-userns --unshare-pid --as-pid-1 --ro-bind / / /bin/true
echo "ci-install-bwrap: /usr/lib/snapotter/bwrap can make user namespaces"
