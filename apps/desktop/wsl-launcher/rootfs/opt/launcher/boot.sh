#!/bin/sh
# boot.sh RUNTIME_VERSION
#
# The shell starts it as `wsl.exe -d SnapOtter -u root -- /opt/launcher/boot.sh <ver>`
# (spec 4.2 Boot). Stdin: KEY=VALUE lines, one empty line, then the pipe stays
# open for the runtime's whole life. EOF means the shell is gone, or wants the
# runtime stopped, and boot.sh stops it. SIGTERM, SIGINT and SIGHUP stop it
# the same way. That keeps the session token off every command line, Windows
# and Linux.
#
# When wsl.exe is killed (a crashed shell), boot.sh gets EOF and SIGHUP
# within about 0.15 s, and every later write to its stdout or stderr fails
# (W4 P8). So once the runtime runs, boot.sh ignores SIGPIPE and no write of
# its may stop it. The runtime runs in its own session, out of reach of the
# hangup, and writes to RUNLOG on the distro's disk, so a dead pipe never
# reaches s6. boot.sh relays RUNLOG to its stdout while it lives, and caps
# it at RUNLOG_MAX with one rotated copy.
set -eu
umask 077
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh

VER=${1:-}
valid_version "$VER" || die 64 "bad runtime version"
DISK=
if [ -f "$RUNTIMES/$VER.disk" ]; then
  DISK=$(cat "$RUNTIMES/$VER.disk")
  valid_uuid "$DISK" || die 65 "runtime $VER has a bad disk marker"
elif [ ! -f "$RUNTIMES/$VER.complete" ]; then
  die 65 "runtime $VER is not installed"
fi

mkdir -p "$STATE"
chmod 700 "$STATE"
# One runtime at a time. Fd 9 is inherited by everything boot.sh starts, so
# the lock stays held until the last process of a runtime is gone.
exec 9>"$STATE/boot.lock" || die 1 "cannot open the boot lock"
flock -n 9 || die 75 "a runtime is already running"
# remove.sh keeps this one and may delete any other.
printf '%s\n' "$VER" >"$STATE/boot.version" || die 1 "cannot write the launcher state"
if [ -n "$DISK" ]; then
  rc=0
  mount_disk "$VER" "$DISK" || rc=$?
  case $rc in
    0) ;;
    "$DISK_NOT_ATTACHED") die "$DISK_NOT_ATTACHED" "the disk of runtime $VER is not attached" ;;
    65) die 65 "the disk attached for $VER holds no runtime $VER" ;;
    *) die 1 "cannot mount the disk of runtime $VER" ;;
  esac
fi

