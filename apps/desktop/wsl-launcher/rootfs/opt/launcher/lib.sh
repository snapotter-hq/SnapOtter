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

# launcher_sums DIR: the checksum of every launcher file in DIR. The Dockerfile
# saves them as DIR/SHA256SUMS.
launcher_sums() {
  (cd "$1" && sha256sum -- * | grep -v ' SHA256SUMS$')
}

# launcher_intact DIR: DIR holds exactly the files the image was built with.
# The lists are compared whole, so a cut SHA256SUMS fails as well.
launcher_intact() {
  [ -s "$1/SHA256SUMS" ] && [ "$(launcher_sums "$1")" = "$(cat "$1/SHA256SUMS")" ]
}

# A runtime_version from Plan 2: <image semver>-r<revision>, like 2.3.0-r1.
valid_version() {
  printf '%s\n' "$1" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+-r[1-9][0-9]*'
}

# A runtime installed from a disk (rootfs-vhdx) has $RUNTIMES/<ver>.disk,
# holding its filesystem UUID, where an unpacked one has <ver>.complete.
valid_uuid() {
  printf '%s\n' "$1" | grep -Eqx '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
}

# disk_mount_valid VER MOUNTPOINT: the mount is read-only ext4 and holds
# runtime VER. An existing mount is never trusted on its path alone: a wrong
# disk, a failed umount or a writable mount must not pass as the runtime.
disk_mount_valid() {
  _info=$(findmnt -n -o FSTYPE,OPTIONS --mountpoint "$2" 2>/dev/null) || return 1
  _type=${_info%% *}
  _opts=${_info#* }
  [ "$_type" = ext4 ] || return 1
  case ",$_opts," in
    *,ro,*) ;;
    *) return 1 ;;
  esac
  grep -qx "$1" "$2/etc/snapotter/runtime-version" 2>/dev/null &&
    [ -f "$2/etc/snapotter/image-env" ] &&
    [ -d "$2/data" ] &&
    [ -d "$2/usr/lib/wsl" ]
}

