#!/usr/bin/env bash
# wayland.sh <format> <app>: relaunch on the kept data under a headless Wayland compositor, with no X display.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); export REPO=$(cd "$HERE/../../../.." && pwd) FORMAT=$1 APP=$2 RUN=$HOME/lt/$1 PHASE=lt-plain RV=2.4.0-r1
export XDG_DATA_HOME="$RUN/xdg-data" XDG_CONFIG_HOME="$RUN/xdg-config" XDG_CACHE_HOME="$RUN/xdg-cache" XDG_RUNTIME_DIR="$RUN/xdg-runtime"
export DATA_ROOT="$XDG_DATA_HOME/snapotter" DOWNLOADS="$RUN/downloads" EVIDENCE="$RUN/evidence"
export TAURI_WEBVIEW_AUTOMATION=true WD_URL=http://127.0.0.1:4444
unset DISPLAY DBUS_SESSION_BUS_ADDRESS
weston --backend=headless-backend.so --socket=wl-lt --idle-time=0 >"$EVIDENCE/weston.log" 2>&1 & W=$!
trap 'kill $W' EXIT
for _ in $(seq 50); do [ -S "$XDG_RUNTIME_DIR/wl-lt" ] && break; sleep 0.2; done
export WAYLAND_DISPLAY=wl-lt XDG_SESSION_TYPE=wayland
dbus-run-session -- bash -c '
  tauri-driver --port 4444 --native-port 4445 --native-driver "$(command -v WebKitWebDriver)" >"$EVIDENCE/driver-wayland.log" 2>&1 & D=$!
  for _ in $(seq 50); do curl -sf --max-time 1 -o /dev/null "$WD_URL/status" && break; sleep 0.2; done
  timeout -k 10 600 node "$REPO/apps/desktop/e2e/linux/lt.gen.mjs"; c=$?; kill $D; exit $c' || { rc=1; tail -20 "$EVIDENCE/driver-wayland.log" "$EVIDENCE/weston.log" "$DATA_ROOT/logs/shell.log"; }
exit ${rc:-0}
