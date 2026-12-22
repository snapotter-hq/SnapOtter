#!/usr/bin/env bash
# Runs the macOS acceptance phases on this Mac (Plan 4 Tasks 17 to 19), the
# Mac counterpart of apps/desktop/e2e/linux/run-acceptance.sh. Real input goes
# through System Events, so the app that runs this script needs the grants
# --preflight lists. Run it from a logged-in GUI session's terminal, or over
# ssh when the console user is the same user.
#
#   run-acceptance.sh --preflight
#   run-acceptance.sh <phase>...
# phases, in the order a run uses them (GUI = needs the grants):
#   install    the fleet .dmg into /Applications (DMG=...), signature, helpers
#   launch     start, fleet marker in the log, no download before Start, SIGTERM
#   setup      first run with no click (after launch), kept results; use it in
#              place of smoke and first where no GUI grant can be had
#   smoke      GUI: the setup card, the fleet title, Cmd+Q, nothing left
#   first      GUI: analytics off, Start, cut-and-resumed download, Host/token,
#              ACL, a real upload and download, a ZIP, PDF and video, Cmd+Q
#   relaunch   warm boot, every kept result unchanged (sha256), SIGTERM
#   crash      a killed shell's VM is stopped cleanly by the next launch
#   applequit  the Apple event quit (Dock > Quit) stops and powers off the VM
#   ocr        best OCR (pair with MEMORY_MIB=4608 for the 8 GB Mac case)
#   updater    tampered, foreign, relabelled, older and cut updates refused, then
#              a real update to UPDATE_FIXTURE's version; needs no grants
#   uninstall  the app removed, nothing running, data left as the spec says
#
# Environment:
#   RV            runtime version (0.0.0-r3)
#   RUNTIMES      folder holding <RV>/runtime-manifest.json (~/snapotter-p4/runtime)
#   DMG           the --fleet .dmg, for install
#   UPDATE_FIXTURE folder from update-fixture.mjs, for updater
#   EV            evidence folder (~/snapotter-p4/evidence/accept-<host>-<time>)
#   LABELS        labels.env from labels.sh (needed for the GUI phases)
#   FRESH=1       wipe SnapOtter's data, WebKit and cache folders first
#   KEEP_DATA=1   with uninstall: leave the data folder
#   MEMORY_MIB    cap the VM's memory (the 8 GB Mac case)
#   DROP_AFTER    bytes before the server cuts the first transfer (500000000; 0 = never)
#   SERVE_RUNTIME Plan 2's serve-runtime.py ($REPO/docker/desktop/serve-runtime.py)
#   SMOKE_API     Task 13's tool runner ($REPO/apps/desktop/tests/smoke/smoke_api.py)
#   SERVE_PORT    the loopback runtime server's port (18402)
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
RV=${RV:-0.0.0-r3}
RUNTIMES=${RUNTIMES:-$HOME/snapotter-p4/runtime}
SERVE_RUNTIME=${SERVE_RUNTIME:-$REPO/docker/desktop/serve-runtime.py}
SMOKE_API=${SMOKE_API:-$REPO/apps/desktop/tests/smoke/smoke_api.py}
SERVE_PORT=${SERVE_PORT:-18402}
APP_ID=com.snapotter.desktop
APP=/Applications/SnapOtter.app
DATA_ROOT="$HOME/Library/Application Support/SnapOtter"

# Runs a command, killing it after $1 seconds, so a pending permission prompt
# can't hang the preflight. macOS has no timeout(1); perl's alarm survives exec.
with_timeout() {
  local secs=$1
  shift
  perl -e 'alarm shift; exec @ARGV or exit 127' "$secs" "$@"
}

# The .app TCC charges for this script: the nearest ancestor inside a bundle.
host_app() {
  local pid=$$ exe
  while [ "$pid" -gt 1 ]; do
    exe=$(ps -o comm= -p "$pid" 2>/dev/null)
    case $exe in
    *.app/Contents/*)
      echo "${exe%%.app/Contents/*}.app" | sed 's|.*/||'
      return
      ;;
    */sshd-session | */sshd | sshd*)
      echo "sshd-keygen-wrapper"
      return
      ;;
    esac
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
    [ -n "$pid" ] || break
  done
  echo "the terminal app running this script"
}

automation_meaning() {
  case $1 in
  0) echo granted ;;
  -1743) echo "denied" ;;
  -1744) echo "not asked yet" ;;
  -600) echo "the target isn't running" ;;
  *) echo "unknown ($1)" ;;
  esac
}

