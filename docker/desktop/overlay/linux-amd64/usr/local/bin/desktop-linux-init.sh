#!/bin/sh
# SnapOtter's Linux desktop init. The desktop shell's bubblewrap sandbox
# (apps/desktop/src-tauri/src/backend/linux) runs it as PID 1 with one mapped
# UID, no capabilities and a read-only runtime. It does what entrypoint.sh and
# s6-overlay's /init do in the container, minus the steps that need root, then
# runs the image's own s6-rc service graph under plain s6-svscan and s6-rc
# (spike A6). SIGTERM brings the graph down in dependency order and exits.
set -u

SCAN=/run/service
LIVE=/run/s6-rc
COMPILED=/run/s6-rc-db
SHIM=/opt/snapotter-desktop/shim
SVSCAN_PID=""
UP_PID=""
STOPPING=0

# clear_stale_postmaster_pid <pgdata>
# Every sandbox process has the same UID and each launch hands out PIDs in
# nearly the same order, so a postmaster.pid left by a crash can name a live
# process of this boot. Postgres then refuses to start until the readiness
# oneshot that waits for it gives up, on every later launch (A6 Finding 1).
# Safe only while nothing else uses the directory: call it with the data lock.
clear_stale_postmaster_pid() {
  if [ -f "$1/postmaster.pid" ]; then
    printf 'desktop-linux-init: removing a postmaster.pid left by an earlier run\n' >&2
    rm -f "$1/postmaster.pid"
  fi
}

# export_host_gpu_env <dir>
# The shell binds the host's NVIDIA libraries and nvidia-smi under <dir>/lib
# and <dir>/bin. The read-only runtime has no mount points where the container
# toolkit would put them, so they go first on the search paths instead.
export_host_gpu_env() {
  if [ -d "$1/lib" ]; then
    LD_LIBRARY_PATH="$1/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
    export LD_LIBRARY_PATH
  fi
  if [ -d "$1/bin" ]; then
    PATH="$1/bin:$PATH"
    export PATH
  fi
}

# Runs once, from the signal trap or when start-up fails.
stop() {
  if [ "$STOPPING" = 1 ]; then
    return 0
  fi
  STOPPING=1
  _code="$1"
  # A start-up still running holds the live database's lock, which the
  # s6-rc -b below would wait for (A6 Finding 2). Each wait loops because a
  # second signal interrupts it, and returning early would let this PID 1
  # exit while services still run, which SIGKILLs the namespace.
  if [ -n "$UP_PID" ] && kill -0 "$UP_PID" 2>/dev/null; then
    kill -TERM "$UP_PID" 2>/dev/null
    while kill -0 "$UP_PID" 2>/dev/null; do
      wait "$UP_PID" 2>/dev/null
    done
  fi
  if [ -d "$LIVE" ]; then
    s6-rc -l "$LIVE" -v2 -bda change
  fi
  if [ -n "$SVSCAN_PID" ]; then
    s6-svscanctl -t "$SCAN"
    while kill -0 "$SVSCAN_PID" 2>/dev/null; do
      wait "$SVSCAN_PID"
    done
  fi
  # snapotter_finish (embedded-lib.sh) writes the API's exit code here when the
  # API fails before its first healthy boot, then runs S6_HALT_BIN.
  if [ -s "${S6_EXITCODE_FILE:-}" ]; then
    _code="$(cat "$S6_EXITCODE_FILE")"
  fi
  printf 'desktop-linux-init: stopped, exit %s\n' "$_code" >&2
  exit "$_code"
}

if [ "${DESKTOP_LINUX_INIT_FUNCTIONS_ONLY:-0}" = 1 ]; then
  # return works when the tests source this file; exit covers running it.
  # shellcheck disable=SC2317
  return 0 2>/dev/null || exit 0
fi

# As PID 1 of a PID namespace, this process only receives signals it handles.
trap 'stop 0' TERM INT HUP

# The image's ENV, which docker export drops (spec §4.1 item 1). Then the
# values the shell picked for this launch, which win. Without them the API
# would start with no desktop token and no per-install ports, so refuse.
# shellcheck disable=SC1091
. /etc/snapotter/image-env
[ -r /run/snapotter/launch.env ] || {
  echo "desktop-linux-init: no launch env" >&2
  exit 1
}
# shellcheck disable=SC1091
. /run/snapotter/launch.env
export_host_gpu_env /run/host-gpu

