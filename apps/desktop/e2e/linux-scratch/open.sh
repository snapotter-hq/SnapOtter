#!/usr/bin/env bash
# open.sh <fixed|main> <deb|appimage> <dist dir>: "Open with", quitting, the reset dialog, picker and save.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); export REPO; REPO=$(cd "$HERE/../../../.." && pwd)
LABEL=$1 FMT=$2 DIST=$(realpath "$3") FX="$REPO/tests/fixtures" rc=0
(cd "$DIST" && sha256sum *.deb *.AppImage)
export RUN_KEEP=1
if [ "$FMT" = deb ]; then
  sudo apt-get install -y "$DIST"/*.deb 2>&1 | tail -3; BIN=/usr/bin/snapotter
  DESKTOP_FILE=$(dpkg -L snapotter | grep '\.desktop$'); export DESKTOP_FILE
else
  echo 'polkit.addRule(function(a,s){ if (a.id=="org.freedesktop.policykit.exec") return polkit.Result.YES; });' | sudo tee /etc/polkit-1/rules.d/00-lt.rules >/dev/null
  BIN=~/lt/SnapOtter.AppImage; cp "$DIST"/*.AppImage "$BIN"; chmod +x "$BIN"; "$BIN" --install-sandbox-helper || exit 1
fi
wrap() { local out=$1; shift; printf '#!/bin/sh\nexec "%s"' "$BIN" >"$out"; [ $# = 0 ] || printf ' "%s"' "$@" >>"$out"; echo >>"$out"; chmod +x "$out"; }
echo one >"/tmp/lt first.xyz"; echo two >"/tmp/lt second.xyz"
wrap /tmp/none.sh
wrap /tmp/one.sh "$FX/image/formats/sample.png"
wrap /tmp/two.sh "$FX/document/valid/test-3page.pdf" "$FX/document/valid/alt-2page.pdf"
wrap /tmp/home.sh "/tmp/lt first.xyz" "/tmp/lt second.xyz"
wrap /tmp/heic.sh "$FX/image/formats/sample.heic"
r() { bash "$HERE/run.sh" "$FMT" "$@" 2>&1 || rc=1; }
one() { # <tag> <kind> [VAR=v...]: one cold launch, its evidence kept apart
  local tag=$1 k=$2; shift 2
  echo "##### $LABEL $FMT $tag: $k, app closed $*"
  env OPEN_BIN="$BIN" COLD="$k" "$@" bash "$HERE/run.sh" "$FMT" "/tmp/$k.sh" lt-open 2>&1 | grep -vE '^(PASS|note) .*(port|Postgres shut|init stopped|s6-svscan|before quit)' ; [ "${PIPESTATUS[0]}" = 0 ] || rc=1
  mkdir -p ~/lt/keep/evidence; for f in ~/lt/"$FMT"/evidence/lt-open*.png; do [ -f "$f" ] && mv "$f" ~/lt/keep/evidence/"$tag-$k-$(basename "$f")"; done
}
r "$BIN" lt-setup
if [ "$LABEL" = main ]; then
  one plain none; one wm none WM=1
  one plain one RUNNING=1; one wm one WM=1 RUNNING=1
  exit $rc
fi
one running one RUNNING=1; one running two RUNNING=1; one running-wm one RUNNING=1 WM=1; one running-wm none WM=1
for i in 1 2 3 4 5; do for k in one two home; do one "cold$i" $k; done; done
one cold heic
N=$(( $(nproc) * 3 )); pids=(); for _ in $(seq $N); do (while :; do :; done) & pids+=($!); done
trap 'kill "${pids[@]}" 2>/dev/null' EXIT
echo "##### $N busy loops on $(nproc) cores"
for i in 1 2 3 4 5; do for k in one two home; do one "loaded$i" $k; done; done
kill "${pids[@]}"; wait "${pids[@]}" 2>/dev/null; trap - EXIT
bash "$HERE/picker.sh" "$BIN" ~/lt/"$FMT" ~/lt/keep/evidence 2>&1
WM=1 r "$BIN" m-ui
r "$BIN" m-local
r "$BIN" m-work
WM=1 r "$BIN" m-reset
exit $rc