# The environment file holds the session token. enter.sh moves it into the
# runtime; whatever path boot.sh leaves by, no copy stays behind.
ENVFILE="$STATE/desktop.env"
trap 'rm -f "$ENVFILE"' EXIT
# Before the runtime exists, a signal only has to end boot.sh.
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP
: >"$ENVFILE" || die 1 "cannot write the environment file"
ended=no
token=no
while IFS= read -r line; do
  if [ -z "$line" ]; then
    ended=yes
    break
  fi
  key=${line%%=*}
  value=${line#*=}
  [ "$key" != "$line" ] || die 66 "environment line without ="
  valid_env_key "$key" || die 66 "environment key not allowed: $key"
  valid_env_value "$value" || die 66 "environment value not allowed for $key"
  if [ "$key" = SNAPOTTER_DESKTOP_TOKEN ] && [ -n "$value" ]; then
    token=yes
  fi
  printf "export %s='%s'\n" "$key" "$value" >>"$ENVFILE" || die 1 "cannot write the environment file"
done
[ "$ended" = yes ] || die 66 "stdin closed before the end of the environment"
# Without the session token the API would serve the window's origin with no
# credential check, so refuse instead of booting.
[ "$token" = yes ] || die 66 "the environment has no SNAPOTTER_DESKTOP_TOKEN"

# A runtime killed hard leaves postmaster.pid, and a fresh PID namespace can
# give its old PID to a live process of this boot, which keeps Postgres from
# starting (spike A6 finding 1). Nothing of an older runtime is alive while
# this lock is held.
rm -f /data/postgres/postmaster.pid

# /tmp for the runtime: on the distro's disk, emptied every launch. A tmpfs
# would hold uploads and intermediates in WSL's shared memory (spec 9). The
# one exception is tsx's transform cache (about 5 MB, keyed by file content):
# rebuilding it costs 3 s of every start on a slow laptop. It stays only for
# the runtime version that wrote it, so an update starts it afresh.
RT_TMP=/var/lib/snapotter/tmp
if [ "$(cat "$RT_TMP/.runtime-version" 2>/dev/null)" = "$VER" ]; then
  find "$RT_TMP" -mindepth 1 -maxdepth 1 ! -name 'tsx-*' ! -name .runtime-version -exec rm -rf {} +
else
  rm -rf "$RT_TMP"
fi
mkdir -p "$RT_TMP"
printf '%s\n' "$VER" >"$RT_TMP/.runtime-version"
chmod 1777 "$RT_TMP"

rm -f "$STATE/init.pid"
RUNLOG=/var/lib/snapotter/runtime.log
: >"$RUNLOG" || die 1 "cannot write the runtime log"
# From here a signal asks for a stop, which the loop below carries out. The
# trap only sets a flag, so a second signal can't cut a stop short.
stop_requested=no
trap 'stop_requested=yes' TERM INT HUP
# setsid execs unshare here (a background job is no process group leader),
# so $! is the runtime; -w covers the case where it has to fork.
setsid -w unshare --mount --pid --fork --propagation private "$LIB/enter.sh" "$VER" \
  </dev/null >>"$RUNLOG" 2>&1 &
NS=$!
# Fd 4 reads RUNLOG; each relay carries on from where the last one stopped.
exec 4<"$RUNLOG"
relay() { relay_log "$RUNLOG" "$RUNLOG_MAX"; }

# A background job's stdin is /dev/null unless redirected, so hand the
# lifetime pipe to the watcher through fd 3.
exec 3<&0
(exec cat >/dev/null 2>&1) <&3 &
WATCH=$!
exec 3<&- 0</dev/null
# Set after the runtime and the watcher start, so neither inherits it.
trap '' PIPE

# The loop wakes on events instead of polling once a second: a stop signal,
# the watcher or the runtime exiting (SIGCHLD) all interrupt the wait below,
# so none of them waits for a timer. The timer only serves the log relay, and
# it backs off while the log is quiet.
trap ':' CHLD
RELAY_MIN_S=1
RELAY_MAX_S=10
interval=$RELAY_MIN_S
last_size=-1
reclaim_init
reclaim_at=$(date +%s)
stopping=no
while alive "$NS"; do
  relay
  size=$(stat -c %s "$RUNLOG" 2>/dev/null) || size=0
  if [ "$size" != "$last_size" ]; then
    last_size=$size
    interval=$RELAY_MIN_S
  elif [ "$interval" -lt "$RELAY_MAX_S" ]; then
    interval=$((interval * 2 > RELAY_MAX_S ? RELAY_MAX_S : interval * 2))
  fi
  if [ "$stopping" = no ]; then
    if [ "$stop_requested" = yes ] || ! alive "$WATCH"; then
      stopping=yes
      printf 'boot: stopping the runtime\n' >&2 || true
    fi
  fi
  # Again on every pass until the runtime is gone: a stop that came before
  # enter.sh wrote init.pid, or a stop.sh that was itself killed, still ends
  # with the runtime down.
  if [ "$stopping" = yes ]; then
    "$LIB/stop.sh" 15 || true
    interval=$RELAY_MIN_S
  else
    now=$(date +%s)
    if [ $((now - reclaim_at)) -ge "$RECLAIM_TICK_S" ]; then
      reclaim_at=$now
      reclaim_tick "$now" || true
    fi
  fi
  # No fd 9 and no output for the timer, so it can't hold the boot lock or
  # the pipe if it outlives an interrupted wait. It is never killed: its
  # SIGCHLD would wake the next wait and the loop would spin.
  (
    exec 9>&-
    exec sleep "$interval"
  ) >/dev/null 2>&1 &
  wait $! || true
done

set +e
# A trapped signal interrupts wait with a status over 128 while the child is
# still there to reap, so wait until it's really gone.
while :; do
  wait "$NS"
  rc=$?
  kill -0 "$NS" 2>/dev/null || break
done
kill "$WATCH" 2>/dev/null
rm -f "$STATE/init.pid"
relay
printf 'boot: runtime exited with status %s\n' "$rc" >&2
exit "$rc"
