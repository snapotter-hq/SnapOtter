#!/usr/bin/env bash
# blind.sh <appimage>: setup, one conversion and a relaunch without WebDriver,
# by mouse, keyboard and screenshots. The window sits at 0,0 (no window manager).
set -uo pipefail
APP=$1; export APP R=$HOME/lt/fedora
FX="$HOME/repo/tests/fixtures/image/formats/sample.png"; export FX
mkdir -p "$R"/{xdg-data,xdg-config,xdg-cache,xdg-runtime,evidence}; chmod 700 "$R/xdg-runtime"
export XDG_DATA_HOME=$R/xdg-data XDG_CONFIG_HOME=$R/xdg-config XDG_CACHE_HOME=$R/xdg-cache XDG_RUNTIME_DIR=$R/xdg-runtime
unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY
Xvfb -displayfd 3 -screen 0 1280x840x24 -nolisten tcp 3>"$R/display" >/dev/null 2>&1 & X=$!; trap 'kill $X' EXIT
for _ in $(seq 100); do [ -s "$R/display" ] && break; sleep 0.1; done
DISPLAY=":$(tr -d '[:space:]' <"$R/display")"; export DISPLAY
cat >"$R/steps.sh" <<'I'
L=$XDG_DATA_HOME/snapotter/logs/shell.log rc=0
say() { if [ "$1" = 0 ]; then echo "PASS fedora: $2"; else echo "FAIL fedora: $2"; rc=1; fi; }
shot() { import -window root "$R/evidence/$1.png"; }
upto() { local n=$1; shift; for _ in $(seq "$n"); do "$@" && return 0; sleep 1; done; return 1; }
logged() { grep -qE "$1" "$L" 2>/dev/null; }
count() { grep -cE "$1" "$L" 2>/dev/null || true; }
win() { xdotool search --onlyvisible --class snapotter 2>/dev/null | head -1; }
click() { xdotool mousemove "$1" "$2" sleep 0.3 click 1; }
gone() { ! pgrep -u "$(id -u)" -x snapotter >/dev/null; }
start() { "$APP" "$@" >>"$R/evidence/app.log" 2>&1 & }
quit() { xdotool windowfocus --sync "$(win)" sleep 0.5 key ctrl+q; upto 40 gone; say $? "$1: Ctrl+Q quits"; pgrep -f desktop-linux-init >/dev/null; [ $? = 1 ]; say $? "$1: no runtime left"; }
start; upto 60 logged needs_setup; say $? "the setup card"; sleep 5; shot 1-setup
click 401 471; sleep 1; shot 2-analytics-off; T=$SECONDS; click 450 561; sleep 5; shot 3-downloading
upto 1500 logged 'runtime ready in'; say $? "setup finishes ($((SECONDS - T)) s)"; sleep 8; shot 4-app
start "$FX"; upto 60 logged 'handed 1 opened file'; say $? "a file given to the running app is handed over"; sleep 5; shot 5-opened
touch "$R/stamp"; click 143 501; sleep 1; shot 6-converting
out() { find "$XDG_DATA_HOME/snapotter" -newer "$R/stamp" -type f -size +0 ! -path '*/logs/*' ! -path '*postgres*' ! -path '*redis*' -exec file {} + 2>/dev/null | grep -iE 'image data|web/p|jpeg|png' >"$R/evidence/outputs.txt"; [ "$(wc -l <"$R/evidence/outputs.txt")" -ge 2 ]; } # the upload and the result
upto 60 out; say $? "Convert writes an image"; sed "s|$XDG_DATA_HOME||" "$R/evidence/outputs.txt" | head; sleep 3; shot 7-converted
quit first
n=$(count 'runtime ready in'); start; again() { [ "$(count 'runtime ready in')" -gt "$n" ]; }
upto 90 again; say $? "it starts again: $(grep -oE 'runtime ready in [0-9]+ ms' "$L" | tail -1)"; sleep 6; shot 8-relaunched
quit relaunch
tail -40 "$L"; cp "$L" "$R/evidence/"; exit $rc
I
dbus-run-session -- bash "$R/steps.sh"
