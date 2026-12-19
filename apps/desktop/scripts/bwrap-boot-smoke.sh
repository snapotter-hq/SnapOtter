#!/usr/bin/env bash
# Boots an exported linux-amd64 runtime under the shell's LinuxBackend and
# checks spec §3.2's controls, A3's six tools, the read-only root, the data
# layout and a clean stop. Prints PASS/FAIL lines; exits non-zero on any FAIL.
#   bwrap-boot-smoke.sh <runtime.tar.zst> <runtime-version> <repo-root>
# SMOKE_BIN: a built runtime-smoke example (default: build it).
# BWRAP: the bwrap for the second-sandbox checks (default: the .deb's copy,
#   else the AppImage helper's).
# SMOKE_GPU=off: boot without the GPU binds and expect the CPU line.
# The launch token never goes on a command line (any user can read argv):
# curl and grep read it from 0600 files under the smoke root.
set -uo pipefail
ARCHIVE=$(realpath "${1:?archive}")
VERSION=${2:?runtime version}
REPO=$(realpath "${3:?repo root}")
if [ -z "${BWRAP:-}" ]; then
  for c in /usr/lib/snapotter/bwrap /usr/local/lib/snapotter/bwrap; do
    if [ -x "$c" ]; then
      BWRAP=$c
      break
    fi
  done
fi
BWRAP=${BWRAP:-/usr/lib/snapotter/bwrap}
FAILED=0
ROOT=$(mktemp -d "${TMPDIR:-/tmp}/so-boot-smoke.XXXXXX")
RT="$ROOT/runtimes/$VERSION"
SMOKE_PID=""

check() {
  if [ "$2" = "$3" ]; then echo "PASS $1"; else
    echo "FAIL $1 (got '$2', want '$3')"
    FAILED=1
  fi
}
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@"; }
in_runtime() { # a second, throwaway sandbox on the same read-only runtime
  "$BWRAP" --unshare-user --uid 1000 --gid 1000 --ro-bind "$RT" / --proc /proc --dev /dev \
    --tmpfs /tmp --tmpfs /run --ro-bind-try /etc/resolv.conf /etc/resolv.conf --clearenv "$@"
}
# shellcheck disable=SC2329 # the EXIT trap calls it
cleanup() {
  if [ -n "$SMOKE_PID" ] && kill -0 "$SMOKE_PID" 2>/dev/null; then kill -KILL "$SMOKE_PID"; fi
  find "$ROOT" -type d ! -perm -u=rwx -exec chmod u+rwx {} + 2>/dev/null
  rm -rf "$ROOT"
}
trap cleanup EXIT

if [ -z "${SMOKE_BIN:-}" ]; then
  cargo build --release --manifest-path "$REPO/apps/desktop/src-tauri/Cargo.toml" --example runtime-smoke >/dev/null || exit 1
  SMOKE_BIN="${CARGO_TARGET_DIR:-$REPO/apps/desktop/src-tauri/target}/release/examples/runtime-smoke"
fi

"$SMOKE_BIN" "$ROOT" "$VERSION" --install "$ARCHIVE" >"$ROOT/smoke.out" 2>&1 &
SMOKE_PID=$!
for _ in $(seq 1 1200); do
  grep -q '^READY ' "$ROOT/smoke.out" && break
  kill -0 "$SMOKE_PID" 2>/dev/null || break
  sleep 0.5
done
if ! grep -q '^READY ' "$ROOT/smoke.out"; then
  echo "FAIL the runtime never became ready"
  cat "$ROOT/smoke.out"
  tail -n 60 "$ROOT/logs/runtime.log" 2>/dev/null
  exit 1
fi
grep '^INSTALLED ' "$ROOT/smoke.out"
READY=$(grep '^READY ' "$ROOT/smoke.out")
echo "$READY"
PORT=$(sed -n 's/.* port=\([0-9]*\).*/\1/p' <<<"$READY")
PG=$(sed -n 's/.* pg=\([0-9]*\).*/\1/p' <<<"$READY")
REDIS=$(sed -n 's/.* redis=\([0-9]*\).*/\1/p' <<<"$READY")
TOKEN=$(cut -d' ' -f2 "$ROOT/smoke-session")
B="http://127.0.0.1:$PORT"
(
  umask 077
  printf '%s\n' "$TOKEN" >"$ROOT/token"
  printf 'url = "%s/__desktop/session?t=%s"\n' "$B" "$TOKEN" >"$ROOT/session.curl"
  printf 'cookie = "snapotter-desktop=%s"\n' "$TOKEN" >"$ROOT/cookie.curl"
)
BWRAP_PID=$(pgrep -P "$SMOKE_PID" -x bwrap | head -n 1)
INIT_PID=$(pgrep -P "$BWRAP_PID" | head -n 1)
PIDNS=$(readlink "/proc/$INIT_PID/ns/pid")
listeners() {
  ss -ltnH | awk -v a=":$PORT" -v b=":$PG" -v c=":$REDIS" '$4 ~ a"$" || $4 ~ b"$" || $4 ~ c"$" {print $4}'
}

