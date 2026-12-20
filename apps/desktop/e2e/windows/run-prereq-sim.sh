#!/usr/bin/env bash
# Plan 5 W18: every Windows prerequisite card on the windows fleet laptop,
# without touching its real WSL.
#   RV=0.0.0-r5 LABEL=w14 bash apps/desktop/e2e/windows/run-prereq-sim.sh
# Needs a -Fleet installer at C:\Users\user\snapotter-desktop\$LABEL\SnapOtter-setup.exe,
# Plan 2's server on ubuntu_gpu:18400 serving $RV, and test-slot@windows
# (taken here).
#
# The fleet-test hooks (backend/windows/test_hooks.rs) do the faking: a
# prerequisite file stands in for the host probe, a fake boot id stands in
# for a restart, "Install WSL" goes through the real ShellExecuteExW "runas"
# but starts the app's own stub, "Restart now" and `wsl --shutdown` write
# markers, and the memory change goes to a copy of .wslconfig. The app runs
# elevated (--level Highest) so "runas" needs no UAC prompt. The RunOnce
# value is real; it's removed again on exit.
#
# KEEP_INSTALLED=1 skips the uninstall at the end.
# FIXTURE=1 serves a locally signed synthetic runtime from this Mac through
# an ssh reverse tunnel instead of the fleet server, so the cards and the
# post-reboot resume can run without ubuntu_gpu. RUNTIME_BASE and
# TEST_PUBKEY_FILE override the server and its test key for any other host.
set -uo pipefail
if [ "${FIXTURE:-0}" = 1 ]; then
  export RV=${RV:-0.0.0-r1}
else
  : "${RV:?set RV to the fleet runtime version}"
  export RV
