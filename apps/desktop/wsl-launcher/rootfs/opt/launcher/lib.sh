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
  printf '%s\n' "$1" | grep -Eqx '(SNAPOTTER|EMBEDDED)_[A-Z0-9_]+|AUTH_ENABLED|PORT|HOST|NODE_ENV|WORKSPACE_PATH|CONCURRENT_JOBS|MAX_WORKER_THREADS|AI_SESSION_IDLE_TIMEOUT|AI_SIDECAR_IDLE_TIMEOUT|REDIS_MAXMEMORY|MALLOC_ARENA_MAX|NODE_OPTIONS'
}

# Values are tokens, numbers, enums, paths and addresses. No quotes, spaces
# or shell syntax, so boot.sh can single-quote them safely. The one exception
# is NODE_OPTIONS' heap cap, which has an `=` but nothing else a shell would act on.
valid_env_value() {
  printf '%s\n' "$1" | grep -Eqx '[A-Za-z0-9._:/@+-]*|--max-old-space-size=[0-9]+'
}

# alive PID: the process exists and isn't a zombie. One read, so a process
# that exits between two checks can't pass as alive. Builtins only: a child
# process here (awk, say) would die to the same hangup that stops boot.sh, and
# read as a dead runtime.
alive() {
  _path=/proc/$1/status
  _state=
  while IFS= read -r _line; do
    case $_line in
      State:*)
        # shellcheck disable=SC2086
        set -- $_line
        _state=${2:-}
        break
        ;;
    esac
  done 2>/dev/null <"$_path"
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

# Page-cache reclaim. WSL2 hands guest memory back to Windows only once the
# guest has freed it, and the page cache that unpacking a 7 GB runtime (or a
# long job) leaves behind counts as used however idle the VM is. Writing to
# drop_caches works whatever the user's autoMemoryReclaim says, and only
# clean pages go: nothing the runtime holds in memory is touched.

# The cache has to be at least this big (kB) before a drop is worth the
# refaults of whatever the next request reads again.
RECLAIM_MIN_KB=262144

# cache_kb: page cache and buffers, in kB.
cache_kb() {
  awk '/^(Cached|Buffers):/ { s += $2 } END { print s + 0 }' /proc/meminfo
}

# drop_page_cache: flush dirty pages, then drop the clean ones (and with mode
# 3 the dentries and inodes too).
drop_page_cache() {
  sync
  echo "${RECLAIM_MODE:-3}" >/proc/sys/vm/drop_caches 2>/dev/null
}

# busy_ticks: CPU ticks every process of this distro has spent, children that
# exited included. The distro holds nothing but the launcher and the runtime
# (WSL gives each distro its own PID namespace), so a flat count means the
# runtime is idle. Field 14 on is utime, stime, cutime, cstime; stripping the
# "pid (comm) " prefix, whose name can hold spaces, makes them $12 to $15.
busy_ticks() {
  awk '{ sub(/^.*\) /, ""); s += $12 + $13 + $14 + $15 } END { print s + 0 }' /proc/[0-9]*/stat 2>/dev/null
}

# Reclaim policy, driven by reclaim_tick once every RECLAIM_TICK_S seconds.
RECLAIM_TICK_S=30
# More than this many ticks of CPU in one interval (1.5 s of a 30 s one)
# counts as busy.
RECLAIM_BUSY_TICKS=150
# Quiet intervals in a row before a drop (3 minutes).
RECLAIM_QUIET_TICKS=6
# Never drop again sooner than this after a drop (seconds).
RECLAIM_MIN_GAP_S=600

# The reclaim state lives in these variables of the caller's shell.
reclaim_init() {
  reclaim_ticks=$(busy_ticks)
  reclaim_quiet=0
  # A fresh runtime has just read its files, so it owes one drop.
  reclaim_dirty=yes
  reclaim_last=-$RECLAIM_MIN_GAP_S
}

# reclaim_tick NOW: one interval has passed. Drops the cache once the runtime
# has been quiet for RECLAIM_QUIET_TICKS intervals after some activity (the
# start, or a job), so it never drops on a busy runtime, and never twice
# within RECLAIM_MIN_GAP_S. Prints "reclaim: ..." when it drops.
reclaim_tick() {
  _now=$1
  _ticks=$(busy_ticks)
  _delta=$((_ticks - reclaim_ticks))
  reclaim_ticks=$_ticks
  if [ "$_delta" -gt "$RECLAIM_BUSY_TICKS" ] || [ "$_delta" -lt "-$RECLAIM_BUSY_TICKS" ]; then
    reclaim_quiet=0
    reclaim_dirty=yes
    return 0
  fi
  reclaim_quiet=$((reclaim_quiet + 1))
  [ "$reclaim_dirty" = yes ] || return 0
  [ "$reclaim_quiet" -ge "$RECLAIM_QUIET_TICKS" ] || return 0
  [ $((_now - reclaim_last)) -ge "$RECLAIM_MIN_GAP_S" ] || return 0
  reclaim_dirty=no
  _before=$(cache_kb)
  [ "$_before" -ge "$RECLAIM_MIN_KB" ] || return 0
  reclaim_last=$_now
  drop_page_cache || return 0
  printf 'reclaim: dropped the page cache, %s kB to %s kB\n' "$_before" "$(cache_kb)"
}
