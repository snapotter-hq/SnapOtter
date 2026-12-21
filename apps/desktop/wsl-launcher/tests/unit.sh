#!/bin/sh
# Unit tests for lib.sh, run inside the launcher image:
#   docker run --rm -v "$PWD/tests:/tests:ro" so-p5-launcher:test sh /tests/unit.sh
set -u
# shellcheck source-path=SCRIPTDIR source=../rootfs/opt/launcher/lib.sh
. /opt/launcher/lib.sh

failed=0
check() {
  # check NAME EXPECTED ACTUAL
  if [ "$2" = "$3" ]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s: expected %s, got %s\n' "$1" "$2" "$3"
    failed=1
  fi
}
result() { if "$@"; then printf 'accept'; else printf 'reject'; fi; }

for v in 2.3.0-r1 10.20.30-r12; do check "version $v" accept "$(result valid_version "$v")"; done
for v in '' 2.3.0 2.3.0-r0 2.3-r1 ../2.3.0-r1 2.3.0-r1/x '2.3.0-r1 x' v2.3.0-r1; do
  check "version '$v'" reject "$(result valid_version "$v")"
done

for u in 4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c 00000000-0000-0000-0000-000000000000; do
  check "uuid $u" accept "$(result valid_uuid "$u")"
done
for u in '' 4B0C7A52-1F3E-5D6A-9B8C-0D1E2F3A4B5C 4b0c7a521f3e5d6a9b8c0d1e2f3a4b5c 4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5 \
  '4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c x' '../4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c'; do
  check "uuid '$u'" reject "$(result valid_uuid "$u")"
done