check "health answers without a token" "$(code "$B/api/v1/health")" 200
check "a foreign Host is refused" "$(code -H "Host: evil.example:$PORT" "$B/api/v1/health")" 403
check "the API refuses a request without the token" "$(code "$B/api/v1/settings")" 401
check "the session exchange answers with its hand-off page" "$(code -K "$ROOT/session.curl")" 200
check "a wrong session token is refused" "$(code "$B/__desktop/session?t=nope")" 403
check "the token cookie opens the API" "$(code -K "$ROOT/cookie.curl" "$B/api/v1/settings")" 200
LAN_IP=$(hostname -I | awk '{print $1}')
check "nothing answers on the LAN address" "$(code "http://$LAN_IP:$PORT/api/v1/health")" 000
check "the app, Postgres and Redis ports listen" "$(listeners | sort -u | wc -l | tr -d ' ')" 3
check "every runtime listener is on loopback" "$(listeners | grep -vc '^127\.0\.0\.1:')" 0
check "the runtime root is mounted read-only" \
  "$(awk '$5 == "/" {print $6}' "/proc/$INIT_PID/mountinfo" | cut -d, -f1)" ro
check "the superuser can't log in over TCP" \
  "$(in_runtime /usr/lib/postgresql/17/bin/psql -w -h 127.0.0.1 -p "$PG" -U postgres -d snapotter -tAc 'select 1' >/dev/null 2>&1; echo $?)" 2
check "Redis wants a password" "$(in_runtime /usr/local/bin/redis-cli -p "$REDIS" ping 2>&1 | grep -c NOAUTH)" 1
check "readyz passes with the per-install passwords" "$(code "$B/api/v1/readyz")" 200
check "the per-install secrets exist and are private" "$(stat -c %a "$ROOT/data/.embedded-db-secrets" 2>/dev/null)" 700
if SO_DESKTOP_TOKEN="$TOKEN" bash "$REPO/docker/desktop/runtime-tool-smoke.sh" "$B" "$REPO"; then
  echo "PASS A3's six tools (html-to-image runs Chromium under --disable-userns)"
else
  echo "FAIL A3's six tools"
  FAILED=1
fi
check "results land in the persistent workspace" \
  "$(find "$ROOT/data/workspace/outputs" -type f 2>/dev/null | head -n 1 | grep -c .)" 1
check "the launch token stays out of the logs" \
  "$(cat "$ROOT/logs/runtime.log" "$ROOT"/data/logs/* 2>/dev/null | grep -cFf "$ROOT/token")" 0
if [ -e /dev/nvidiactl ] && [ "${SMOKE_GPU:-auto}" != off ]; then
  check "the API sees the bound GPU" "$(grep -cE '\[INFO\] GPU (hardware )?detected' "$ROOT/logs/runtime.log")" 1
else
  check "the API runs on the CPU" "$(grep -c 'No GPU detected' "$ROOT/logs/runtime.log")" 1
fi

kill -TERM "$SMOKE_PID"
wait "$SMOKE_PID"
STOP_EXIT=$?
SMOKE_PID=""
check "the runtime stopped cleanly" "$STOP_EXIT $(grep -c '^STOPPED clean=true' "$ROOT/smoke.out")" "0 1"
grep '^STOPPED' "$ROOT/smoke.out"
check "the init logged its own clean stop" "$(grep -c 'desktop-linux-init: stopped, exit 0' "$ROOT/logs/runtime.log")" 1
left=0
for p in /proc/[0-9]*; do
  [ "$(readlink "$p/ns/pid" 2>/dev/null)" = "$PIDNS" ] && left=$((left + 1))
done
check "no sandbox process is left" "$left" 0
check "the three ports are free again" "$(ss -ltnH | grep -cE ":($PORT|$PG|$REDIS)\s")" 0
exit "$FAILED"
