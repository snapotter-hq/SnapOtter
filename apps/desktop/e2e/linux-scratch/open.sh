#!/usr/bin/env bash
# open.sh <label> <dist dir>: "Open with" on the .deb and the AppImage, app closed and running.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../../.." && pwd)
LABEL=$1 DIST=$(realpath "$2") FX="$REPO/tests/fixtures" rc=0
(cd "$DIST" && sha256sum *.deb *.AppImage)
wrap() { printf '#!/bin/sh\nexec "%s"' "$1" >"$2"; shift; local out=$1; shift; printf ' "%s"' "$@" >>"$out"; echo >>"$out"; chmod +x "$out"; }
opens() { # <format> <bin>
  if [ "$LABEL" = reset ]; then WM=1 bash "$HERE/run.sh" "$1" "$2" m-reset || rc=1; return; fi
  wrap "$2" /tmp/one.sh "$FX/image/formats/sample.png"
  wrap "$2" /tmp/two.sh "$FX/document/valid/test-3page.pdf" "$FX/document/valid/alt-2page.pdf"
  for n in one two; do echo "##### $LABEL $1: $n, app closed"; OPEN_BIN=$2 COLD=$n bash "$HERE/run.sh" "$1" /tmp/$n.sh lt-open || rc=1; done
  mkdir -p ~/lt/"$LABEL-$1"; cp -r ~/lt/"$1"/evidence ~/lt/"$LABEL-$1"/
}
export RUN_KEEP=1
sudo apt-get install -y --allow-downgrades --reinstall "$DIST"/*.deb 2>&1 | tail -3
DF=$(dpkg -L snapotter | grep '\.desktop$')
[ -d ~/lt/deb/xdg-data/snapotter ] || bash "$HERE/run.sh" deb /usr/bin/snapotter lt-setup || rc=1
DESKTOP_FILE=$DF opens deb /usr/bin/snapotter
# The .deb's AppArmor profile names its own bwrap, so the AppImage needs its helper.
echo 'polkit.addRule(function(a,s){ if (a.id=="org.freedesktop.policykit.exec") return polkit.Result.YES; });' | sudo tee /etc/polkit-1/rules.d/00-lt.rules >/dev/null
cp "$DIST"/*.AppImage ~/lt/SnapOtter.AppImage; chmod +x ~/lt/SnapOtter.AppImage
[ -e /usr/local/lib/snapotter/bwrap ] || ~/lt/SnapOtter.AppImage --install-sandbox-helper
[ -d ~/lt/appimage/xdg-data/snapotter ] || bash "$HERE/run.sh" appimage ~/lt/SnapOtter.AppImage lt-setup || rc=1
opens appimage ~/lt/SnapOtter.AppImage
exit $rc
