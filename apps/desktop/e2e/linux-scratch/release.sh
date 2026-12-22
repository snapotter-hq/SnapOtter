#!/usr/bin/env bash
# release.sh <dist dir>: the .deb, then the AppImage, on a throwaway VM.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../../.." && pwd)
DIST=$(realpath "$1"); FX="$REPO/tests/fixtures"; rc=0
s() { echo; echo "##### $*"; }
leftovers() { pgrep -a 'bwrap|postgres|redis-server|s6-svscan|snapotter' || echo "no leftover processes"; }
s "checksums"; (cd "$DIST" && ls -l && cat SHA256SUMS* 2>/dev/null; sha256sum *.deb *.AppImage)
s "deb: metadata"; dpkg-deb -I "$DIST"/*.deb; dpkg-deb -c "$DIST"/*.deb
s "deb: install"; time sudo apt-get install -y "$DIST"/*.deb 2>&1 | tail -15
dpkg -s snapotter | head -12
ls -l /etc/apparmor.d/snapotter* 2>&1; sudo aa-status 2>/dev/null | grep -i snapotter
DF=$(dpkg -L snapotter | grep '\.desktop$'); echo "$DF"; cat "$DF"
command -v desktop-file-validate && desktop-file-validate "$DF"
for m in application/pdf image/png video/mp4 application/vnd.openxmlformats-officedocument.wordprocessingml.document; do echo "$m: $(gio mime $m | tr '\n' ' ')"; done
s "deb: first run"; DESKTOP_FILE=$DF bash "$HERE/run.sh" deb "$(command -v snapotter)" lt-first || rc=1
leftovers
printf '#!/bin/sh\nexec /usr/bin/snapotter "%s"\n' "$FX/document/formats/tiny.pdf" >/tmp/cold.sh; chmod +x /tmp/cold.sh
s "deb: relaunch"; bash "$HERE/run.sh" deb "$(command -v snapotter)" lt-relaunch || rc=1
s "deb: cold open"; COLD_FILE="$FX/document/formats/tiny.pdf" QUIT=ctrl+q bash "$HERE/run.sh" deb /tmp/cold.sh lt-relaunch || rc=1
leftovers
if command -v weston >/dev/null; then s "deb: Wayland, no X display"; bash "$HERE/wayland.sh" deb /usr/bin/snapotter || rc=1; leftovers; fi
s "deb: remove"; sudo apt-get remove -y snapotter 2>&1 | tail -4; ls -l /etc/apparmor.d/snapotter* /usr/lib/snapotter 2>&1; sudo aa-status 2>/dev/null | grep -i snapotter || echo "profile unloaded"
s "deb: reinstall, purge"; sudo apt-get install -y "$DIST"/*.deb 2>&1 | tail -2; sudo apt-get purge -y snapotter 2>&1 | tail -3
dpkg -s snapotter 2>&1 | head -2; sudo find / -xdev \( -path /proc -o -path "$REPO" -o -path "$HOME" \) -prune -o -iname '*snapotter*' -print 2>/dev/null
echo "user data after purge:"; du -sh ~/lt/deb/xdg-data/snapotter; du -sh ~/lt/deb/xdg-data/snapotter/* | sort -h | tail -4

APPIMG=~/lt/SnapOtter.AppImage; cp "$DIST"/*.AppImage "$APPIMG"; chmod +x "$APPIMG"
s "AppImage: FUSE"; command -v fusermount fusermount3; dpkg -l 'libfuse2*' 2>/dev/null | grep ^ii
if [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
  s "AppImage: without the helper"; bash "$HERE/run.sh" appimage "$APPIMG" prereq-card || rc=1
  # Stands in for the password prompt: this VM's polkit says yes to pkexec.
  echo 'polkit.addRule(function(a,s){ if (a.id=="org.freedesktop.policykit.exec") return polkit.Result.YES; });' | sudo tee /etc/polkit-1/rules.d/00-lt.rules >/dev/null
  s "AppImage: --install-sandbox-helper"; "$APPIMG" --install-sandbox-helper; echo "exit $?"
  ls -l /usr/local/lib/snapotter/ /etc/apparmor.d/snapotter* ; sudo aa-status | grep -i snapotter
fi
# Reuse the unpacked runtime: the download path was measured above.
mkdir -p ~/lt/appimage; mv ~/lt/deb/xdg-data ~/lt/appimage/xdg-data.keep
if [ -n "${FULL_APPIMAGE:-}" ]; then
  s "AppImage: genuine first run"; rm -rf ~/lt/appimage/xdg-data; bash "$HERE/run.sh" appimage "$APPIMG" lt-first || rc=1
  s "AppImage: relaunch"; QUIT=ctrl+q bash "$HERE/run.sh" appimage "$APPIMG" lt-relaunch || rc=1
fi
if command -v weston >/dev/null; then s "AppImage: Wayland, no X display"; bash "$HERE/wayland.sh" appimage "$APPIMG" || rc=1; fi
leftovers; mount | grep -i '\.mount_' || echo "no FUSE mount left"
s "AppImage: without FUSE (fusermount hidden)"
sudo mkdir -p /opt/hid; for b in fusermount fusermount3; do p=$(readlink -f "$(command -v $b)") && [ -f "$p" ] && sudo mv "$p" /opt/hid/; done
timeout 20 "$APPIMG" --version; echo "exit $?"
for p in /opt/hid/*; do sudo mv "$p" /usr/bin/; done
if [ -e /usr/local/lib/snapotter/bwrap ]; then s "AppImage: --remove-sandbox-helper"; "$APPIMG" --remove-sandbox-helper; echo "exit $?"; ls /usr/local/lib/snapotter /etc/apparmor.d/snapotter* 2>&1; fi
exit $rc
