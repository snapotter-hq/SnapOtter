#!/usr/bin/env bash
# Runs the Linux acceptance phases on ubuntu_gpu, under Xvfb and a private
# D-Bus session, with every XDG directory inside the run folder, so the user's
# own ~/.local/share and ~/Downloads are never touched. Nothing here needs
# sudo: root-steps.sh holds the steps that do.
#
#   run-acceptance.sh <deb|appimage> <app-binary> <phase>...
#   run-acceptance.sh --preflight [deb|appimage]
# phases, in the order a run uses them:
#   smoke        setup card, window class, IPC control, Ctrl+Q (no download)
#   prereq-card  AppImage without the helper: the permission card, no download
#   first        drop-and-resume download, Host/token, IPC, tools, Ctrl+Q
#   relaunch     outputs kept (sha256), de-duplicated names, SIGTERM
#   gpu-off      shell.json gpu=off, the CPU path, Ctrl+Q
#   updater      AppImage only, after `first`: updater.mjs updates a copy of the
#                app to UPDATE_APP, and refuses the bad and broken updates
#
# Environment (all optional):
#   RV            runtime version (0.0.0-r2)
#   FLEET_OUT     Plan 2's output root (/home/siddharth/desktop-runtime/out)
#   RUN           run folder (/home/siddharth/desktop-qa/runs/<format>)
#   SERVE_RUNTIME Plan 2's serve-runtime.py ($REPO/docker/desktop/serve-runtime.py)
#   DROP_AFTER    bytes before the private server cuts the first transfer (500000000)
#   SNAPOTTER_TEST_RUNTIME_BASE  use this server instead of a private one (no drop)
#   TAURI_DRIVER, WEBKIT_DRIVER  driver binaries (PATH, ~/.cargo/bin, TOOLS)
#   TOOLS         where a user-level WebKitWebDriver was unpacked
#                 (/home/siddharth/desktop-qa/tools/webkit-driver/root/usr/bin)
#   WD_PORT       tauri-driver's port (4444); the native driver gets WD_PORT+1
#   UPDATE_APP    phase updater: the same fleet build at the next patch version
#   UPDATE_FROM   phase updater: the version of <app-binary> (2.4.0)
#   PHASE_TIMEOUT outer timeout in seconds for one acceptance phase (5400)
set -uo pipefail

REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
RV=${RV:-0.0.0-r2}
OUT=${FLEET_OUT:-/home/siddharth/desktop-runtime/out}
TOOLS=${TOOLS:-/home/siddharth/desktop-qa/tools/webkit-driver/root/usr/bin}
WD_PORT=${WD_PORT:-4444}

find_tool() {
  local name=$1 override=$2
  if [ -n "$override" ]; then
    echo "$override"
  elif command -v "$name" >/dev/null 2>&1; then
    command -v "$name"
  elif [ -x "$HOME/.cargo/bin/$name" ]; then
    echo "$HOME/.cargo/bin/$name"
  elif [ -x "$TOOLS/$name" ]; then
    echo "$TOOLS/$name"
  fi
}
TAURI_DRIVER=$(find_tool tauri-driver "${TAURI_DRIVER:-}")
WEBKIT_DRIVER=$(find_tool WebKitWebDriver "${WEBKIT_DRIVER:-}")
SERVE_RUNTIME=${SERVE_RUNTIME:-$REPO/docker/desktop/serve-runtime.py}

preflight() {
  local missing=0 t
  local tools=(Xvfb xdpyinfo xdotool xprop dbus-run-session node python3 curl ss pgrep ps timeout)
  [ "${FORMAT:-}" = appimage ] && tools+=(import)
  for t in "${tools[@]}"; do
    command -v "$t" >/dev/null 2>&1 || {
      echo "missing: $t"
      missing=1
    }
  done
  [ -x "$TAURI_DRIVER" ] || {
    echo "missing: tauri-driver (cargo install tauri-driver --locked)"
    missing=1
  }
  [ -x "$WEBKIT_DRIVER" ] || {
    echo "missing: WebKitWebDriver (root-steps.sh apt-deps, or unpack webkit2gtk-driver into TOOLS)"
    missing=1
  }
  [ -f "$OUT/$RV/test-public-key.txt" ] || {
    echo "missing: $OUT/$RV/test-public-key.txt"
    missing=1
  }
  if [ -z "${SNAPOTTER_TEST_RUNTIME_BASE:-}" ] && [ ! -f "$SERVE_RUNTIME" ]; then
    echo "missing: $SERVE_RUNTIME (run from a tree with Plan 2's docker/desktop, or set SERVE_RUNTIME)"
    missing=1
  fi
  echo "tauri-driver: ${TAURI_DRIVER:-none}"
  echo "WebKitWebDriver: ${WEBKIT_DRIVER:-none}"
  echo "runtime: $OUT/$RV"
  return $missing
}

