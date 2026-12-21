#!/usr/bin/env bash
# W2: the Windows first-run failure paths and the installer's custom path,
# driven over CDP on the windows fleet laptop with a synthetic runtime signed
# by a throwaway key. Nothing here touches the fleet server, the real release
# keys or the laptop's own WSL distros.
#   LABEL=w2 RV=0.0.0-r1 bash apps/desktop/e2e/windows/run-firstrun-failures.sh
# Needs a -Fleet installer at C:\Users\user\snapotter-desktop\$LABEL\SnapOtter-setup.exe
# and test-slot@windows (taken here). The fixture server runs on this Mac and
# reaches the laptop's loopback through an ssh reverse tunnel on port 18401.
set -uo pipefail
: "${LABEL:?set LABEL to the build label}"
export RV=${RV:-0.0.0-r1}
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
cd "$REPO" || exit 1
W=apps/desktop/scripts/windows-fleet.sh
HERE=apps/desktop/e2e/windows
PS=$HERE/ps
BASE='C:\Users\user\snapotter-desktop'
CUSTOM="$BASE\\dir with spaces\\SnapOtter"
APPDATA='$env:LOCALAPPDATA\SnapOtter'
RUNONCE='HKCU\Software\Microsoft\Windows\CurrentVersion\RunOnce'
LOCK=/Users/sidd/Desktop/Personal/Projects/SnapOtter/.claude/scripts/fix-issue/lock.sh
LOCK_OWNER=${LOCK_OWNER:-plan5-win-fail}
lock_wait() {
  if [ -n "${LOCK_PID:-}" ]; then
    "$LOCK" wait test-slot@windows "$LOCK_OWNER" "$LOCK_PID"
  else
    "$LOCK" wait test-slot@windows "$LOCK_OWNER"
  fi
}
lock_release() { "$LOCK" release test-slot@windows "$LOCK_OWNER"; }
export EVIDENCE=${EVIDENCE:-${TMPDIR:-/tmp}/plan5-evidence/fail-$(date +%Y%m%d-%H%M%S)}
mkdir -p "$EVIDENCE"
FIXLOG="$EVIDENCE/fixture.log"
FIXPID=""
TUNNEL=""
FAILED=0

