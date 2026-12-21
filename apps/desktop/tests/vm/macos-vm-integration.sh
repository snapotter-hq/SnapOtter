#!/usr/bin/env bash
# Headless checks of the macOS VM backend through vmctl: the app's own boot and
# stop code, plus the guest's test-only control commands. No UI.
#   macos-vm-integration.sh <vmctl> <sidecar dir> <artifact dir> <evidence dir>
# Build vmctl with: cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features vmctl-cli --bin vmctl
# The sidecar dir holds plain-named vfkit and gvproxy. REPO points at a checkout
# with tests/fixtures and apps/desktop/tests (default: this script's repo).
# Refuses to touch an existing VM folder unless FRESH=1.
set -uo pipefail
VMCTL=$1 SIDECARS=$2 ART=$3 EV=$4
REPO=${REPO:-$(cd "$(dirname "$0")/../../../.." && pwd)}
API_PY=$REPO/apps/desktop/tests/smoke/smoke_api.py
FIX=$REPO/tests/fixtures
export SNAPOTTER_TEST_SIDECAR_DIR=$SIDECARS
PORT=18351
FAILED=0
mkdir -p "$EV"
exec > >(tee -a "$EV/integration.log") 2>&1

# verdict <exit status> <pass text> <fail text>, after a command run on its own line.
verdict() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $3"; FAILED=1; fi; }
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; FAILED=1; fi; }
has() { if grep -qF -- "$3" <<<"$2"; then echo "PASS $1"; else echo "FAIL $1 (no '$3')"; FAILED=1; fi; }
matches() { if grep -qE -- "$3" <<<"$2"; then echo "PASS $1"; else echo "FAIL $1 (no match for '$3')"; FAILED=1; fi; }
lacks() { if grep -qF -- "$3" <<<"$2"; then echo "FAIL $1 (found '$3')"; FAILED=1; else echo "PASS $1"; fi; }
note() { echo "NOTE $*"; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }
now_ms() { python3 -c 'import time; print(int(time.time() * 1000))'; }
vz_count() { pgrep -f com.apple.Virtualization.VirtualMachine | wc -l | tr -d ' '; }
paths=$("$VMCTL" paths)
ROOT=$(sed -n 's/^root=//p' <<<"$paths")
RUN=$(sed -n 's/^run=//p' <<<"$paths")
CONSOLE=$(sed -n 's/^console=//p' <<<"$paths")
CONSOLE_PREV=$(sed -n 's/^console_prev=//p' <<<"$paths")
SESSION=$RUN/vmctl-session.json
# Snapshot ps first so the filter's own arguments can't match.
procs() { ps -axww -o pid=,args=; }
pid_of() {
  local snap
  snap=$(procs)
  awk -v s="$1" 'index($0, s) { print $1; exit }' <<<"$snap"
}
count_of() {
  local snap
  snap=$(procs)
  awk -v s="$1" 'index($0, s) { n++ } END { print n + 0 }' <<<"$snap"
}
token() { python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["token"])' "$SESSION"; }
seconds_of() { sed -n 's/.* after \([0-9.]*\) s.*/\1/p' <<<"$1"; }
le() { awk -v a="$1" -v b="$2" 'BEGIN { exit !(a <= b) }'; }
boot() { "$VMCTL" boot "$RV" --port "$PORT" "$@" | tee -a "$EV/timings.txt"; }

if [ -e "$ROOT" ]; then
  if [ "${FRESH:-0}" = 1 ]; then
    case $ROOT in
      */SnapOtter/vm) "$VMCTL" stop; rm -rf "$ROOT" ;;
      *) echo "refusing to delete $ROOT"; exit 2 ;;
    esac
  else
    echo "$ROOT exists; rerun with FRESH=1 to start from scratch"; exit 2
  fi
fi
lsof -nP -iTCP:"$PORT" -sTCP:LISTEN > /dev/null 2>&1 && { echo "port $PORT is busy"; exit 2; }
RV=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["runtime_version"])' "$ART/runtime-manifest.json")
echo "== $(hostname -s) $(sw_vers -productVersion) $(sysctl -n hw.memsize) bytes, runtime $RV, $(date -u +%FT%TZ)"