while IFS= read -r case_line; do
  case "$case_line" in '' | '#'*) continue ;; esac
  want=${case_line%%|*}
  line=${case_line#*|}
  got=accept
  key=${line%%=*}
  value=${line#*=}
  if [ "$key" = "$line" ]; then
    got=reject
  elif ! valid_env_key "$key" || ! valid_env_value "$value"; then
    got=reject
  fi
  check "env '$line'" "$want" "$got"
done </tests/env-cases.txt

check "alive self" accept "$(result alive "$$")"
check "alive nonsense" reject "$(result alive 999999999)"
check "init pid absent" reject "$(result ns_init_pid)"

# A live PID that isn't a namespace init (a reused PID) must never pass.
STATE=$(mktemp -d)
printf '%s\n' "$$" >"$STATE/init.pid"
check "init pid of a plain process" reject "$(result ns_init_pid)"
printf 'x1\n' >"$STATE/init.pid"
check "init pid not a number" reject "$(result ns_init_pid)"
rm -rf "$STATE"

# relay_log passes new lines on, and past the cap rotates the log once and
# keeps reading what the writer appends after.
D=$(mktemp -d)
LOG=$D/runtime.log
: >"$LOG"
exec 4<"$LOG"
printf 'one\n' >>"$LOG"
check "relay under the cap" one "$(relay_log "$LOG" 100)"
check "under the cap nothing rotates" absent "$([ -e "$LOG.1" ] && echo present || echo absent)"
head -c 200 /dev/zero | tr '\0' x >>"$LOG"
printf '\n' >>"$LOG"
relay_log "$LOG" 100 >"$D/out"
check "relay over the cap passes the new bytes" 201 "$(wc -c <"$D/out" | tr -d ' ')"
check "a line longer than the cap leaves no torn copy" 0 "$(wc -c <"$LOG.1" | tr -d ' ')"
check "the log starts again empty" 0 "$(wc -c <"$LOG" | tr -d ' ')"
printf 'two\n' >>"$LOG"
check "relay reads the restarted log from its start" two "$(relay_log "$LOG" 100)"
exec 4<&-
rm -rf "$D"

# The rotated copy starts on a line boundary and stays within the cap,
# whether the cut falls mid-line or exactly on a newline.
rotate_lines() {
  # rotate_lines [LINE]: 20 ten-byte lines then LINE, relayed with a 100 cap.
  : >"$LOG"
  exec 4<"$LOG"
  _i=0
  while [ "$_i" -lt 20 ]; do
    printf '%09d\n' "$_i" >>"$LOG"
    _i=$((_i + 1))
  done
  [ -z "$1" ] || printf '%s\n' "$1" >>"$LOG"
  relay_log "$LOG" 100 >/dev/null
  exec 4<&-
}
D=$(mktemp -d)
LOG=$D/runtime.log
rotate_lines ''
check "a cut on a newline keeps the cap" 100 "$(wc -c <"$LOG.1" | tr -d ' ')"
check "a cut on a newline starts at that line" 000000010 "$(head -n 1 "$LOG.1")"
rotate_lines tail6
check "a mid-line cut stays under the cap" 96 "$(wc -c <"$LOG.1" | tr -d ' ')"
check "a mid-line cut drops the torn line" 000000011 "$(head -n 1 "$LOG.1")"
check "a mid-line cut keeps the newest line" tail6 "$(tail -n 1 "$LOG.1")"
rm -rf "$D"

# Page-cache reclaim policy. The probes are replaced by fakes: a script of
# CPU tick totals, a cache size, and a counter for the drops.
check "busy_ticks is a number" accept "$(case "$(busy_ticks)" in '' | *[!0-9]*) echo reject ;; *) echo accept ;; esac)"
check "cache_kb is a number" accept "$(case "$(cache_kb)" in '' | *[!0-9]*) echo reject ;; *) echo accept ;; esac)"
TICKS=0
CACHE=1000000
DROPS=0
busy_ticks() { printf '%s\n' "$TICKS"; }
cache_kb() { printf '%s\n' "$CACHE"; }
drop_page_cache() { DROPS=$((DROPS + 1)); CACHE=1000; }
tick() {
  # tick TICKS_SPENT NOW: one interval in which the runtime spent this many ticks.
  TICKS=$((TICKS + $1))
  reclaim_tick "$2" >/dev/null
}
reclaim_init
for n in 1 2 3 4 5; do tick 5 $((n * 30)); done
check "five quiet intervals drop nothing" 0 "$DROPS"
tick 5 180
check "the sixth quiet interval drops once" 1 "$DROPS"
CACHE=1000000
for n in 7 8 9 10 11 12 13 14 15; do tick 5 $((n * 30)); done
check "quiet with nothing new to reclaim drops nothing more" 1 "$DROPS"
CACHE=1000000
tick 400 480
for n in 17 18 19 20 21 22; do tick 5 $((n * 30)); done
check "after a job it holds off inside the gap" 1 "$DROPS"
tick 5 780
check "and drops once the gap has passed" 2 "$DROPS"
CACHE=1000000
tick 400 810
for n in 28 29 30 31 32 33; do tick 5 $((n * 30)); done
check "a drop never comes sooner than the gap after the last" 2 "$DROPS"
tick 5 1380
check "it comes once the gap has passed" 3 "$DROPS"
reclaim_init
CACHE=1000
for n in 1 2 3 4 5 6; do tick 5 $((2000 + n * 30)); done
check "a small cache is left alone" 3 "$DROPS"
reclaim_init
CACHE=1000000
for n in 1 2 3 4 5; do tick 400 $((3000 + n * 30)); done
check "a runtime that stays busy is never dropped on" 3 "$DROPS"

# mount_disk, with the block tools replaced by functions that log what they
# were asked. Run in subshells so the stubs stay there.
D=$(mktemp -d)
disk_case() {
  # disk_case MOUNTED BLKID_DEV TYPE VERSION_IN_DISK [FSTYPE] [OPTIONS] [UMOUNT_RC]:
  # prints the status, then the calls.
  (
    RUNTIMES=$D/rt
    rm -rf "$RUNTIMES" "$D/calls"
    mkdir -p "$RUNTIMES"
    MOUNTED=$1 DEV=$2 TYPE=$3 INSIDE=$4
    DISK_FS=${5:-ext4} DISK_OPTS=${6:-ro,noload} UMOUNT_RC=${7:-0}
    mountpoint() { [ "$1" = -q ] && shift; [ "$MOUNTED" = yes ]; }
    findmnt() { printf '%s %s\n' "$DISK_FS" "$DISK_OPTS"; }
    blkid() {
      echo "blkid $*" >>"$D/calls"
      case "$*" in
        *-U*) [ -n "$DEV" ] && echo "$DEV" ;;
        *TYPE*) echo "$TYPE" ;;
      esac
    }
    blockdev() { echo "blockdev $*" >>"$D/calls"; }
    populate() {
      mkdir -p "$1/etc/snapotter" "$1/data" "$1/usr/lib/wsl"
      echo "$INSIDE" >"$1/etc/snapotter/runtime-version"
      : >"$1/etc/snapotter/image-env"
    }
    mount() {
      echo "mount $*" >>"$D/calls"
      populate "$6"
    }
    umount() { echo "umount $*" >>"$D/calls"; return "$UMOUNT_RC"; }
    [ "$MOUNTED" != yes ] || populate "$RUNTIMES/0.0.9-r2"
    rc=0
    mount_disk 0.0.9-r2 4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c || rc=$?
    printf '%s|%s\n' "$rc" "$(tr '\n' ';' <"$D/calls" 2>/dev/null)"
  )
}
U=4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c
check "a valid mounted disk is left as it is" "0|" "$(disk_case yes /dev/sdc ext4 0.0.9-r2)"
check "a mounted disk of another version is rejected and unmounted" \
  "65|umount $D/rt/0.0.9-r2;" "$(disk_case yes '' ext4 0.0.9-r3)"
check "a mounted disk that is writable is rejected and unmounted" \
  "65|umount $D/rt/0.0.9-r2;" "$(disk_case yes '' ext4 0.0.9-r2 ext4 rw)"
check "a mounted disk that is not ext4 is rejected and unmounted" \
  "65|umount $D/rt/0.0.9-r2;" "$(disk_case yes '' ext4 0.0.9-r2 vfat ro)"