# The shims replace s6-setuidgid, chown and install -o, which need root or a
# second UID. /command is where s6-overlay keeps the s6 binaries.
export PATH="$SHIM:/command:$PATH"
# with-contenv passes the environment through untouched.
export S6_KEEP_ENV=1
# snapotter_finish defaults both to s6-overlay paths that don't exist here.
export S6_HALT_BIN="$SHIM/halt"
export S6_EXITCODE_FILE=/run/snapotter-exitcode

# From here to the s6 section mirrors entrypoint.sh, which refuses a non-root
# user in embedded mode (embedded_requires_root).
umask 0007
# shellcheck disable=SC1091
. /usr/local/bin/entrypoint-lib.sh
# shellcheck disable=SC1091
. /usr/local/bin/embedded-lib.sh

export AUTH_ENABLED="${AUTH_ENABLED:-true}"
export DEFAULT_USERNAME="${DEFAULT_USERNAME:-admin}"
export DEFAULT_PASSWORD="${DEFAULT_PASSWORD:-admin}"

# The non-root preflight, plus /data/redis, which the root path creates.
WS="${WORKSPACE_PATH:-/tmp/workspace}"
DD="${DATA_DIR:-/data}"
mkdir -p "$DD/files" "$DD/logs" "$DD/ai/models" "$DD/ai/pip-cache" "$WS" "$DD/.home" "$DD/redis" 2>/dev/null || true
chmod g+rwX "$DD/.home" 2>/dev/null || true
ensure_writable "$WS" "$DD" "$DD/.home" || exit 1

# One runtime per data directory, for the runtime's whole life: every service
# inherits fd 9, so the lock goes only when the last of them exits. Postgres
# can't detect a second sandbox on the same directory itself (A6 Finding 1).
exec 9>"$DD/.runtime.lock"
if ! flock -n 9; then
  printf 'desktop-linux-init: another SnapOtter runtime is using %s\n' "$DD" >&2
  exit 75
fi
clear_stale_postmaster_pid "$DD/postgres"

embedded_setup_db_env || exit 1
bootstrap_ai_venv /opt/venv /data/ai /usr/local/bin/reseed-ai-venv.sh || exit 1

# /run is a fresh tmpfs, which hides what the image ships there. Postgres won't
# start without /run/postgresql (#4504, spike A3). /run/s6 is where
# mark_snapotter_ready writes.
mkdir -p /run/postgresql /run/s6 "$SCAN"
printf '%s\n' "$$" >/run/snapotter-launcher.pid || exit 1

# s6-svscan writes a newline to fd 3 once it accepts commands. A background job
# of a non-interactive shell starts with SIGINT and SIGQUIT ignored, and s6
# passes that on to every service, so a service whose down-signal is SIGINT
# would never stop. env --default-signal undoes it.
mkfifo /run/s6-svscan-ready || exit 1
(exec env --default-signal=INT,QUIT s6-svscan -d 3 "$SCAN" 3>/run/s6-svscan-ready) &
SVSCAN_PID=$!
if ! read -r _ready </run/s6-svscan-ready; then
  echo "desktop-linux-init: s6-svscan did not start" >&2
  stop 1
fi

# The image's service sources, compiled at every boot as s6-overlay does.
if ! s6-rc-compile "$COMPILED" /etc/s6-overlay/s6-rc.d; then
  echo "desktop-linux-init: s6-rc-compile failed" >&2
  stop 1
fi
if ! s6-rc-init -c "$COMPILED" -l "$LIVE" "$SCAN"; then
  echo "desktop-linux-init: s6-rc-init failed" >&2
  stop 1
fi
# In the background, so a SIGTERM during start-up interrupts the wait at once.
# S6_BEHAVIOUR_IF_STAGE2_FAILS=2 in the image: a graph that can't come up stops.
s6-rc -l "$LIVE" -v2 -u change user &
UP_PID=$!
wait "$UP_PID"
_up=$?
UP_PID=""
if [ "$_up" != 0 ]; then
  echo "desktop-linux-init: the service graph did not come up" >&2
  stop 1
fi
printf 'desktop-linux-init: up: %s\n' "$(s6-rc -l "$LIVE" -a list | tr '\n' ' ')" >&2

# Wait here until a signal arrives or s6-svscan dies on its own. As PID 1 this
# also reaps orphans: dash's wait collects any child that exits.
wait "$SVSCAN_PID"
stop 1