echo "== install"
"$VMCTL" install "$ART" | tee -a "$EV/timings.txt"
check "the rootfs is read-only on the Mac" "$(stat -f %Lp "$ROOT/runtimes/$RV/rootfs.img")" 444
note "rootfs allocated: $(du -k "$ROOT/runtimes/$RV/rootfs.img" | cut -f1) KiB of $(stat -f %z "$ROOT/runtimes/$RV/rootfs.img") bytes"

echo "== cold boot, 8192 MiB"
base=$(vz_count)
boot --memory-mib 8192 || { echo "FAIL cold boot"; exit 1; }
check "one new Virtualization.framework process" "$(( $(vz_count) - base ))" 1
TOK=$(token)
console=$(cat "$CONSOLE")
has "vm-init formatted the new data disk" "$console" "vm-init: formatting"
has "the launch env came from its disk" "$console" "vm-init: launch env:"
has "swap is on its own disk" "$console" "vm-init: swap on /dev/"
lacks "no fatal vm-init line" "$console" "FATAL"
lacks "Redis keeps its client limit" "$console" "maxclients has been reduced"
check "data.img is 256 GiB apparent" "$(stat -f %z "$ROOT/data.img")" 274877906944
check "swap.img is 2 GiB apparent" "$(stat -f %z "$ROOT/swap.img")" 2147483648

echo "== the guard, through the forward (spec 3.2)"
check "health answers without a token" "$(code "http://127.0.0.1:$PORT/api/v1/health")" 200
check "a foreign Host is refused" "$(code -H "Host: evil.example:$PORT" "http://127.0.0.1:$PORT/api/v1/health")" 403
check "the API refuses a request without the token" "$(code "http://127.0.0.1:$PORT/api/v1/settings")" 401
# The session exchange answers with an HTML page on the runtime's own origin
# that sets the cookie and redirects with location.replace("/") to / (a 302 from the bundled
# page's origin lost the SameSite=Strict cookie in WebKitGTK).
check "the session exchange sets the cookie and redirects" "$(code "http://127.0.0.1:$PORT/__desktop/session?t=$TOK")" 200
has "the session page replaces the location to /" "$(curl -s "http://127.0.0.1:$PORT/__desktop/session?t=$TOK")" 'location.replace("/")'
check "a wrong session token is refused" "$(code "http://127.0.0.1:$PORT/__desktop/session?t=nope")" 403
check "the cookie opens the API" "$(code -b "snapotter-desktop=$TOK" "http://127.0.0.1:$PORT/api/v1/settings")" 200
LAN=$(ipconfig getifaddr en0 2> /dev/null || true)
[ -n "$LAN" ] && check "nothing answers on the LAN address" "$(code "http://$LAN:$PORT/api/v1/health")" 000

echo "== what listens on the Mac"
GV=$(pid_of "$RUN/gvproxy.pid")
VF=$(pid_of "$RUN/vfkit.pid")
check "gvproxy listens only on the forward" "$(lsof -nP -a -p "$GV" -iTCP -sTCP:LISTEN | awk 'NR > 1 { print $9 }' | sort -u | tr '\n' ' ')" "127.0.0.1:$PORT "
check "vfkit listens on no TCP port" "$(lsof -nP -a -p "$VF" -iTCP -sTCP:LISTEN | awk 'NR > 1' | wc -l | tr -d ' ')" 0
check "the run folder is private" "$(stat -f %Lp "$RUN")" 700
check "the gvproxy token file is 0600" "$(stat -f %Lp "$RUN/gvproxy.token")" 600
check "the env disk is 0600" "$(stat -f %Lp "$RUN/env.img")" 600

echo "== the token stays off command lines and out of logs"
lacks "no process argument holds the token" "$(ps -axww -o args=)" "$TOK"
lacks "vfkit's arguments hold no launch variables" "$(ps -o args= -p "$VF")" "SNAPOTTER_"
lacks "no log holds the token" "$(cat "$ROOT"/logs/* "$CONSOLE" 2> /dev/null)" "$TOK"