if [ "${1:-}" = --preflight ]; then
  case "${2:-}" in
    "" | deb | appimage) FORMAT=${2:-} ;;
    *)
      echo "preflight format must be deb or appimage" >&2
      exit 2
      ;;
  esac
  preflight
  exit $?
fi

FORMAT=${1:?deb or appimage}
APP=$(realpath "${2:?app binary}")
shift 2
[ $# -gt 0 ] || {
  echo "name at least one phase" >&2
  exit 2
}
case "$FORMAT" in deb | appimage) ;; *)
  echo "format must be deb or appimage" >&2
  exit 2
  ;;
esac
[ -x "$APP" ] || {
  echo "not executable: $APP" >&2
  exit 2
}
preflight || exit 2
if [[ " $* " == *" updater "* ]]; then
  [ "$FORMAT" = appimage ] && [ -f "${UPDATE_APP:-}" ] || {
    echo "phase updater needs the appimage format and UPDATE_APP" >&2
    exit 2
  }
  UPDATE_APP=$(realpath "$UPDATE_APP")
  export UPDATE_APP
fi

RUN=${RUN:-/home/siddharth/desktop-qa/runs/$FORMAT}
mkdir -p "$RUN"/{xdg-data,xdg-config,xdg-cache,xdg-runtime,downloads,evidence}
chmod 0700 "$RUN/xdg-runtime"
printf 'XDG_DOWNLOAD_DIR="%s"\n' "$RUN/downloads" >"$RUN/xdg-config/user-dirs.dirs"

export APP REPO RUN FORMAT RV
export XDG_DATA_HOME="$RUN/xdg-data" XDG_CONFIG_HOME="$RUN/xdg-config" XDG_CACHE_HOME="$RUN/xdg-cache"
export XDG_RUNTIME_DIR="$RUN/xdg-runtime"
export DATA_ROOT="$XDG_DATA_HOME/snapotter" DOWNLOADS="$RUN/downloads" EVIDENCE="$RUN/evidence"
export SNAPOTTER_TEST_RUNTIME_VERSION="$RV"
SNAPOTTER_TEST_PUBKEY="$(cat "$OUT/$RV/test-public-key.txt")"
export SNAPOTTER_TEST_PUBKEY
export SNAPOTTER_TEST_SESSION_FILE="$RUN/session.json"
export TAURI_WEBVIEW_AUTOMATION=true
export WD_URL="http://127.0.0.1:$WD_PORT" TAURI_DRIVER WEBKIT_DRIVER WD_PORT
# Hosts with a desktop session export these; under Xvfb they point elsewhere.
unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS

SERVER="" XVFB=""
# shellcheck disable=SC2329 # invoked by the EXIT trap
cleanup() {
  [ -n "$XVFB" ] && kill "$XVFB" 2>/dev/null
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null
  wait 2>/dev/null
}
trap cleanup EXIT

