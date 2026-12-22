#!/usr/bin/env bash
set -uo pipefail
export PATH="$HOME/bin:/usr/sbin:$PATH"; . /etc/os-release; echo "$PRETTY_NAME"; uname -r; mkdir -p ~/lt
if command -v apt-get >/dev/null; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xvfb xdotool x11-utils dbus-x11 imagemagick file curl procps libglib2.0-bin webkit2gtk-driver desktop-file-utils apparmor-utils >/dev/null
  FULL_APPIMAGE=1 bash "$HOME/repo/apps/desktop/e2e/linux-scratch/release.sh" "$HOME/dist"
else
  sudo dnf install -y -q xorg-x11-server-Xvfb xdotool xprop dbus-daemon ImageMagick file procps-ng /usr/bin/WebKitWebDriver tar >/dev/null || exit 1
  getenforce; command -v bwrap fusermount fusermount3; sysctl user.max_user_namespaces
  cp ~/dist/*.AppImage ~/lt/S.AppImage; chmod +x ~/lt/S.AppImage; rc=0
  H="$HOME/repo/apps/desktop/e2e/linux-scratch"
  bash "$H/run.sh" appimage ~/lt/S.AppImage lt-first || rc=1
  QUIT=ctrl+q bash "$H/run.sh" appimage ~/lt/S.AppImage lt-relaunch || rc=1
  pgrep -a 'bwrap|postgres|redis' || echo "no leftover processes"
  sudo ausearch -m avc -ts recent 2>/dev/null | grep -iE 'bwrap|snapotter' | head
  exit $rc
fi