# mount_disk VER UUID: mount the attached disk whose filesystem has UUID
# read-only at $RUNTIMES/VER, and check it holds runtime VER. Already mounted
# passes only if it still passes the same checks. The shell attaches the disk
# (wsl --mount --vhd --bare) before every start, and a started distro has none
# of its last run's mounts, so boot.sh calls this each time. Fails 67 when no
# attached disk has the UUID, 65 when the disk holds something else, 1 when a
# failed mount cannot be unmounted.
DISK_NOT_ATTACHED=67
mount_disk() {
  _mnt=$RUNTIMES/$1
  if mountpoint -q "$_mnt" 2>/dev/null; then
    if disk_mount_valid "$1" "$_mnt"; then
      return 0
    fi
    umount "$_mnt" 2>/dev/null || return 1
    return 65
  fi
  # No blkid cache: a cached answer can name a disk that has since gone.
  _dev=$(blkid -c /dev/null -U "$2" 2>/dev/null) || return "$DISK_NOT_ATTACHED"
  [ "$(blkid -c /dev/null -o value -s TYPE "$_dev" 2>/dev/null)" = ext4 ] || return 65
  # Read-only at the block layer too, for the whole VM: a mount option alone
  # gives way to a remount, and every distro sees the attached disk.
  blockdev --setro "$_dev" || return 1
  mkdir -p "$_mnt" || return 1
  # noload: nothing to replay, and no write to the disk to replay it.
  mount -t ext4 -o ro,noload "$_dev" "$_mnt" || return 1
  if ! disk_mount_valid "$1" "$_mnt"; then
    umount "$_mnt" 2>/dev/null || return 1
    return 65
  fi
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
# 3 the dentries and inodes too). The idle reclaim below uses it; the runtime
# is quiet by then, so the VM-wide sync has little to wait for.
drop_page_cache() {
  sync
  echo "${RECLAIM_MODE:-3}" >/proc/sys/vm/drop_caches 2>/dev/null
}

# Extract-time reclaim. Every distro shares one WSL kernel, so sync and
# drop_caches act on the whole VM: a sync waits on the dirty pages of the
# user's own distros and Docker Desktop too, and drop_caches evicts their
# cache. An extract therefore runs in a memory cgroup of its own where it can
# (extract_cgroup_enter): past memory.high the kernel reclaims that cgroup's
# pages, the tree tar is writing, and nobody else's, and slows tar to the
# disk's pace instead of letting 7 GB of cache pile up. Without one, tar's
# checkpoints run drop-cache.sh, which drops only clean pages (mode 1, no
# sync): the kernel's dirty limits and flusher already bound the dirty ones,
# and skipping the sync is what keeps each drop from stalling the VM.

# Per-extract cgroup: two distros extracting at once must not share one
# memory.high or cgroup.procs. Overridable so tests/unit.sh can point it at
# a directory.
EXTRACT_CGROUP=${EXTRACT_CGROUP:-/sys/fs/cgroup/snapotter-extract.$$}
DROP_CACHES=${DROP_CACHES:-/proc/sys/vm/drop_caches}
# memory.high for the extract (bytes). Enough for tar and a few hundred MB of
# dirty data in flight, a small share of any WSL memory cap.
EXTRACT_MEMORY_HIGH=1073741824

# extract_cgroup_enter: move this shell, and so everything it starts next,
# into EXTRACT_CGROUP under EXTRACT_MEMORY_HIGH. Fails, leaving the shell
# where it was, when there's no cgroup2 memory controller to use.
extract_cgroup_enter() {
  mkdir -p "$EXTRACT_CGROUP" 2>/dev/null || return 1
  # No memory.high means the parent doesn't hand the memory controller down.
  if [ ! -f "$EXTRACT_CGROUP/memory.high" ]; then
    rmdir "$EXTRACT_CGROUP" 2>/dev/null
    return 1
  fi
  if ! printf '%s\n' "$EXTRACT_MEMORY_HIGH" >"$EXTRACT_CGROUP/memory.high" 2>/dev/null ||
    ! printf '%s\n' "$$" >"$EXTRACT_CGROUP/cgroup.procs" 2>/dev/null; then
    rmdir "$EXTRACT_CGROUP" 2>/dev/null
    return 1
  fi
}

# extract_cgroup_leave: move this shell back to the parent cgroup and remove
# the extract's cgroup, so a later extract never inherits its limit or pages.
extract_cgroup_leave() {
  [ -e "$EXTRACT_CGROUP" ] || return 0
  _parent=${EXTRACT_CGROUP%/*}
  if [ -f "$EXTRACT_CGROUP/cgroup.procs" ] && [ -f "$_parent/cgroup.procs" ]; then
    printf '%s\n' "$$" >"$_parent/cgroup.procs" 2>/dev/null || true
  fi
  rmdir "$EXTRACT_CGROUP" 2>/dev/null || true
}

# drop_clean_cache: drop clean page cache only, without a sync.
drop_clean_cache() {
  echo 1 >"$DROP_CACHES" 2>/dev/null
}

# extract_reclaim_end IN_CGROUP: once the new tree is synced, hand back the
# cache it left (nothing reads it until the runtime boots). In the cgroup
# that is a memory.reclaim of only the extract's pages; otherwise one clean
# drop for the whole VM. memory.reclaim on the distro as a whole swaps the
# runtime out (why the idle reclaim uses drop_caches), but this cgroup holds
# nothing but the extract.
extract_reclaim_end() {
  if [ "$1" = yes ] && [ -f "$EXTRACT_CGROUP/memory.reclaim" ]; then
    _current=$(cat "$EXTRACT_CGROUP/memory.current" 2>/dev/null) || _current=0
    case "$_current" in '' | *[!0-9]*) _current=0 ;; esac
    # The kernel answers EAGAIN when it frees less than asked, which is
    # expected for whatever is still in use.
    [ "$_current" -eq 0 ] || printf '%s\n' "$_current" >"$EXTRACT_CGROUP/memory.reclaim" 2>/dev/null || true
    extract_cgroup_leave
    return 0
  fi
  extract_cgroup_leave
  drop_clean_cache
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
