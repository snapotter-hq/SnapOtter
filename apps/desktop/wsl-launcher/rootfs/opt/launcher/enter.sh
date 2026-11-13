#!/bin/sh
# enter.sh RUNTIME_VERSION: PID 1 of the runtime's PID namespace, in its own
# mount namespace (boot.sh starts it through unshare). Builds the runtime's
# root (spec 4.2 Boot step 1) and execs entrypoint.sh, which execs /init, so
# s6-overlay ends up as PID 1 here.
set -eu
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
VER=$1
RT=$RUNTIMES/$VER

# Without the environment the API would start with no session token and the
# image's default ports, so refuse.
[ -r "$STATE/desktop.env" ] || die 66 "no launch environment"

# /proc is still the distro's at this point, so /proc/self/stat gives this
# process's PID outside the namespace, which is the one stop.sh signals. read
# is a builtin, so /proc/self is this shell and not a child it forked.
read -r _stat </proc/self/stat || die 1 "cannot read /proc/self/stat"
printf '%s\n' "${_stat%% *}" >"$STATE/init.pid" || die 1 "cannot write init.pid"

# Read-only runtime (spec 3.2 control 8). Root in this namespace could remount
# it; the parsers run as snapotter and can't.
mount --bind "$RT" "$RT"
mount -o remount,bind,ro "$RT"

mount -t proc -o nosuid,nodev,noexec proc "$RT/proc"
# rbind, not bind: a plain bind leaves out /sys/fs/cgroup, and the OCR memory
# gate then fails closed (packages/ai/src/runtime-resources.ts).
mount --rbind /sys "$RT/sys"
mount --rbind /dev "$RT/dev"
mount -t tmpfs -o nosuid,nodev,mode=1777,size=1g shm "$RT/dev/shm"
# /run must allow exec: s6-overlay execs its init from /run/s6 (spike A3).
mount -t tmpfs -o nosuid,nodev,exec,mode=755,size=128m run "$RT/run"
mount --bind /var/lib/snapotter/tmp "$RT/tmp"
mount --bind /data "$RT/data"
mount --bind /etc/resolv.conf "$RT/etc/resolv.conf"
# WSL2 GPU libraries and drivers, when this distro has them (spec 4.1 item 7).
if [ -d /usr/lib/wsl ]; then
  mount --rbind /usr/lib/wsl "$RT/usr/lib/wsl"
fi

install -m 600 "$STATE/desktop.env" "$RT/run/snapotter-desktop.env" || die 1 "cannot hand over the environment"
rm -f "$STATE/desktop.env"

# Docker's default umask, not boot.sh's.
umask 022
# A clean environment, as Docker gives the image. wsl.exe hands boot.sh
# WSL's own (LANG=en_US.UTF-8, which the runtime has no locale for and
# Redis 8 refuses to start under, WSL_DISTRO_NAME, WAYLAND_DISPLAY and more).
# shellcheck disable=SC2016
exec env -i HOME=/root /usr/sbin/chroot "$RT" /bin/sh -c '
  . /etc/snapotter/image-env
  [ -r /run/snapotter-desktop.env ] || {
    echo "enter: no launch environment" >&2
    exit 66
  }
  . /run/snapotter-desktop.env
  rm -f /run/snapotter-desktop.env
  # The read-only runtime cannot run ldconfig, so the WSL libraries go first
  # on the search path (spec 4.1 item 7).
  if [ -d /usr/lib/wsl/lib ]; then
    export LD_LIBRARY_PATH="/usr/lib/wsl/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  fi
  # s6 stage 3 syncs before it halts, so wsl --terminate finds clean disks.
  export S6_SYNC_DISKS=1
  exec /usr/local/bin/entrypoint.sh
'
