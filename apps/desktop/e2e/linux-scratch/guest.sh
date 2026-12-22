#!/usr/bin/env bash
set -uo pipefail
export PATH="$HOME/bin:/usr/sbin:$PATH"; . /etc/os-release; echo "$PRETTY_NAME"; uname -r; mkdir -p ~/lt
H="$HOME/repo/apps/desktop/e2e/linux-scratch"
bin() { [ "$1" = deb ] && echo /usr/bin/snapotter || echo "$HOME/lt/S.AppImage"; }
case ${1:-} in
  hold) bash "$H/run.sh" "$2" "$(bin "$2")" lt-hold; exit 0 ;;
  after) QUIT=ctrl+q bash "$H/run.sh" "$2" "$(bin "$2")" lt-relaunch; exit ;;
  power)
    sudo apt-get update -qq; rc=0
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xvfb xdotool x11-utils dbus-x11 imagemagick file curl procps libglib2.0-bin webkit2gtk-driver fuse3 util-linux-extra >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xvfb xdotool x11-utils dbus-x11 imagemagick file curl procps libglib2.0-bin webkit2gtk-driver fuse3 >/dev/null
    cp ~/dist/*.AppImage ~/lt/S.AppImage; chmod +x ~/lt/S.AppImage
    bash "$H/run.sh" appimage "$(bin appimage)" lt-first lt-sleep || rc=1
    sudo apt-get install -y ~/dist/*.deb 2>&1 | tail -2
    bash "$H/run.sh" deb "$(bin deb)" lt-first lt-sleep || rc=1
    exit $rc ;;
esac
if command -v apt-get >/dev/null; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xvfb xdotool x11-utils dbus-x11 imagemagick file curl procps libglib2.0-bin webkit2gtk-driver desktop-file-utils apparmor-utils >/dev/null
  FULL_APPIMAGE=1 bash "$HOME/repo/apps/desktop/e2e/linux-scratch/release.sh" "$HOME/dist"
else
  sudo dnf install -y -q xorg-x11-server-Xvfb xdotool mesa-libEGL mesa-libGL mesa-libgbm libglvnd-egl dbus-daemon ImageMagick file procps-ng audit tar >/dev/null || exit 1
  getenforce; command -v bwrap fusermount fusermount3; sysctl user.max_user_namespaces
  cp ~/dist/*.AppImage ~/lt/S.AppImage; chmod +x ~/lt/S.AppImage; rc=0
  bash "$H/blind.sh" ~/lt/S.AppImage || rc=1
  pgrep -a 'bwrap|postgres|redis' || echo "no leftover processes"
  sudo ausearch -m avc -ts recent 2>/dev/null | grep -iE 'bwrap|snapotter' | head
  exit $rc
fi