echo "== inside the guest"
net=$("$VMCTL" cmd net)
echo "$net"
has "gvproxy's API answers the guest 401" "$net" "gateway-api 401"
has "the guest can't reach the Mac's loopback" "$net" "host-loopback unreachable"
matches "DNS works through gvproxy" "$net" "dns huggingface.co [0-9]"
diag=$("$VMCTL" cmd diag)
echo "$diag" > "$EV/diag-cold.txt"
dev_of() { sed -n "s#^/sys/block/\(vd[a-z]*\)/serial:$1\$#\1#p" <<<"$diag"; }
R=$(dev_of snapotter-root) D=$(dev_of snapotter-data) S=$(dev_of snapotter-swap)
has "the root is the snapotter-root disk, read-only" "$diag" "/dev/$R / ext4 ro"
# A whole line: diag echoes each command, and the touch command's text holds the words.
check "the root can't be written" "$(grep -cx 'ROOT WRITABLE' <<<"$diag")" 0
has "/data is the snapotter-data disk, with discard" "$diag" "/dev/$D /data ext4 rw"
matches "/data is mounted with discard" "$diag" "/dev/$D /data ext4 [^ ]*discard"
has "/tmp is on the data disk" "$diag" "/dev/$D /tmp ext4"
matches "swap is the snapotter-swap disk" "$diag" "/dev/$S +partition"
lacks "no swap file in /data" "$diag" ".swapfile"
matches "PID 1 may open 1048576 files" "$diag" "Max open files +1048576"
has "cgroup2 has the memory controller" "$diag" "memory"
has "Time Machine skips the VM folder" "$(tmutil isexcluded "$ROOT")" "[Excluded]"

echo "== tools"
python3 -I "$API_PY" run "$SESSION" image/resize '{"width":64}' "$EV/resized.png" "$FIX/image/formats/sample.png" | tee "$EV/resize.json"
URL=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["downloadUrl"])' "$EV/resize.json")
SHA=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["sha256"])' "$EV/resize.json")
check "the resized file is a PNG" "$(head -c 8 "$EV/resized.png" | xxd -p)" 89504e470d0a1a0a

echo "== clock"
r=$("$VMCTL" cmd settime $(( $(now_ms) + 5000 )))
d=$(sed -n 's/^ok drift_ms=\(-*[0-9]*\)$/\1/p' <<<"$r")
le $(( d > 5000 ? d - 5000 : 5000 - d )) 1000
verdict $? "settime moved the clock 5 s ($r)" "settime ($r)"
r=$("$VMCTL" cmd settime "$(now_ms)")
d=$(sed -n 's/^ok drift_ms=\(-*[0-9]*\)$/\1/p' <<<"$r")
le $(( d < -5000 ? -5000 - d : d + 5000 )) 1000
verdict $? "settime put it back ($r)" "settime back ($r)"

echo "== discard (decision 12; a NOTE, not a gate: the docs follow the result)"
before=$(du -k "$ROOT/data.img" | cut -f1)
"$VMCTL" cmd fill 2048
filled=$(du -k "$ROOT/data.img" | cut -f1)
"$VMCTL" cmd unfill
after=$filled
for _ in $(seq 1 60); do
  after=$(du -k "$ROOT/data.img" | cut -f1)
  [ "$after" -lt $(( filled - 1572864 )) ] && break
  sleep 0.5
done
note "data.img KiB: before $before, filled $filled, after unfill $after"
if [ "$after" -lt $(( filled - 1572864 )) ]; then note "discard gives space back to the Mac"; else note "discard does NOT give space back"; fi

echo "== clean stop"
out=$("$VMCTL" stop)
echo "$out" | tee -a "$EV/timings.txt"
has "the stop was clean (vsock)" "$out" "Clean"
secs=$(seconds_of "$out")
le "$secs" 15
verdict $? "stopped within 15 s" "stop took $secs s"
check "no vfkit or gvproxy left" "$(pid_of "$RUN/vfkit.pid")$(pid_of "$RUN/gvproxy.pid")" ""
check "our VZ process is gone" "$(vz_count)" "$base"
check "the env disk went with the VM" "$([ -e "$RUN/env.img" ] && echo present || echo gone)" gone
console=$(cat "$CONSOLE")
has "Postgres shut down cleanly" "$console" "database system is shut down"
has "the guest powered off" "$console" "reboot: Power down"

