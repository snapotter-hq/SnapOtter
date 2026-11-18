# Helpers shared by the launcher scripts. POSIX sh (busybox ash). Sourced,
# not run. Variables used inside functions start with _ (sh has no local).
# shellcheck shell=sh

# The scripts that source this file use these.
# shellcheck disable=SC2034
STATE=/run/snapotter-launcher
RUNTIMES=/runtimes
LIB=/opt/launcher

die() {
  # die STATUS MESSAGE
  printf '%s: %s\n' "${0##*/}" "$2" >&2
  exit "$1"
}

# A runtime_version from Plan 2: <image semver>-r<revision>, like 2.3.0-r1.
valid_version() {
  printf '%s\n' "$1" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+-r[1-9][0-9]*'
}

# Keys the shell may set. PUID and PGID never: entrypoint.sh would edit
# /etc/passwd on the read-only runtime and silently do nothing (spike A3).
valid_env_key() {
  case "$1" in PUID | PGID) return 1 ;; esac
  printf '%s\n' "$1" | grep -Eqx '(SNAPOTTER|EMBEDDED)_[A-Z0-9_]+|AUTH_ENABLED|PORT|HOST|NODE_ENV|WORKSPACE_PATH|CONCURRENT_JOBS|MAX_WORKER_THREADS|AI_SESSION_IDLE_TIMEOUT|REDIS_MAXMEMORY|MALLOC_ARENA_MAX|NODE_OPTIONS'
}

# Values are tokens, numbers, enums, paths and addresses. No quotes, spaces
# or shell syntax, so boot.sh can single-quote them safely. The one exception
# is NODE_OPTIONS' heap cap, which has an `=` but nothing else a shell would act on.
valid_env_value() {
  printf '%s\n' "$1" | grep -Eqx '[A-Za-z0-9._:/@+-]*|--max-old-space-size=[0-9]+'
}

# alive PID: the process exists and isn't a zombie. One read, so a process
# that exits between two checks can't pass as alive.
alive() {
  _state=$(awk '/^State:/ { print $2 }' "/proc/$1/status" 2>/dev/null)
  [ -n "$_state" ] && [ "$_state" != Z ] && [ "$_state" != X ]
}

# ns_init_pid: print the runtime's namespace init PID (as this distro sees
# it), or fail. It has to still be PID 1 of a child namespace, so a reused
# PID never gets signalled. Seen from the distro, that init's NSpid line has
# two PIDs, the distro's and 1.
ns_init_pid() {
  [ -r "$STATE/init.pid" ] || return 1
  _pid=$(cat "$STATE/init.pid")
  case "$_pid" in '' | *[!0-9]*) return 1 ;; esac
  alive "$_pid" || return 1
  [ "$(awk '/^NSpid:/ { print NF, $NF }' "/proc/$_pid/status" 2>/dev/null)" = "3 1" ] || return 1
  printf '%s\n' "$_pid"
}

# The cap on the distro's copy of the runtime log, the same as the shell's
# copy: past it the log moves to runtime.log.1 and starts again.
# shellcheck disable=SC2034
RUNLOG_MAX=10485760

# relay_log FILE MAX: write what's new in FILE, read through fd 4, to
# stdout. Once FILE is over MAX bytes, copy its newest whole lines that fit
# in MAX bytes to FILE.1 (a late check can find it well past MAX), empty it
# and reopen fd 4 at its start. The copy reads one byte more than MAX and
# drops up to the first newline, so it starts on a line boundary: the extra
# byte is that newline when the cut already falls on one. The runtime
# appends to FILE, so it carries on at the new end. Lines it writes between
# the last read and the truncation are lost, a window of a few syscalls once
# per MAX bytes.
relay_log() {
  cat <&4 || true
  _size=$(stat -c %s "$1" 2>/dev/null) || return 0
  [ "$_size" -gt "$2" ] || return 0
  # A failed copy still truncates: a full disk is when the space matters.
  tail -c "$(($2 + 1))" "$1" 2>/dev/null | sed 1d >"$1.1" 2>/dev/null || true
  cat <&4 || true
  : >"$1" || return 0
  exec 4<"$1"
}
