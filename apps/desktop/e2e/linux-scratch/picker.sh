#!/usr/bin/env bash
# picker.sh <app> <data home of run.sh> <evidence>: the native file chooser, with no WebDriver attached.
set -uo pipefail
APP=$1 RUN=$2 EV=$3
export XDG_DATA_HOME="$RUN/xdg-data" XDG_CONFIG_HOME="$RUN/xdg-config" XDG_CACHE_HOME="$RUN/xdg-cache" XDG_RUNTIME_DIR="$RUN/xdg-runtime"
unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS TAURI_WEBVIEW_AUTOMATION
cp "$REPO/tests/fixtures/image/valid/test-200x150.png" /tmp/lt-a.png; cp /tmp/lt-a.png /tmp/lt-b.png
xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- bash -c '
  openbox >/dev/null 2>&1 & "$0" >/dev/null 2>&1 &
  for _ in $(seq 60); do w=$(xdotool search --onlyvisible --name "^SnapOtter$" | tail -1); [ -n "$w" ] && break; sleep 1; done
  sleep 15; before=$(xdotool search --onlyvisible --class snapotter | sort)
  import -window root "$1/picker-1-home.png"
  x=$(xwininfo -id "$w" | awk "/Absolute upper-left X/{print \$NF}"); y=$(xwininfo -id "$w" | awk "/Absolute upper-left Y/{print \$NF}")
  xdotool mousemove --sync $((x + 1093)) $((y + 208)) click 1; sleep 3
  import -window root "$1/picker-2-open.png"
  new=$(comm -13 <(echo "$before") <(xdotool search --onlyvisible --class snapotter | sort) | tail -1); echo "note picker: chooser window ${new:-none} \"$(xdotool getwindowname "$new" 2>/dev/null)\""
  xdotool key ctrl+l; sleep 1; xdotool type --delay 20 /tmp/lt-a.png; sleep 1; import -window root "$1/picker-3-typed.png"; xdotool key Return; sleep 4
  import -window root "$1/picker-4-picked.png"
  xdotool windowfocus --sync "$w" key ctrl+q; for i in $(seq 40); do pgrep -x snapotter >/dev/null || break; sleep 0.5; done
  pgrep -x snapotter >/dev/null && echo "FAIL picker: the app did not quit" || echo "note picker: the app quit"
' "$APP" "$EV"
