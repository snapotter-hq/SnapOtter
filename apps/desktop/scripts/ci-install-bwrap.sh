#!/usr/bin/env bash
# Installs bwrap and the AppArmor profile exactly where the .deb puts them
# (Task 20), so CI boots the runtime under the same policy users get (spec
# §8.2). Needs root, on a throwaway CI runner or a host the owner approved.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
install -d -m 0755 /usr/lib/snapotter
install -m 0755 /usr/bin/bwrap /usr/lib/snapotter/bwrap
install -m 0644 "$here/src-tauri/linux/snapotter-bwrap.apparmor" /etc/apparmor.d/snapotter-bwrap
if [ -d /sys/kernel/security/apparmor ]; then
  apparmor_parser -r -W /etc/apparmor.d/snapotter-bwrap
fi
/usr/lib/snapotter/bwrap --unshare-user --uid 1000 --gid 1000 --disable-userns --unshare-pid --as-pid-1 --ro-bind / / /bin/true
echo "ci-install-bwrap: /usr/lib/snapotter/bwrap can make user namespaces"