quiet() { grep -av -e 'post-quantum key exchange' -e 'store now, decrypt later' -e 'may need to be upgraded' -e 'openssh.com/pq.html' | LC_ALL=C tr -d '\r'; }
check() {
  if [ "$2" = "$3" ]; then
    printf 'PASS %s\n' "$1"
  else
    printf 'FAIL %s: expected [%s], got [%s]\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
has() {
  if grep -a -F -q -- "$2" <<<"$3"; then
    check "$1" 1 1
  else
    check "$1" 1 0
  fi
}
rsh() { ssh windows "$1" 2>&1 | quiet; }
remote_ps() { rsh "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE\\scripts\\$1; exit \$LASTEXITCODE"; }
state() { remote_ps state.ps1 | grep -a '^{' | head -n 1; }
jqs() { state | python3 -I -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
close_app() { "$W" interactive "$PS/close-app.ps1" --level Highest --timeout 150 2>&1 | quiet | tail -n 1; }
reset_log() { : >"$FIXLOG"; }
log_count() {
  grep -a "\"mode\":\"$1\"" "$FIXLOG" 2>/dev/null | grep -a -c -- "$2" || true
}
downloads_count() { jqs "d['root_downloads']"; }
part_bytes() {
  rsh 'powershell -NoProfile -Command "(Get-ChildItem -Force $env:LOCALAPPDATA\SnapOtter\downloads\*.part -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum"' | tr -d '[:space:]'
}
# Back to a first run with no distro and no app state (the program stays).
reset() {
  close_app >/dev/null
  rsh "Remove-Item -Force $APPDATA\\shell.json, $APPDATA\\shell.lock, $APPDATA\\wsl-setup.json, $APPDATA\\fleet-test-restart-requested -ErrorAction SilentlyContinue; Remove-Item -Recurse -Force $APPDATA\\downloads, $APPDATA\\logs, $APPDATA\\wsl -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force $APPDATA\\downloads | Out-Null; reg delete $RUNONCE /v SnapOtterSetup /f 2>&1 | Out-Null; wsl.exe --terminate SnapOtter 2>&1 | Out-Null; wsl.exe --unregister SnapOtter 2>&1 | Out-Null; Remove-Item -Force $BASE\\session.json -ErrorAction SilentlyContinue" >/dev/null
}
# launch <runtime base URL> [--env K=V]...
launch() {
  local base=$1
  shift
  "$W" interactive "$PS/launch-app.ps1" --no-wait --level Limited --timeout 60 \
    --env "SNAPOTTER_TEST_RUNTIME_BASE=$base" \
    --env "SNAPOTTER_TEST_RUNTIME_VERSION=$RV" \
    --env "SNAPOTTER_TEST_PUBKEY=$PUBKEY" \
    --env "SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT=9222" "$@" 2>&1 | quiet | tail -n 1
}
sim() {
  local out rc
  out=$(node "$HERE/prereq-sim.mjs" "$@" 2>&1)
  rc=$?
  printf '%s\n' "$out" | grep -a '^text ' >>"$EVIDENCE/sim.log"
  printf '%s\n' "$out" | grep -a '^FAIL ' | sed 's/^/     /' >&2
  printf '%s\n' "$out"
  return "$rc"
}
# card <testId> [expected substring...]: wait for the card, check its text.
card() {
  local id=$1
  shift
  local out rc line
  out=$(sim card "$id")
  rc=$?
  check "card $id shows" 0 "$rc"
  line=$(printf '%s\n' "$out" | grep -a '^text ' | tail -n 1)
  for want in "$@"; do
    has "card $id says: $want" "$want" "$line"
  done
}

lock_wait
cleanup() {
  close_app >/dev/null
  [ -n "$TUNNEL" ] && kill "$TUNNEL" 2>/dev/null
  [ -n "$FIXPID" ] && kill "$FIXPID" 2>/dev/null
  rsh "reg delete $RUNONCE /v SnapOtterSetup /f 2>&1 | Out-Null; Remove-Item -Force $APPDATA\\fleet-test-restart-requested -ErrorAction SilentlyContinue" >/dev/null
  rsh "if (Test-Path -LiteralPath '$CUSTOM\\uninstall.exe') { Start-Process -FilePath '$CUSTOM\\uninstall.exe' -ArgumentList '/S' -Wait }; Remove-Item -Recurse -Force '$BASE\\dir with spaces' -ErrorAction SilentlyContinue; \$k = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SnapOtter' -ErrorAction SilentlyContinue; if (\$k -and \$k.InstallLocation -like '*dir with spaces*') { Remove-Item 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SnapOtter' -ErrorAction SilentlyContinue }" >/dev/null
  rsh "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE\\scripts\\run-interactive.ps1 -Cleanup" >/dev/null
  [ "${KEEP_SLOT:-0}" = 1 ] || lock_release
}
trap cleanup EXIT

echo "--- fixture runtime on this Mac (key and archive are throwaway)"
TAURI_CLI=${TAURI_CLI:-$REPO/apps/desktop/node_modules/.bin/tauri}
node "$HERE/make-fixture-runtime.mjs" --out "$EVIDENCE/fixtures" --tauri "$TAURI_CLI" --rv "$RV" \
  >"$EVIDENCE/fixture-build.json" || exit 1
PUBKEY=$(tr -d '\r\n' <"$EVIDENCE/fixtures/test-public-key.txt")
rm -f "$FIXLOG"
node "$HERE/fixture-runtime.mjs" --root "$EVIDENCE/fixtures" --port 18401 \
  --throttle-bytes-per-sec 300000 --log "$FIXLOG" >"$EVIDENCE/fixture.out" 2>&1 &
FIXPID=$!
ssh -N -o ExitOnForwardFailure=yes -R 18401:127.0.0.1:18401 windows >"$EVIDENCE/tunnel.out" 2>&1 &
TUNNEL=$!
FIX_BASE=http://127.0.0.1:18401
OK=0
DEADLINE=$((SECONDS + 30))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  kill -0 "$TUNNEL" 2>/dev/null || break
  [ "$(ssh windows "curl.exe -s -o NUL -w '%{http_code}' $FIX_BASE/good/$RV/runtime-manifest.json" 2>/dev/null | quiet | head -n 1)" = 200 ] && OK=1 && break
  sleep 0.5
done
check "the laptop reaches the fixture runtime through the reverse tunnel" 1 "$OK"
[ "$OK" = 1 ] || exit 1

echo "--- preflight (evidence $EVIDENCE)"
rsh "New-Item -ItemType Directory -Force $BASE\\scripts | Out-Null" >/dev/null
scp -q "$PS"/*.ps1 windows:C:/Users/user/snapotter-desktop/scripts/ 2>&1 | quiet
check "preflight: the laptop's own distros match the baseline" 0 "$(remote_ps check-wsl-untouched.ps1 >/dev/null; echo $?)"
close_app >/dev/null
"$W" interactive "$PS/install.ps1" --timeout 300 -- "$BASE\\$LABEL\\SnapOtter-setup.exe" 2>&1 | quiet
check "the $LABEL installer installed" True "$(jqs "d['exe']")"

echo "--- no network"
reset
reset_log
launch "http://127.0.0.1:9"
card setup-error "The download didn't finish" "Error code: network" "Try again"
check "no download file is left" 0 "$(downloads_count)"
close_app >/dev/null

echo "--- captive portal returning HTML"
reset
reset_log
launch "$FIX_BASE/html"
card setup-error "Your network blocked the download" "proxy" "Wi-Fi" "Error code: network_portal" "Try again"
check "the portal's manifest request was seen" 1 "$(log_count html "\"path\":\"/html/$RV/runtime-manifest.json\"")"
check "no download file is left" 0 "$(downloads_count)"
close_app >/dev/null

echo "--- low disk, with no distro registered yet"
reset
reset_log
launch "$FIX_BASE/lowdisk"
sim start >/dev/null
card setup-error "Not enough disk space" "Free up some space, then try again." "Try again"
check "low disk refused before any artifact request" 0 "$(log_count lowdisk 'snapotter-runtime-')"
check "no download file is left" 0 "$(downloads_count)"
check "the launcher distro was imported into the empty WSL" True "$(jqs "'SnapOtter' in d['distros']")"
check "the launcher distro has no runtime yet" False "$(jqs "'installed=$RV' in d['launcher_status']")"
check "the launcher distro is not running" True "$(jqs "'running=no' in d['launcher_status']")"
close_app >/dev/null

echo "--- corrupt archive once, then retry clean"
reset
reset_log
launch "$FIX_BASE/corrupt-once"
sim start >/dev/null
card setup-error "The download couldn't be verified" "Error code: sha256_mismatch" "Try again"
check "the corrupt part is removed" 0 "$(downloads_count)"
check "one corrupt artifact request" 1 "$(log_count corrupt-once '"behavior":"corrupt"')"
sim click retry >/dev/null
check "retry was clicked" 0 "$?"
card setup-error "Error code: runtime_exited"
check "the retry downloaded the artifact again" 2 "$(log_count corrupt-once 'snapotter-runtime-')"
check "downloads are clean after the retry" 0 "$(downloads_count)"
check "the retry installed a complete runtime" True "$(jqs "'installed=$RV' in d['launcher_status']")"
close_app >/dev/null

echo "--- truncated archive once, then retry clean"
reset
reset_log
launch "$FIX_BASE/truncated-once"
sim start >/dev/null
card setup-error "The download couldn't be verified" "Error code: size_mismatch" "Try again"
check "the truncated part is removed" 0 "$(downloads_count)"
check "one truncated artifact request" 1 "$(log_count truncated-once '"behavior":"truncated"')"
sim click retry >/dev/null
check "retry was clicked" 0 "$?"
card setup-error "Error code: runtime_exited"
check "the retry downloaded the artifact again" 2 "$(log_count truncated-once 'snapotter-runtime-')"
check "downloads are clean after the retry" 0 "$(downloads_count)"
check "the retry installed a complete runtime" True "$(jqs "'installed=$RV' in d['launcher_status']")"
close_app >/dev/null

echo "--- download cut mid-way, resumed inside the same Start"
reset
reset_log
launch "$FIX_BASE/drop-once"
sim start >/dev/null
card setup-error "Error code: runtime_exited"
check "the cut was resumed with a Range request" 1 "$(log_count drop-once '"range":"bytes=1048576-"')"
check "the artifact was fetched in two requests" 2 "$(log_count drop-once 'snapotter-runtime-')"
check "downloads are clean after the install" 0 "$(downloads_count)"
check "the runtime installed" True "$(jqs "'installed=$RV' in d['launcher_status']")"
close_app >/dev/null

echo "--- app closed mid-download, reopened and resumed from the .part"
reset
reset_log
launch "$FIX_BASE/good"
sim start >/dev/null
sim expect-text setup-progress " MB of " >/dev/null
check "the download progress UI shows the live size" 0 "$?"
sim card setup-progress >/dev/null
BYTES=""
DEADLINE=$((SECONDS + 30))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  BYTES=$(part_bytes)
  [ -n "$BYTES" ] && [ "$BYTES" -gt 500000 ] && break
  sleep 0.5
done
check "the .part grew past 500 kB before the close" 1 "$([ -n "$BYTES" ] && [ "$BYTES" -gt 500000 ] && echo 1 || echo 0)"
close_app >/dev/null
LEFT=$(part_bytes)
check "the .part survives the close" 1 "$([ -n "$LEFT" ] && [ "$LEFT" -gt 500000 ] && echo 1 || echo 0)"
CLOSED_CFG=$(rsh "if (Test-Path $APPDATA\\shell.json) { Get-Content $APPDATA\\shell.json }")
CLOSED_RT=$(python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d.get("installed_runtime") or "")' <<<"$CLOSED_CFG" 2>/dev/null || echo "unreadable")
check "the closed run recorded no installed runtime" "" "$CLOSED_RT"
reset_log
launch "$FIX_BASE/good"
sim start >/dev/null
card setup-error "Error code: runtime_exited"
check "the reopened run resumed with a Range request" 1 "$(log_count good '"status":206')"
check "downloads are clean after the resumed install" 0 "$(downloads_count)"
check "the resumed run installed the runtime" True "$(jqs "'installed=$RV' in d['launcher_status']")"
close_app >/dev/null

echo "--- custom install folder with spaces, then clean uninstall"
close_app >/dev/null
"$W" interactive "$PS/uninstall-silent.ps1" --timeout 300 2>&1 | quiet | tail -n 1
check "the default install was removed first" False "$(jqs "d['exe']")"
rsh "wsl.exe --terminate SnapOtter 2>&1 | Out-Null; wsl.exe --unregister SnapOtter 2>&1 | Out-Null; Remove-Item -Recurse -Force $APPDATA, \$env:LOCALAPPDATA\\com.snapotter.desktop -ErrorAction SilentlyContinue" >/dev/null
"$W" interactive "$PS/install-to.ps1" --timeout 300 -- "$BASE\\$LABEL\\SnapOtter-setup.exe" "$CUSTOM" 2>&1 | quiet
check "the custom-folder installer ran clean" 0 "$?"
check "the custom folder holds the program" True "$(remote_ps 'leftovers.ps1 -Root "C:\\Users\\user\\snapotter-desktop\\dir with spaces\\SnapOtter"' | grep -a '^{' | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["exe"])')"
launch_exe() {
  "$W" interactive "$PS/launch-exe.ps1" --no-wait --level Limited --timeout 60 \
    --env "SNAPOTTER_TEST_RUNTIME_BASE=$FIX_BASE/good" \
    --env "SNAPOTTER_TEST_RUNTIME_VERSION=$RV" \
    --env "SNAPOTTER_TEST_PUBKEY=$PUBKEY" \
    --env "SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT=9222" -- "$CUSTOM\\snapotter-desktop.exe" 2>&1 | quiet | tail -n 1
}
launch_exe
check "the app starts from the folder with spaces" 0 "$(sim expect-text setup-start 'Start setup' >/dev/null; echo $?)"
close_app >/dev/null
UN_OUT=$("$W" interactive "$PS/uninstall-ui.ps1" --timeout 300 -- delete "$BASE\\custom-uninstall.png" "$CUSTOM\\uninstall.exe" 2>&1)
UN_RC=$?
printf '%s\n' "$UN_OUT" | quiet | tail -n 1
check "the custom-folder uninstaller finished" 0 "$UN_RC"
LEFT_JSON=""
DEADLINE=$((SECONDS + 30))
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  LEFT_JSON=$(remote_ps leftovers.ps1 | grep -a '^{' | head -n 1)
  if python3 -I -c 'import json,sys; d=json.loads(sys.argv[1]); raise SystemExit(0 if not d["exe"] and not d["root_exists"] and not d["uninstall_key"] else 1)' "$LEFT_JSON" 2>/dev/null; then
    break
  fi
  sleep 0.25
done
check "the program and its folder are gone" False "$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["exe"])' "$LEFT_JSON")"
check "the custom folder itself is gone" False "$(remote_ps 'leftovers.ps1 -Root "C:\\Users\\user\\snapotter-desktop\\dir with spaces\\SnapOtter"' | grep -a '^{' | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["root_exists"])')"
check "the data root is gone" False "$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["root_exists"])' "$LEFT_JSON")"
check "the registry uninstall key is gone" False "$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["uninstall_key"])' "$LEFT_JSON")"
check "the Start menu shortcut is gone" False "$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["shortcut"])' "$LEFT_JSON")"
check "the WebView2 data is gone" False "$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["webview_data"])' "$LEFT_JSON")"
check "no SnapOtter distro is left" False "$(python3 -I -c 'import json,sys; print("SnapOtter" in json.loads(sys.argv[1])["distros"])' "$LEFT_JSON")"
rsh "Remove-Item -Recurse -Force \"$BASE\\dir with spaces\" -ErrorAction SilentlyContinue" >/dev/null

echo "--- after"
check "after: the laptop's own distros match the baseline" 0 "$(remote_ps check-wsl-untouched.ps1 >/dev/null; echo $?)"
echo "evidence: $EVIDENCE"
echo "run-firstrun-failures: $([ "$FAILED" = 0 ] && echo "ALL PASSED" || echo "$FAILED FAILED")"
exit $((FAILED > 0))