# A private server that drops the first download partway, so the first run
# has to resume (Plan 2's serve-runtime.py --drop-once-after). Its log is the
# evidence: a 200 for the cut transfer, then a 206.
if [ -z "${SNAPOTTER_TEST_RUNTIME_BASE:-}" ]; then
  SERVE_PORT=${SERVE_PORT:-18401}
  python3 -I "$SERVE_RUNTIME" "$OUT" --port "$SERVE_PORT" --bind 127.0.0.1 \
    --drop-once-after "${DROP_AFTER:-500000000}" >>"$EVIDENCE/serve.log" 2>&1 &
  SERVER=$!
  export SNAPOTTER_TEST_RUNTIME_BASE="http://127.0.0.1:$SERVE_PORT"
  export SERVE_LOG="$EVIDENCE/serve.log"
  for _ in $(seq 1 50); do
    curl -sf -o /dev/null "$SNAPOTTER_TEST_RUNTIME_BASE/$RV/runtime-manifest.json" && break
    sleep 0.2
  done
  curl -sf -o /dev/null "$SNAPOTTER_TEST_RUNTIME_BASE/$RV/runtime-manifest.json" || {
    echo "the private runtime server did not start; see $EVIDENCE/serve.log" >&2
    exit 1
  }
fi

# -displayfd picks a free display, so a second run or a real X server can't clash.
Xvfb -displayfd 3 -screen 0 1600x1000x24 -nolisten tcp 3>"$RUN/display" >"$EVIDENCE/xvfb.log" 2>&1 &
XVFB=$!
for _ in $(seq 1 50); do [ -s "$RUN/display" ] && break; sleep 0.1; done
DISPLAY=":$(tr -d '[:space:]' <"$RUN/display")"
export DISPLAY
for _ in $(seq 1 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
xdpyinfo >/dev/null 2>&1 || {
  echo "Xvfb did not start; see $EVIDENCE/xvfb.log" >&2
  exit 1
}

set_gpu() {
  [ -f "$DATA_ROOT/shell.json" ] || return 0
  python3 -I -c 'import json,sys; p=sys.argv[1]; c=json.load(open(p)); c["gpu"]=sys.argv[2]; json.dump(c, open(p,"w"), indent=2)' \
    "$DATA_ROOT/shell.json" "$1"
}

status=0
for phase in "$@"; do
  [ "$phase" = gpu-off ] && set_gpu off
  # Each phase gets its own session bus (the single-instance plugin needs one)
  # and its own tauri-driver; the variables expand in the inner shell.
  # The updater restarts the app, which WebDriver can't follow, so that phase
  # runs without a driver.
  # shellcheck disable=SC2016
  PHASE=$phase dbus-run-session -- bash -c '
    if [ "$PHASE" = updater ]; then
      timeout -k 10 "${PHASE_TIMEOUT:-5400}" node "$REPO/apps/desktop/e2e/linux/updater.mjs"
      exit $?
    fi
    "$TAURI_DRIVER" --port "$WD_PORT" --native-port "$((WD_PORT + 1))" --native-driver "$WEBKIT_DRIVER" \
      >"$EVIDENCE/tauri-driver-$PHASE.log" 2>&1 &
    DRIVER=$!
    ready=0
    for _ in $(seq 1 50); do
      curl -sf --max-time 1 -o /dev/null "$WD_URL/status" && { ready=1; break; }
      sleep 0.2
    done
    if [ "$ready" = 0 ]; then
      echo "tauri-driver did not start on $WD_URL; see $EVIDENCE/tauri-driver-$PHASE.log" >&2
      kill "$DRIVER" 2>/dev/null
      wait "$DRIVER" 2>/dev/null
      exit 1
    fi
    timeout -k 10 "${PHASE_TIMEOUT:-5400}" node "$REPO/apps/desktop/e2e/linux/acceptance.mjs"
    code=$?
    kill "$DRIVER" 2>/dev/null
    wait "$DRIVER" 2>/dev/null
    exit $code' 2>&1 | tee "$EVIDENCE/acceptance-$phase.log"
  [ "${PIPESTATUS[0]}" = 0 ] || status=1
  [ "$phase" = gpu-off ] && set_gpu auto
  cp "$DATA_ROOT/logs/runtime.log" "$EVIDENCE/runtime-$phase.log" 2>/dev/null
  cp "$DATA_ROOT/logs/shell.log" "$EVIDENCE/shell-$phase.log" 2>/dev/null
done

if [ -n "$(ls -A "$DOWNLOADS")" ]; then
  (cd "$DOWNLOADS" && sha256sum -- * >"$EVIDENCE/downloads.sha256")
fi
echo "acceptance $FORMAT: $([ $status = 0 ] && echo ALL PASSED || echo FAILED), evidence in $EVIDENCE"
exit $status