fi
: "${LABEL:?set LABEL to the build label}"
RUNTIME_BASE=${RUNTIME_BASE:-http://192.168.0.248:18400}
FIXTURE_PID=""
FIXTURE_TUNNEL=""
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
cd "$REPO" || exit 1
W=apps/desktop/scripts/windows-fleet.sh
HERE=apps/desktop/e2e/windows
PS=$HERE/ps
BASE='C:\Users\user\snapotter-desktop'
SIM="$BASE\\sim"
SIM_SCP=C:/Users/user/snapotter-desktop/sim
APPDATA='$env:LOCALAPPDATA\SnapOtter'
RUNONCE='HKCU\Software\Microsoft\Windows\CurrentVersion\RunOnce'
LOCK=/Users/sidd/Desktop/Personal/Projects/SnapOtter/.claude/scripts/fix-issue/lock.sh
LOCK_OWNER=${LOCK_OWNER:-plan5-w18}
# When another script already holds the slot, pass its owner and PID so
# lock.sh treats this run as re-entrant instead of waiting on itself.
lock_wait() {
  if [ -n "${LOCK_PID:-}" ]; then
    "$LOCK" wait test-slot@windows "$LOCK_OWNER" "$LOCK_PID"
  else
    "$LOCK" wait test-slot@windows "$LOCK_OWNER"
  fi
}
lock_release() { "$LOCK" release test-slot@windows "$LOCK_OWNER"; }
export EVIDENCE=${EVIDENCE:-${TMPDIR:-/tmp}/plan5-evidence/sim-$(date +%Y%m%d-%H%M%S)}
mkdir -p "$EVIDENCE"
FAILED=0
SCRATCH=$(mktemp -d)

quiet() { grep -av -e 'post-quantum key exchange' -e 'store now, decrypt later' -e 'may need to be upgraded' -e 'openssh.com/pq.html' | LC_ALL=C tr -d '\r'; }
check() {
  if [ "$2" = "$3" ]; then
    printf 'PASS %s\n' "$1"
  else
    printf 'FAIL %s: expected [%s], got [%s]\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
rsh() { ssh windows "$1" 2>&1 | quiet; }
remote_ps() { rsh "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE\\scripts\\$1; exit \$LASTEXITCODE"; }
state() { remote_ps state.ps1 | grep -a '^{' | head -n 1; }
jqs() { state | python3 -I -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
sim() {
  local out rc
  out=$(node "$HERE/prereq-sim.mjs" "$@" 2>&1)
  rc=$?
  printf '%s\n' "$out" | grep -a -e '^text ' -e '^FAIL ' >>"$EVIDENCE/sim.log"
  printf '%s\n' "$out" | grep -a '^FAIL ' | sed 's/^/     /'
  check "sim $*" 0 "$rc"
  return "$rc"
}
fake() {
  printf '%s' "$1" >"$SCRATCH/prereq.json"
  scp -q "$SCRATCH/prereq.json" "windows:$SIM_SCP/prereq.json" 2>&1 | quiet
}
fake_field() { rsh "Get-Content $SIM\\prereq.json" | python3 -I -c "import json,sys; print(json.load(sys.stdin).get('$1'))"; }
close_app() { "$W" interactive "$PS/close-app.ps1" --level Highest --timeout 150 2>&1 | quiet | tail -n 1; }
hash_wslconfig() { rsh '(Get-FileHash $env:USERPROFILE\.wslconfig).Hash'; }
# Back to a first run: no setup state, no shell config, no markers, no
# RunOnce value, and (with "distro") no SnapOtter distro.
reset() {
  close_app >/dev/null
  rsh "Remove-Item -Force $APPDATA\\wsl-setup.json, $APPDATA\\shell.json, $APPDATA\\fleet-test-restart-requested -ErrorAction SilentlyContinue; reg delete $RUNONCE /v SnapOtterSetup /f 2>&1 | Out-Null; Remove-Item -Recurse -Force $SIM -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force $SIM | Out-Null" >/dev/null
  if [ "${1:-}" = distro ]; then
    rsh 'wsl.exe --terminate SnapOtter 2>&1 | Out-Null; wsl.exe --unregister SnapOtter 2>&1 | Out-Null' >/dev/null
  fi
}

lock_wait
cleanup() {
  close_app >/dev/null
  [ -n "$FIXTURE_TUNNEL" ] && kill "$FIXTURE_TUNNEL" 2>/dev/null
  [ -n "$FIXTURE_PID" ] && kill "$FIXTURE_PID" 2>/dev/null
  rsh "reg delete $RUNONCE /v SnapOtterSetup /f 2>&1 | Out-Null; Remove-Item -Force $APPDATA\\fleet-test-restart-requested -ErrorAction SilentlyContinue" >/dev/null
  rsh "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE\\scripts\\run-interactive.ps1 -Cleanup" >/dev/null
  rm -rf "$SCRATCH"
  [ "${KEEP_SLOT:-0}" = 1 ] || lock_release
}
trap cleanup EXIT

if [ "${FIXTURE:-0}" = 1 ]; then
  echo "--- synthetic fixture runtime (no fleet server needed)"
  TAURI_CLI=${TAURI_CLI:-$REPO/apps/desktop/node_modules/.bin/tauri}
  node "$HERE/make-fixture-runtime.mjs" --out "$EVIDENCE/fixtures" --tauri "$TAURI_CLI" --rv "$RV" \
    >"$EVIDENCE/fixture-build.json" || exit 1
  node "$HERE/fixture-runtime.mjs" --root "$EVIDENCE/fixtures" --port 18401 \
    --throttle-bytes-per-sec 300000 --log "$EVIDENCE/fixture.log" >"$EVIDENCE/fixture.out" 2>&1 &
  FIXTURE_PID=$!
  ssh -N -o ExitOnForwardFailure=yes -R 18401:127.0.0.1:18401 windows >"$EVIDENCE/tunnel.out" 2>&1 &
  FIXTURE_TUNNEL=$!
  RUNTIME_BASE=http://127.0.0.1:18401/good
  TEST_PUBKEY_FILE="$EVIDENCE/fixtures/test-public-key.txt"
  OK=0
  DEADLINE=$((SECONDS + 30))
  while [ "$SECONDS" -lt "$DEADLINE" ]; do
    kill -0 "$FIXTURE_TUNNEL" 2>/dev/null || break
    [ "$(ssh windows "curl.exe -s -o NUL -w '%{http_code}' http://127.0.0.1:18401/good/$RV/runtime-manifest.json" 2>/dev/null | tr -d '\r\n')" = 200 ] && OK=1 && break
    sleep 0.5
  done
  check "the fixture runtime answers from the laptop" 1 "$OK"
  [ "$OK" = 1 ] || exit 1
fi

echo "--- preflight (evidence $EVIDENCE)"
rsh "New-Item -ItemType Directory -Force $BASE\\scripts, $SIM | Out-Null" >/dev/null
scp -q "$PS"/*.ps1 windows:C:/Users/user/snapotter-desktop/scripts/ 2>&1 | quiet
if [ -n "${TEST_PUBKEY_FILE:-}" ]; then
  cp "$TEST_PUBKEY_FILE" "$EVIDENCE/test-public-key.txt"
else
  scp -q "ubuntu_gpu:/home/siddharth/desktop-runtime/out/$RV/test-public-key.txt" "$EVIDENCE/test-public-key.txt" || exit 1
fi
REAL_WSLCONFIG=$(hash_wslconfig)
remote_ps check-wsl-untouched.ps1
check "preflight: the laptop's own distros match the baseline" 0 "$?"
# Always (re)install, so the run tests $LABEL's build.
close_app >/dev/null
"$W" interactive "$PS/install.ps1" --timeout 300 -- "$BASE\\$LABEL\\SnapOtter-setup.exe" 2>&1 | quiet
check "the $LABEL installer installed" True "$(jqs "d['exe']")"

COMMON=(--env "SNAPOTTER_TEST_RUNTIME_BASE=$RUNTIME_BASE"
  --env "SNAPOTTER_TEST_RUNTIME_VERSION=$RV"
  --env "SNAPOTTER_TEST_PUBKEY=$(tr -d '\r\n' <"$EVIDENCE/test-public-key.txt")"
  --env "SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT=9222"
  --env "SNAPOTTER_TEST_FAKE_PREREQ=$SIM\\prereq.json")
# launch <boot epoch> [--env K=V]... [-- app args]
launch() {
  local boot=$1
  shift
  "$W" interactive "$PS/launch-app.ps1" --no-wait --level Highest --timeout 60 "${COMMON[@]}" \
    --env "SNAPOTTER_TEST_BOOT_EPOCH=$boot" "$@" 2>&1 | quiet | tail -n 1
}

echo "--- A. WSL missing: install, restart later, restart now, resume"
reset distro
fake '{"status":"missing_wsl"}'
launch 1000
sim start
sim card wsl-card-wsl_install
sim click wsl-install
if ! sim card wsl-card-wsl_reboot; then
  if rsh 'Get-Process consent -ErrorAction SilentlyContinue | Measure-Object | ForEach-Object Count' | grep -aq '^[1-9]'; then
    echo "NEEDS_OWNER_CLICK: a UAC prompt is up on the laptop for the stub installer"
    exit 3
  fi
fi
check "A: the elevated stub marked the fake installed on this boot" 1000 "$(fake_field boot_epoch)"
check "A: RunOnce resumes setup after sign-in" yes \
  "$(jqs "d['run_once'] or ''" | grep -q 'snapotter-desktop.exe" --resume-setup$' && echo yes || echo no)"
sim click wsl-restart-later
sleep 5
check "A: Restart later quits the app" False "$(jqs "d['app_running']")"
check "A: and leaves RunOnce armed" yes "$(jqs "d['run_once'] or ''" | grep -q -- '--resume-setup$' && echo yes || echo no)"
# Opened again before restarting: the same boot still needs the restart.
launch 1000
sim start
sim card wsl-card-wsl_reboot
sim click wsl-restart-now
sleep 3
check "A: Restart now writes the fleet marker instead of restarting" True "$(jqs "d['restart_marker']")"
check "A: RunOnce is armed for the restart" yes "$(jqs "d['run_once'] or ''" | grep -q -- '--resume-setup$' && echo yes || echo no)"
close_app
# What Windows does at the next sign-in: delete the value, then run it.
rsh "reg delete $RUNONCE /v SnapOtterSetup /f" >/dev/null
launch 2000 -- --resume-setup
sim past-prereqs
check "A: the resumed setup imported the distro" True "$(jqs "'SnapOtter' in d['distros']")"
check "A: RunOnce is gone" "" "$(jqs "d['run_once'] or ''")"
close_app

echo "--- B. cards that explain, and their buttons"
for spec in unsupported_arm:unsupported_arm:none windows_too_old:windows_too_old:recheck \
  virtualization_off:missing_virt:recheck localhost_forwarding_off:localhost_forwarding_off:recheck; do
  IFS=: read -r status card button <<<"$spec"
  reset
  fake "{\"status\":\"$status\"}"
  launch 3000
  sim start
  sim card "wsl-card-$card"
  if [ "$button" = recheck ]; then
    sim click wsl-check-again
    sim card "wsl-card-$card"
  else
    sim card "wsl-card-$card" # screenshot again; no button to press
  fi
  close_app
done

echo "--- B2. WSL update needed: the stub updates, then the restart card"
reset
fake '{"status":"wsl_update_required"}'
launch 3000
sim start
sim card wsl-card-wsl_update
sim click wsl-update
sim card wsl-card-wsl_reboot
check "B2: the update ran the stub on this boot" 3000 "$(fake_field boot_epoch)"
close_app

echo "--- B3. the install didn't take: incomplete card, Check again offers the install"
reset
fake '{"status":"missing_wsl"}'
launch 5000
sim start
sim click wsl-install
sim card wsl-card-wsl_reboot
close_app
fake '{"status":"missing_wsl","boot_epoch":5000,"after_reboot":"missing_wsl"}'
launch 6000
sim start
sim card wsl-card-wsl_install_incomplete
sim click wsl-check-again
sim card wsl-card-wsl_install
close_app

echo "--- B4. an unknown WSL failure"
reset
fake '{"status":"failed:WSL_E_FLEET_TEST"}'
launch 3000
sim start
sim card setup-error
# The laptop runs in English; the Linux permission title must not show here.
check "B4: the card names WSL setup, not Linux's permission" "WSL setup didn't finish" \
  "$(grep -a '^text setup-error' "$EVIDENCE/sim.log" | tail -n 1 | grep -o "WSL setup didn't finish\|The permission couldn't be added")"
close_app

echo "--- B5. localhost forwarding off for real, in a copy of .wslconfig"
reset
rsh "Copy-Item \$env:USERPROFILE\\.wslconfig $SIM\\wslconfig -Force; Add-Content -Path $SIM\\wslconfig -Value '[wsl2]','localhostForwarding=false'" >/dev/null
fake '{"status":"real"}'
launch 3000 --env "SNAPOTTER_TEST_WSLCONFIG_PATH=$SIM\\wslconfig"
sim start
sim card wsl-card-localhost_forwarding_off
rsh "Copy-Item \$env:USERPROFILE\\.wslconfig $SIM\\wslconfig -Force" >/dev/null
sim click wsl-check-again
sim past-prereqs
close_app

echo "--- C. memory card against a copy of .wslconfig"
reset
rsh "Copy-Item \$env:USERPROFILE\\.wslconfig $SIM\\wslconfig -Force" >/dev/null
fake '{"status":"real","mem_total_kib":3984000}'
launch 4000 --env "SNAPOTTER_TEST_WSLCONFIG_PATH=$SIM\\wslconfig"
sim start
sim card wsl-card-wsl_memory
sim consent-and-apply
check "C: memory= written to the copy" "memory=6GB" "$(rsh "Select-String -Path $SIM\\wslconfig -Pattern '^memory=' | ForEach-Object { \$_.Line }")"
check "C: a backup was made" 1 "$(rsh "(Get-ChildItem -Force $SIM -Filter '.wslconfig.snapotter-*.bak').Count")"
check "C: wsl --shutdown was replaced by its marker" True "$(rsh "Test-Path $SIM\\fleet-test-wsl-shutdown-requested")"
check "C: the real .wslconfig is untouched" "$REAL_WSLCONFIG" "$(hash_wslconfig)"
# The fake still reports the low memory, so the card comes back.
sim card wsl-card-wsl_memory
sim click wsl-memory-continue
sim past-prereqs
close_app

echo "--- after"
reset distro
check "after: RunOnce is gone" "" "$(jqs "d['run_once'] or ''")"
check "after: the real .wslconfig is untouched" "$REAL_WSLCONFIG" "$(hash_wslconfig)"
if [ "${KEEP_INSTALLED:-0}" != 1 ]; then
  UN_OUT=$("$W" interactive "$PS/uninstall-ui.ps1" --timeout 300 -- delete "$BASE\\shot-uninstall.png" 2>&1)
  UN_RC=$?
  printf '%s\n' "$UN_OUT" | quiet | tail -n 1
  check "after: the uninstaller UI finished" 0 "$UN_RC"
  check "after: uninstalled" False "$(jqs "d['exe']")"
fi
remote_ps check-wsl-untouched.ps1
check "after: the laptop's own distros match the baseline" 0 "$?"
echo "evidence: $EVIDENCE"
echo "run-prereq-sim: $([ "$FAILED" = 0 ] && echo "ALL PASSED" || echo "$FAILED FAILED")"
exit $((FAILED > 0))
