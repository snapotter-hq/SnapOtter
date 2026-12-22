#!/usr/bin/env bash
# run.sh <deb|appimage> <app> <phase>...   Release builds: no test overrides.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=${REPO:-$(cd "$HERE/../../../.." && pwd)}
export REPO FORMAT=$1 APP=$2; shift 2
export RUN=${RUN:-$HOME/lt/$FORMAT}
mkdir -p "$RUN"/{xdg-data,xdg-config,xdg-cache,xdg-runtime,downloads,evidence}
chmod 700 "$RUN/xdg-runtime"
printf 'XDG_DOWNLOAD_DIR="%s"\n' "$RUN/downloads" >"$RUN/xdg-config/user-dirs.dirs"
export XDG_DATA_HOME="$RUN/xdg-data" XDG_CONFIG_HOME="$RUN/xdg-config" XDG_CACHE_HOME="$RUN/xdg-cache" XDG_RUNTIME_DIR="$RUN/xdg-runtime"
export DATA_ROOT="$XDG_DATA_HOME/snapotter" DOWNLOADS="$RUN/downloads" EVIDENCE="$RUN/evidence" RV=2.4.0-r1
export TAURI_WEBVIEW_AUTOMATION=true WD_URL=http://127.0.0.1:4444
unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY
E2E="$REPO/apps/desktop/e2e/linux"
{ sed '/^const phases = /,$d' "$E2E/acceptance.mjs"; cat "$HERE/matrix.mjs" "$HERE/phases.mjs"; sed -n '/^if (!phases\[PHASE\])/,$p' "$E2E/acceptance.mjs"; } >"$E2E/lt.gen.mjs"
sed -i "s/Session.create(WD_URL, APP)/Session.create(WD_URL, APP, 90_000)/" "$E2E/lt.gen.mjs"
rm -f "$RUN/display"
Xvfb -displayfd 3 -screen 0 1600x1000x24 -nolisten tcp 3>"$RUN/display" >"$EVIDENCE/xvfb.log" 2>&1 &
XVFB=$!; trap 'kill $XVFB 2>/dev/null' EXIT
for _ in $(seq 600); do [ -s "$RUN/display" ] && break; sleep 0.1; done
export DISPLAY=":$(tr -d '[:space:]' <"$RUN/display")"
status=0
for phase in "$@"; do
  [ -n "${WM:-}" ] && { openbox >/dev/null 2>&1 & }
  PHASE=$phase dbus-run-session -- bash -c '
    tauri-driver --port 4444 --native-port 4445 --native-driver "$(command -v WebKitWebDriver)" >"$EVIDENCE/driver-$PHASE.log" 2>&1 & D=$!
    for _ in $(seq 50); do curl -sf --max-time 1 -o /dev/null "$WD_URL/status" && break; sleep 0.2; done
    timeout -k 10 3000 node "$REPO/apps/desktop/e2e/linux/lt.gen.mjs"; c=$?
    kill $D; wait $D 2>/dev/null; exit $c' || { status=1; tail -20 "$EVIDENCE/driver-$phase.log"; }
  echo "--- shell.log after $phase"; tail -40 "$DATA_ROOT/logs/shell.log" 2>/dev/null
done
for f in "$EVIDENCE"/outputs/*; do [ -f "$f" ] && file -b "$f" | cut -c1-110 | sed "s|^|$(basename "$f"): |"; done
exit $status