check "a failed unmount of a bad mount is an error" \
  "1|umount $D/rt/0.0.9-r2;" "$(disk_case yes '' ext4 0.0.9-r3 ext4 ro 1)"
check "a disk nobody attached" "$DISK_NOT_ATTACHED|blkid -c /dev/null -U $U;" "$(disk_case no '' ext4 0.0.9-r2)"
check "a disk that is not ext4 is never mounted" "65|blkid -c /dev/null -U $U;blkid -c /dev/null -o value -s TYPE /dev/sdc;" \
  "$(disk_case no /dev/sdc vfat 0.0.9-r2)"
check "the disk is read-only below the mount, and mounted ro without a replay" \
  "0|blkid -c /dev/null -U $U;blkid -c /dev/null -o value -s TYPE /dev/sdc;blockdev --setro /dev/sdc;mount -t ext4 -o ro,noload /dev/sdc $D/rt/0.0.9-r2;" \
  "$(disk_case no /dev/sdc ext4 0.0.9-r2)"
check "a disk of another version is unmounted again" 65 "$(disk_case no /dev/sdc ext4 0.0.9-r3 | cut -d '|' -f 1)"
check "and the mount goes" yes "$(disk_case no /dev/sdc ext4 0.0.9-r3 | grep -q "umount $D/rt/0.0.9-r2;" && echo yes)"
check "a failed cleanup unmount of a wrong disk is an error" 1 \
  "$(disk_case no /dev/sdc ext4 0.0.9-r3 ext4 ro 1 | cut -d '|' -f 1)"
rm -rf "$D"

# Extract-time reclaim, against files standing in for the cgroup and for
# drop_caches.
D=$(mktemp -d)
case "$EXTRACT_CGROUP" in
  /sys/fs/cgroup/snapotter-extract.*) check "the extract cgroup is per process" "$$" "${EXTRACT_CGROUP##*.}" ;;
  *) check "the extract cgroup is per process" "per-process" "$EXTRACT_CGROUP" ;;
esac
EXTRACT_CGROUP=$D/cg
DROP_CACHES=$D/drop_caches
: >"$DROP_CACHES"
: >"$D/cgroup.procs"
# A real cgroupfs lets rmdir remove the directory with its virtual files
# still listed; a temp directory needs the files gone too.
rmdir() {
  [ -d "$1" ] || return 1
  [ ! -f "$1/memory.reclaim" ] || cat "$1/memory.reclaim" >"$D/reclaim"
  command rm -rf "$1"
}
check "no memory controller, no extract cgroup" reject "$(result extract_cgroup_enter)"
check "and no empty cgroup left behind" absent "$([ -e "$EXTRACT_CGROUP" ] && echo present || echo absent)"
extract_reclaim_end no
check "without a cgroup the end drops clean pages only" 1 "$(cat "$DROP_CACHES")"
: >"$DROP_CACHES"
DROP_CACHES=$DROP_CACHES sh /opt/launcher/drop-cache.sh
check "a checkpoint drops clean pages only" 1 "$(cat "$DROP_CACHES")"
check "and never syncs the whole VM" 0 "$(grep -c '^ *sync' /opt/launcher/drop-cache.sh)"
mkdir -p "$EXTRACT_CGROUP"
: >"$EXTRACT_CGROUP/memory.high"
: >"$EXTRACT_CGROUP/cgroup.procs"
check "a memory controller takes the extract" accept "$(result extract_cgroup_enter)"
check "under its memory.high" "$EXTRACT_MEMORY_HIGH" "$(cat "$EXTRACT_CGROUP/memory.high")"
check "with this shell in it" "$$" "$(cat "$EXTRACT_CGROUP/cgroup.procs")"
: >"$DROP_CACHES"
: >"$D/reclaim"
printf '5000\n' >"$EXTRACT_CGROUP/memory.current"
: >"$EXTRACT_CGROUP/memory.reclaim"
extract_reclaim_end yes
check "in the cgroup the end reclaims what it holds" 5000 "$(cat "$D/reclaim")"
check "and moves this shell back to the parent" "$$" "$(cat "$D/cgroup.procs")"
check "and removes the extract cgroup" absent "$([ -e "$EXTRACT_CGROUP" ] && echo present || echo absent)"
check "and leaves the rest of the VM's cache alone" "" "$(cat "$DROP_CACHES")"
mkdir -p "$EXTRACT_CGROUP"
: >"$EXTRACT_CGROUP/memory.high"
: >"$EXTRACT_CGROUP/cgroup.procs"
check "a second extract takes its own cgroup" accept "$(result extract_cgroup_enter)"
: >"$D/reclaim"
printf '0\n' >"$EXTRACT_CGROUP/memory.current"
: >"$EXTRACT_CGROUP/memory.reclaim"
extract_reclaim_end yes
check "an empty cgroup asks for no reclaim" "" "$(cat "$D/reclaim")"
check "and is removed too" absent "$([ -e "$EXTRACT_CGROUP" ] && echo present || echo absent)"
rm -rf "$D"

exit "$failed"
