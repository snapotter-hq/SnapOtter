#!/usr/bin/env bash
# W2: a temporary Standard (non-admin) Windows user whose name has a space and
# a non-ASCII letter ("Snap T" + U+00EB + "st"). Installs the -Fleet build as
# that user, runs the synthetic first-run flow through CDP, closes it, checks
# the silent uninstall keeps data, then removes the test user and its profile.
#   LABEL=w2 RV=0.0.0-r1 bash apps/desktop/e2e/windows/run-standard-user.sh
# Needs a -Fleet installer at C:\Users\user\snapotter-desktop\$LABEL\SnapOtter-setup.exe
# and test-slot@windows (taken here). The fixture runtime runs on this Mac and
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
LOCK=/Users/sidd/Desktop/Personal/Projects/SnapOtter/.claude/scripts/fix-issue/lock.sh
LOCK_OWNER=${LOCK_OWNER:-plan5-win-su}
lock_wait() {
  if [ -n "${LOCK_PID:-}" ]; then
    "$LOCK" wait test-slot@windows "$LOCK_OWNER" "$LOCK_PID"
  else
    "$LOCK" wait test-slot@windows "$LOCK_OWNER"
  fi
}
lock_release() { "$LOCK" release test-slot@windows "$LOCK_OWNER"; }
export EVIDENCE=${EVIDENCE:-${TMPDIR:-/tmp}/plan5-evidence/su-$(date +%Y%m%d-%H%M%S)}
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
  if grep -a -F -q -- "$2" <<<"$3"; then check "$1" 1 1; else check "$1" 1 0; fi
}
su() {
  "$W" interactive "$PS/standard-user.ps1" --level Highest --timeout 300 --env "SU_TEST_RV=$RV" -- "$@" 2>&1 | quiet
}
su_launch() {
  "$W" interactive "$PS/standard-user.ps1" --no-wait --level Highest --timeout 60 --env "SU_TEST_RV=$RV" -- launch "$1" 2>&1 | quiet | tail -n 1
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

lock_wait
USER_CREATED=0
cleanup() {
  if [ "$USER_CREATED" = 1 ]; then
    su close >/dev/null 2>&1
    su cleanup >/dev/null 2>&1
    USER_CREATED=0
  fi
  [ -n "$TUNNEL" ] && kill "$TUNNEL" 2>/dev/null
  [ -n "$FIXPID" ] && kill "$FIXPID" 2>/dev/null
  ssh windows "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE\\scripts\\run-interactive.ps1 -Cleanup" >/dev/null 2>&1
  [ "${KEEP_SLOT:-0}" = 1 ] || lock_release
}
trap cleanup EXIT

echo "--- fixture runtime on this Mac (throwaway key and archive)"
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
check "the laptop reaches the fixture runtime" 1 "$OK"
[ "$OK" = 1 ] || exit 1

echo "--- temporary Standard user (evidence $EVIDENCE)"
ssh windows "New-Item -ItemType Directory -Force $BASE\\scripts | Out-Null" >/dev/null 2>&1
scp -q "$PS"/*.ps1 windows:C:/Users/user/snapotter-desktop/scripts/ 2>&1 | quiet
scp -q "$EVIDENCE/fixtures/test-public-key.txt" windows:C:/Users/Public/fixture-pubkey.txt 2>&1 | quiet
ssh windows "Copy-Item 'C:\\Users\\user\\snapotter-desktop\\$LABEL\\SnapOtter-setup.exe' 'C:\\Users\\Public\\snapotter-setup-su.exe' -Force" >/dev/null 2>&1
OUT=$(su setup)
echo "$OUT" | sed 's/^/     /'
if grep -a -F -q 'enabled=True' <<<"$OUT"; then USER_CREATED=1; fi
has "the temporary Standard user was created" "enabled=True" "$OUT"
if [ "$USER_CREATED" != 1 ]; then
  echo "setup did not create the Standard user"
  exit 1
fi

echo "--- per-user install as the Standard user"
OUT=$(su install)
echo "$OUT" | sed 's/^/     /'
has "installer exit 0" "setup_exit=0" "$OUT"
has "exe and uninstaller are under the user's profile" "exe=True" "$OUT"
has "uninstaller is under the user's profile" "uninstaller=True" "$OUT"
has "the Start menu shortcut exists" "shortcut=True" "$OUT"

echo "--- first run as the Standard user: no distro, unicode/space profile path"
su_launch "$FIX_BASE/good"
OUT=$(sim expect-text setup-start "Start setup")
check "the setup card shows for the Standard user" 0 "$?"
OUT=$(sim start)
check "Start is clickable" 0 "$?"
OUT=$(sim expect-text setup-progress " MB of ")
check "the download progress UI shows the live size" 0 "$?"
OUT=$(sim card setup-error)
check "the synthetic runtime installs, then exits fast" 0 "$?"
has "the download completed and the fake runtime ran" "Error code: runtime_exited" "$OUT"
OUT=$(su status)
echo "$OUT" | sed 's/^/     /'
has "the app's distro was imported under the Standard user" "distros=SnapOtter" "$OUT"
has "the runtime is installed in that distro" "installed=$RV" "$OUT"
has "the runtime is not left running" "running=no" "$OUT"
has "the app data is under the space and non-ASCII profile path" "profile_path_ok=True" "$OUT"
has "the distro VHDX is under that profile path" "vhdx=True" "$OUT"

echo "--- close and silent uninstall as the Standard user"
OUT=$(su close)
echo "$OUT" | sed 's/^/     /'
has "closing the window quits the app" "closed=yes" "$OUT"
OUT=$(su uninstall)
echo "$OUT" | sed 's/^/     /'
has "uninstaller exit 0" "uninstall_exit=0" "$OUT"
has "the program is gone" "exe_gone=True" "$OUT"
has "the Start menu shortcut is gone" "shortcut=False" "$OUT"
has "a silent uninstall keeps shell.json and the distro" "shell_json=True" "$OUT"
has "the distro is kept" "distros=SnapOtter" "$OUT"

echo "--- remove the temporary user and its profile"
OUT=$(su cleanup)
if grep -a -F -q 'user_gone=True' <<<"$OUT"; then USER_CREATED=0; fi
echo "$OUT" | sed 's/^/     /'
has "the temporary user is gone" "user_gone=True" "$OUT"
has "the temporary profile folder is gone" "profile_exists=False" "$OUT"
has "the Public test files are gone" "public_left=0" "$OUT"

echo "--- after"
check "after: the laptop's own distros match the baseline" 0 \
  "$(ssh windows "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE\\scripts\\check-wsl-untouched.ps1; exit \$LASTEXITCODE" >/dev/null 2>&1; echo $?)"
echo "evidence: $EVIDENCE"
echo "run-standard-user: $([ "$FAILED" = 0 ] && echo "ALL PASSED" || echo "$FAILED FAILED")"
exit $((FAILED > 0))