# The VM run dirs this data root can use (layout.rs): vm/run, then
# snapotter-<key> in the per-user temp dir, then /tmp/snapotter-<uid>-<key>,
# where key is the first 12 hex of sha256(canonical data root).
run_dirs() {
  local key
  key=$(python3 -I -c '
import hashlib, os, sys
p = sys.argv[1]
tail = []
while not os.path.exists(p) and os.path.dirname(p) != p:
    tail.insert(0, os.path.basename(p))
    p = os.path.dirname(p)
print(hashlib.sha256(os.path.join(os.path.realpath(p), *tail).encode()).hexdigest()[:12])
' "$DATA_ROOT")
  echo "$(getconf DARWIN_USER_TEMP_DIR)snapotter-$key"
  echo "/tmp/snapotter-$(id -u)-$key"
}

GUI=0
preflight() {
  local missing=0 t host grants ax se finder
  host=$(host_app)
  echo "== preflight on $(hostname -s), macOS $(sw_vers -productVersion), as $(id -un), host app: $host"
  if [ "$host" = sshd-keygen-wrapper ]; then
    echo "note: over ssh, macOS charges the grants to /usr/libexec/sshd-keygen-wrapper; in System Settings press +, then Cmd+Shift+G and type that path"
  fi
  [ "$(uname -m)" = arm64 ] || {
    echo "missing: Apple Silicon (this is $(uname -m))"
    missing=1
  }
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ] || {
    echo "missing: macOS 14 or later"
    missing=1
  }
  for t in python3 curl hdiutil ditto codesign lsof tmutil osascript perl pgrep; do
    command -v "$t" >/dev/null 2>&1 || {
      echo "missing: $t"
      missing=1
    }
  done
  for f in "$RUNTIMES/$RV/runtime-manifest.json" "$RUNTIMES/$RV/test-public-key.txt" "$SERVE_RUNTIME" "$SMOKE_API"; do
    [ -f "$f" ] || {
      echo "missing: $f"
      missing=1
    }
  done
  [ -d "$REPO/tests/fixtures/image" ] || {
    echo "missing: $REPO/tests/fixtures"
    missing=1
  }
  if lsof -nP -iTCP:"$SERVE_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "missing: a free port $SERVE_PORT for the runtime server (set SERVE_PORT)"
    missing=1
  fi
  if with_timeout 10 ls "$HOME/Downloads" >/dev/null 2>&1; then
    echo "ok: $host can read ~/Downloads"
  else
    echo "missing: $host can't read ~/Downloads (Privacy & Security > Files and Folders, or a pending prompt)"
    missing=1
  fi

  # The GUI grants. Nothing here asks: ax.js grants never prompts.
  local gui=1
  if [ "$(stat -f %Su /dev/console)" != "$(id -un)" ]; then
    echo "missing GUI: $(id -un) isn't the logged-in console user ($(stat -f %Su /dev/console)); log in at the Mac"
    gui=0
  fi
  pgrep -x "System Events" >/dev/null || open -g -b com.apple.systemevents
  for _ in $(seq 1 20); do pgrep -x "System Events" >/dev/null && break; sleep 0.25; done
  grants=$(with_timeout 20 osascript -l JavaScript "$HERE/ax.js" grants 2>&1)
  ax=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["accessibility"])' "$grants" 2>/dev/null)
  se=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["systemEvents"])' "$grants" 2>/dev/null)
  finder=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["finder"])' "$grants" 2>/dev/null)
  if [ -z "$ax" ]; then
    echo "missing GUI: couldn't read the grants: $grants"
    gui=0
  else
    if [ "$ax" = True ]; then
      echo "ok: Accessibility for $host"
    else
      echo "missing GUI: Accessibility for $host (System Settings > Privacy & Security > Accessibility: add and switch on $host)"
      gui=0
    fi
    if [ "$se" = 0 ]; then
      echo "ok: Automation of System Events for $host"
    else
      echo "missing GUI: Automation of System Events for $host: $(automation_meaning "$se") (System Settings > Privacy & Security > Automation > $host: switch on System Events; if it isn't listed, run: osascript -e 'tell application \"System Events\" to get name of first process' and click OK)"
      gui=0
    fi
    if [ "$finder" = 0 ]; then
      echo "ok: Automation of Finder for $host (build-macos.sh lays out the .dmg with it)"
    else
      echo "note: Automation of Finder for $host: $(automation_meaning "$finder"); only build-macos.sh needs it, and CI=true skips the layout (System Settings > Privacy & Security > Automation > $host: switch on Finder)"
    fi
  fi
  [ -n "${LABELS:-}" ] && [ -f "$LABELS" ] || {
    echo "missing GUI: LABELS=<file from labels.sh>"
    gui=0
  }
  if [ "$gui" = 1 ]; then
    GUI=1
    echo "GUI scripting: ready"
  else
    echo "GUI scripting: not ready; the smoke and first phases will be skipped"
  fi
  return $missing
}

if [ "${1:-}" = --preflight ]; then
  preflight
  exit $?