echo "== warm boot"
boot --memory-mib 8192 || { echo "FAIL warm boot"; exit 1; }
console=$(cat "$CONSOLE")
has "Postgres starts from a clean shutdown" "$console" "database system was shut down at"
lacks "no second format" "$console" "vm-init: formatting"
python3 -I "$API_PY" get "$SESSION" "$URL" "$EV/resized-again.png" > "$EV/persist.json"
check "an output from the last launch still downloads, unchanged" "$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["sha256"])' "$EV/persist.json")" "$SHA"

echo "== a crashed shell's VM is stopped cleanly at the next launch"
boot --memory-mib 8192 || { echo "FAIL boot over a running VM"; exit 1; }
backend=$(cat "$ROOT/logs/backend.log")
matches "the stale vfkit got a clean stop" "$backend" "stopped a stale vfkit .*Clean"
has "the stale VM's guest powered off" "$(cat "$CONSOLE_PREV")" "reboot: Power down"
check "exactly one vfkit for this folder" "$(count_of "$RUN/vfkit.pid")" 1
"$VMCTL" stop > /dev/null

echo "== 4608 MiB with the stop ignored: memory gate, best OCR, HardStop"
boot --memory-mib 4608 --ignore-stop || { echo "FAIL small boot"; exit 1; }
feat=$(curl -s -b "snapotter-desktop=$(token)" "http://127.0.0.1:$PORT/api/v1/features")
eff=$(python3 -c 'import json, sys; print(next(b for b in json.load(sys.stdin)["bundles"] if b["id"] == "ocr")["effectiveMemoryBytes"])' <<<"$feat")
le 4294967296 "$eff"
verdict $? "OCR memory gate sees $eff bytes" "OCR memory gate sees $eff bytes"
check "OCR install starts" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -b "snapotter-desktop=$(token)" "http://127.0.0.1:$PORT/api/v1/admin/features/ocr/install" | sed 's/^202$/200/')" 200
for _ in $(seq 1 180); do
  state=$(curl -s -b "snapotter-desktop=$(token)" "http://127.0.0.1:$PORT/api/v1/features" | python3 -c 'import json, sys; print(next(b for b in json.load(sys.stdin)["bundles"] if b["id"] == "ocr")["status"])')
  case $state in installed | error) break ;; esac
  sleep 5
done
check "the OCR bundle installed" "$state" installed
note "data.img allocated after the OCR install: $(du -k "$ROOT/data.img" | cut -f1) KiB"
python3 -I "$API_PY" run "$SESSION" image/ocr '{"quality":"best"}' "$EV/ocr.txt" "$FIX/image/valid/ocr-clean.png" > "$EV/ocr.json"
has "best OCR reads the fixture" "$(tr '[:upper:]' '[:lower:]' < "$EV/ocr.json")" "quick brown fox"
matches "no OOM kill in the guest" "$("$VMCTL" cmd mem)" "oom_kill=0"
out=$("$VMCTL" stop)
echo "$out" | tee -a "$EV/timings.txt"
has "an ignored stop ends in HardStop" "$out" "HardStop"
secs=$(seconds_of "$out")
le "$secs" 27
verdict $? "HardStop within 27 s" "HardStop took $secs s"

echo "== recovery after HardStop"
boot --memory-mib 4608 || { echo "FAIL recovery boot"; exit 1; }
console=$(cat "$CONSOLE")
matches "Postgres recovered" "$console" "automatic recovery in progress|was interrupted"

echo "== power cut: vfkit killed"
kill -9 "$(pid_of "$RUN/vfkit.pid")"
for _ in $(seq 1 50); do [ -z "$(pid_of "$RUN/vfkit.pid")" ] && break; sleep 0.2; done
boot --memory-mib 8192 || { echo "FAIL boot after a power cut"; exit 1; }
has "the stale gvproxy was cleaned up" "$(cat "$ROOT/logs/backend.log")" "stopped a stale gvproxy"
check "readyz answers after the power cut" "$(code "http://127.0.0.1:$PORT/api/v1/readyz")" 200
python3 -I "$API_PY" get "$SESSION" "$URL" "$EV/resized-after-cut.png" > /dev/null
verdict $? "the library survived the power cut" "the library lost an output"

"$VMCTL" stop | tee -a "$EV/timings.txt"
cp "$ROOT"/logs/* "$CONSOLE" "$EV/" 2> /dev/null
echo "== done: FAILED=$FAILED"
exit "$FAILED"
