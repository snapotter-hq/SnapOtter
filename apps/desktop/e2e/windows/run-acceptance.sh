#!/usr/bin/env bash
# Plan 5 W17: the Windows desktop app end to end on the windows fleet laptop.
#   RV=0.0.0-r5 LABEL=w14 bash apps/desktop/e2e/windows/run-acceptance.sh
# Needs: a -Fleet installer at C:\Users\user\snapotter-desktop\$LABEL\SnapOtter-setup.exe
# (windows-fleet.sh build $LABEL --fleet), Plan 2's server on ubuntu_gpu:18400
# serving $RV, and test-slot@windows (taken here).
#
# The phases are acceptance.mjs's (W16). Between `hold` and `quit` the app
# stays up while this script inspects the runtime inside the SnapOtter distro
# (inspect-runtime.sh) and runs OCR through the API. After every phase it
# checks that the laptop's own distros match the baseline and logs WSL and
# Docker Desktop state to neighbours.jsonl.
#
# PHASES      space-separated subset, in order (default: the full sequence)
# OCR=0       skip the OCR bundle install and run
# UPDATE_LABEL label for the next-version installer the updater phase builds
#              or reuses (default: $LABEL-next)
# KEEP_SLOT=1 keep test-slot@windows afterwards (rerunning while diagnosing)
set -uo pipefail
: "${RV:?set RV to the fleet runtime version}"
export RV LABEL=${LABEL:-w14}
export RUNTIME_BASE=${RUNTIME_BASE:-http://192.168.0.248:18400}
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
cd "$REPO" || exit 1
HERE=apps/desktop/e2e/windows
LOCK=/Users/sidd/Desktop/Personal/Projects/SnapOtter/.claude/scripts/fix-issue/lock.sh
LOCK_OWNER=${LOCK_OWNER:-plan5-w17}
if [ -n "${LOCK_PID:-}" ]; then
  "$LOCK" wait test-slot@windows "$LOCK_OWNER" "$LOCK_PID"
else
  "$LOCK" wait test-slot@windows "$LOCK_OWNER"
fi
BASE_PS='C:\Users\user\snapotter-desktop'
export EVIDENCE=${EVIDENCE:-${TMPDIR:-/tmp}/plan5-evidence/$(date +%Y%m%d-%H%M%S)}
mkdir -p "$EVIDENCE"
DEFAULT_PHASES="install smoke first hold quit relaunch crash relaunch uninstall-keep install relaunch updater uninstall-delete"
PHASES=${PHASES:-$DEFAULT_PHASES}
FAILED=0
SECRETS=$(mktemp -d)
chmod 700 "$SECRETS"

quiet() { grep -v -e 'post-quantum key exchange' -e 'store now, decrypt later' -e 'may need to be upgraded' -e 'openssh.com/pq.html' | LC_ALL=C tr -d '\r'; }
check() {
  if [ "$2" = "$3" ]; then
    printf 'PASS %s\n' "$1"
  else
    printf 'FAIL %s: expected [%s], got [%s]\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
note() { printf 'note %s\n' "$*"; }
remote_ps() { ssh windows "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE_PS\\scripts\\$1; exit \$LASTEXITCODE" 2>&1 | quiet; }
neighbours() {
  printf '{"at":"%s","json":%s}\n' "$1" "$(remote_ps wsl-neighbours.ps1 | grep '^{' | head -n 1)" >>"$EVIDENCE/neighbours.jsonl"
  note "wsl after $1: $(tail -n 1 "$EVIDENCE/neighbours.jsonl" | python3 -I -c 'import json,sys; d=json.loads(sys.stdin.read())["json"]; print(d["distros"], {k: v for k, v in d["processes"].items() if v})')"
}
untouched() {
  local out rc
  out=$(remote_ps check-wsl-untouched.ps1)
  rc=$?
  check "after $1: the laptop's own distros match the baseline" 0 "$rc"
  [ "$rc" = 0 ] || printf '%s\n' "$out"
}

cleanup() {
  [ -n "${TUNNEL:-}" ] && kill "$TUNNEL" 2>/dev/null
  rm -rf "$SECRETS"
  [ "${KEEP_SLOT:-0}" = 1 ] || "$LOCK" release test-slot@windows "$LOCK_OWNER"
}
trap cleanup EXIT

echo "--- preflight (evidence $EVIDENCE)"
ssh windows "New-Item -ItemType Directory -Force $BASE_PS\\scripts | Out-Null" >/dev/null 2>&1
scp -q "$HERE"/ps/*.ps1 windows:C:/Users/user/snapotter-desktop/scripts/
# A runtime-server-less run can still cover install, the updater phase and
# uninstall without Plan 2's server on ubuntu_gpu:18400.
needs_server=0
for phase in $PHASES; do
  case "$phase" in updater | install | uninstall-keep | uninstall-delete) ;; *) needs_server=1 ;; esac
done
if [ "$needs_server" = 1 ]; then
  check "the fleet server answers from the laptop" 200 \
    "$(ssh windows "(Invoke-WebRequest -UseBasicParsing -Method Head $RUNTIME_BASE/$RV/runtime-manifest.json).StatusCode" 2>&1 | quiet | tail -n 1)"
fi
untouched preflight
neighbours preflight

# File association registry checks: save HKCU\Software\Classes before the
# installer runs, then compare after install and after each uninstall.
python3 -I - "$REPO/apps/desktop/src-tauri/tauri.conf.json" "$EVIDENCE/assoc-exts.txt" <<'PYEOF'
import json, sys
conf = json.load(open(sys.argv[1], encoding="utf-8"))
assoc = conf.get("bundle", {}).get("fileAssociations", [])
exts = []
for a in assoc:
    for e in a.get("ext", []):
        e = str(e).lstrip(".")
        if e and e not in exts:
            exts.append(e)
open(sys.argv[2], "w", encoding="utf-8").write("\n".join(exts) + ("\n" if exts else ""))
PYEOF
scp -q "$EVIDENCE/assoc-exts.txt" "windows:C:/Users/user/snapotter-desktop/scripts/assoc-exts.txt" 2>&1 | quiet
registry_snapshot() {
  ssh windows "powershell -NoProfile -ExecutionPolicy Bypass -File $BASE_PS\\scripts\\registry-classes.ps1 -ExtensionsFile $BASE_PS\\scripts\\assoc-exts.txt" 2>&1 | quiet >"$1"
}
registry_snapshot "$EVIDENCE/registry-before.json"
check "the pre-install registry snapshot was captured" 0 \
  "$(python3 -I -c 'import json,sys; json.load(open(sys.argv[1], encoding="utf-8-sig"))' "$EVIDENCE/registry-before.json" >/dev/null 2>&1; echo $?)"
registry_compare() {
  local phase=$1 mode=$2 out rc
  registry_snapshot "$EVIDENCE/registry-$phase-$mode.json"
  out=$(node "$HERE/registry-check.mjs" "$mode" "$EVIDENCE/registry-before.json" "$EVIDENCE/registry-$phase-$mode.json" 2>&1)
  rc=$?
  [ -z "$out" ] || printf '%s\n' "$out" >&2
  return "$rc"
}

# The app port and token for the held app, from the session file the
# fleet-test build writes. The token goes to a 0600 header file, never argv.
hold_session() {
  ssh windows "Get-Content $BASE_PS\\session.json" 2>/dev/null | quiet >"$SECRETS/session.json"
  PORT=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["port"])' "$SECRETS/session.json")
  python3 -I -c 'import json,sys; print("Cookie: snapotter-desktop=" + json.load(open(sys.argv[1]))["token"])' \
    "$SECRETS/session.json" >"$SECRETS/cookie"
  LOCAL=$(python3 -I -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
  ssh -N -o ExitOnForwardFailure=yes -L "$LOCAL:127.0.0.1:$PORT" windows &
  TUNNEL=$!
  for _ in $(seq 1 30); do
    [ "$(api -o /dev/null -w '%{http_code}' /api/v1/health)" = 200 ] && return 0
    sleep 1
  done
  return 1
}
api() {
  local path=${*: -1}
  curl -s --max-time 120 -H "Host: 127.0.0.1:$PORT" -H "@$SECRETS/cookie" "${@:1:$#-1}" "http://127.0.0.1:$LOCAL$path"
}

inspect() {
  local out
  out=$(ssh windows "wsl.exe -d SnapOtter -u root -- sh -s $RV $PORT" <"$HERE/inspect-runtime.sh" 2>&1 | quiet)
  printf '%s\n' "$out" >"$EVIDENCE/inspect-runtime.txt"
  get() { grep "^$1=" <<<"$out" | head -n 1 | cut -d= -f2-; }
  check "inspect: the distro runs a runtime" yes "$(get running)"
  check "inspect: the runtime is PID 1 of its own PID namespace" "3 1" "$(get nspid)"
  check "inspect: the runtime has its own mount namespace" yes "$(get own_mnt_ns)"
  check "inspect: the runtime has its own PID namespace" yes "$(get own_pid_ns)"
  check "inspect: s6-overlay is that PID 1" s6-svscan "$(get pid1)"
  check "inspect: the runtime root is read-only" ro "$(get root)"
  if [ "$(get wsl_lib)" = yes ]; then
    check "inspect: WSL's GPU libraries lead LD_LIBRARY_PATH" yes \
      "$(get ld_library_path | grep -q '^/usr/lib/wsl/lib' && echo yes || echo no)"
  else
    # No GPU passthrough on this machine: the prepend must not happen either.
    check "inspect: no /usr/lib/wsl/lib, so LD_LIBRARY_PATH has no WSL entry" no \
      "$(get ld_library_path | grep -q '/usr/lib/wsl' && echo yes || echo no)"
  fi
  check "inspect: cgroup2 is mounted in the chroot (OCR's memory gate)" yes \
    "$(get cgroup_in_chroot | sed -e 's/^[1-9][0-9]*$/yes/')"
  check "inspect: that cgroup mount is cgroup2" cgroup2 "$(get cgroup_fs)"
  check "inspect: memory.max is readable in the chroot" yes \
    "$(get cgroup_memory_max | grep -Eq '^(max|[0-9]+)$' && echo yes || echo no)"
  check "inspect: /tmp is on the distro's disk, not a tmpfs" ext4 "$(get tmp_fs)"
  check "inspect: /run is a tmpfs" tmpfs "$(get run_fs)"
  check "inspect: /dev/shm is a tmpfs" tmpfs "$(get shm_fs)"
  check "inspect: /data is on the distro's disk" ext4 "$(get data_fs)"
  check "inspect: no launch environment file is left behind" gone "$(get env_handed_over)"
  check "inspect: the API listens on 127.0.0.1 only" "0100007F:$(printf '%04X' "$PORT")" "$(get listen | xargs)"
  note "inspect: libcuda $(get libcuda), memory.max $(get cgroup_memory_max), launcher $(get launcher)"
}

ocr() {
  local t0 status job body i
  api /api/v1/features >"$EVIDENCE/features-before.json"
  python3 -I -c 'import json,sys; [print("note bundle", b["id"], b.get("status"), b.get("estimatedSize")) for b in json.load(open(sys.argv[1]))["bundles"]]' \
    "$EVIDENCE/features-before.json"
  t0=$(date +%s)
  status=$(api -o "$EVIDENCE/ocr-install.json" -w '%{http_code}' -X POST /api/v1/admin/features/ocr/install)
  note "ocr install request: HTTP $status $(cat "$EVIDENCE/ocr-install.json")"
  check "ocr: the bundle install is accepted" yes "$( [ "$status" = 202 ] || [ "$status" = 409 ] && echo yes || echo no)"
  for i in $(seq 1 120); do
    body=$(api /api/v1/features)
    status=$(python3 -I -c 'import json,sys; print([b for b in json.loads(sys.stdin.read())["bundles"] if b["id"]=="ocr"][0].get("status"))' <<<"$body")
    case "$status" in installed | error | failed) break ;; esac
    [ $((i % 4)) = 0 ] && note "ocr bundle: $status after $(($(date +%s) - t0)) s"
    sleep 15
  done
  printf '%s\n' "$body" >"$EVIDENCE/features-after.json"
  check "ocr: the bundle installed" installed "$status"
  note "ocr bundle installed in $(($(date +%s) - t0)) s"
  [ "$status" = installed ] || return
  t0=$(date +%s)
  body=$(api -F "file=@tests/fixtures/image/valid/ocr-clean.png" -F 'settings={"language":"en"}' /api/v1/tools/image/ocr)
  job=$(python3 -I -c 'import json,sys; print(json.loads(sys.stdin.read()).get("jobId", ""))' <<<"$body")
  check "ocr: the job was accepted" yes "$([ -n "$job" ] && echo yes || echo "no: $body")"
  [ -n "$job" ] || return
  for _ in $(seq 1 120); do
    body=$(api "/api/v1/jobs/$job")
    status=$(python3 -I -c 'import json,sys; print(json.loads(sys.stdin.read()).get("status"))' <<<"$body")
    case "$status" in completed | failed | cancelled | canceled) break ;; esac
    sleep 2
  done
  printf '%s\n' "$body" >"$EVIDENCE/ocr-job.json"
  note "ocr ran in $(($(date +%s) - t0)) s"
  check "ocr: the job completed" completed "$status"
  check "ocr: it recognised text" yes "$(python3 -I -c 'import json,sys,re; print("yes" if re.search(r"[A-Za-z]{4,}", json.dumps(json.loads(sys.stdin.read()).get("result"))) else "no")' <<<"$body")"
  ssh windows 'Get-Content $env:LOCALAPPDATA\SnapOtter\logs\runtime.log' 2>/dev/null | quiet >"$EVIDENCE/runtime-after-ocr.log"
  check "ocr: no memory-capacity-unknown in the runtime log" 0 "$(grep -c memory-capacity-unknown "$EVIDENCE/runtime-after-ocr.log")"
}

n=0
for phase in $PHASES; do
  n=$((n + 1))
  echo "--- $n $phase"
  started=$(date +%s)
  node "$HERE/acceptance.mjs" "$phase" 2>&1 | tee "$EVIDENCE/phase-$n-$phase.log"
  rc=${PIPESTATUS[0]}
  check "phase $n $phase passed" 0 "$rc"
  note "phase $n $phase took $(($(date +%s) - started)) s"
  if [ "$phase" = hold ] && [ "$rc" = 0 ]; then
    if hold_session; then
      inspect
      [ "${OCR:-1}" = 0 ] || ocr
    else
      check "the held app answers through the tunnel" 200 "no answer"
    fi
    kill "$TUNNEL" 2>/dev/null
    TUNNEL=
  fi
  untouched "$phase"
  neighbours "$phase"
  case "$phase" in
    install)
      registry_compare "$phase" defaults
      check "after $phase: file associations keep the per-user default handlers" 0 "$?"
      registry_compare "$phase" openwith
      check "after $phase: Windows Open With offers every configured file type" 0 "$?"
      ;;
    uninstall-keep | uninstall-delete)
      registry_compare "$phase" baseline
      check "after $phase: HKCU\\Software\\Classes matches the pre-install baseline" 0 "$?"
      ;;
  esac
done

echo "evidence: $EVIDENCE"
echo "run-acceptance: $([ "$FAILED" = 0 ] && echo "ALL PASSED" || echo "$FAILED FAILED")"
exit $((FAILED > 0))