fi
[ $# -gt 0 ] || {
  echo "name at least one phase (see the header)" >&2
  exit 2
}
preflight || exit 2

EV=${EV:-$HOME/snapotter-p4/evidence/accept-$(hostname -s)-$(date +%Y%m%d-%H%M)}
mkdir -p "$EV"
# shellcheck source=/dev/null
[ "$GUI" = 1 ] && . "$LABELS"
export LABEL_ANALYTICS LABEL_START LABEL_SEARCH LABEL_UPLOAD LABEL_DOWNLOAD LABEL_TOOL LABEL_SUBMIT LABEL_ZIP LABEL_CLEAR
export APP APP_ID REPO GUI SMOKE_API SERVE_RUNTIME DATA_ROOT EVIDENCE="$EV"
export DMG=${DMG:-} UPDATE_FIXTURE=${UPDATE_FIXTURE:-} MEMORY_MIB=${MEMORY_MIB:-}
export SNAPOTTER_TEST_RUNTIME_VERSION="$RV"
SNAPOTTER_TEST_PUBKEY="$(cat "$RUNTIMES/$RV/test-public-key.txt")"
export SNAPOTTER_TEST_PUBKEY
export SNAPOTTER_TEST_SESSION_FILE="$EV/session.json"
export SNAPOTTER_TEST_RUNTIME_BASE="http://127.0.0.1:$SERVE_PORT"
export SERVE_LOG="$EV/serve.log"

if [ "${FRESH:-0}" = 1 ]; then
  if pgrep -f "$APP/Contents/MacOS/" >/dev/null; then
    echo "SnapOtter or its VM is running; quit it before FRESH=1" >&2
    exit 2
  fi
  exe=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist" 2>/dev/null || echo snapotter-desktop)
  rm -rf "$DATA_ROOT" "$HOME/Library/WebKit/$APP_ID" "$HOME/Library/WebKit/$exe" \
    "$HOME/Library/Caches/$APP_ID" "$HOME/Library/Caches/$exe"
  run_dirs | while IFS= read -r d; do rm -rf "$d"; done
  echo "FRESH: wiped SnapOtter's data, WebKit and cache folders"
fi

SERVER=""
# shellcheck disable=SC2329 # invoked by the EXIT trap
cleanup() {
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null
  wait 2>/dev/null
}
trap cleanup EXIT

# The runtime server on loopback: the guest never sees it and macOS asks no
# Local Network question. It cuts the first transfer once, so the first run
# has to resume.
DROP_AFTER=${DROP_AFTER:-500000000}
drop=()
if [ "$DROP_AFTER" != 0 ]; then
  drop=(--drop-once-after "$DROP_AFTER")
  export DROP_AFTER
else
  unset DROP_AFTER
fi
python3 -I "$SERVE_RUNTIME" "$RUNTIMES" --bind 127.0.0.1 --port "$SERVE_PORT" ${drop[@]+"${drop[@]}"} >>"$SERVE_LOG" 2>&1 &
SERVER=$!
for _ in $(seq 1 50); do
  curl -sf -o /dev/null "$SNAPOTTER_TEST_RUNTIME_BASE/$RV/runtime-manifest.json" && break
  sleep 0.2
done
curl -sf -o /dev/null "$SNAPOTTER_TEST_RUNTIME_BASE/$RV/runtime-manifest.json" || {
  echo "the runtime server did not start; see $SERVE_LOG" >&2
  exit 1
}

status=0
skipped=""
for phase in "$@"; do
  PHASE=$phase python3 -I "$HERE/acceptance.py" 2>&1 | tee "$EV/acceptance-$phase.log"
  case "${PIPESTATUS[0]}" in
  0) ;;
  3) skipped="$skipped $phase" ;;
  *) status=1 ;;
  esac
  cp "$DATA_ROOT/logs/runtime.log" "$EV/runtime-$phase.log" 2>/dev/null
  cp "$DATA_ROOT/logs/shell.log" "$EV/shell-$phase.log" 2>/dev/null
  cp "$DATA_ROOT/vm/logs/backend.log" "$EV/backend-$phase.log" 2>/dev/null
done
if [ "${KEEP_DATA:-0}" != 1 ] && [[ " $* " == *" uninstall "* ]] && [ $status = 0 ]; then
  cp -R "$DATA_ROOT/vm/logs" "$EV/vm-logs" 2>/dev/null
  rm -rf "$DATA_ROOT"
  run_dirs | while IFS= read -r d; do rm -rf "$d"; done
  echo "removed $DATA_ROOT after uninstall (KEEP_DATA=1 keeps it)"
fi
[ -n "$skipped" ] && echo "skipped (no GUI scripting):$skipped"
echo "acceptance macOS: $([ $status = 0 ] && echo ALL PASSED || echo FAILED), evidence in $EV"
exit $status
