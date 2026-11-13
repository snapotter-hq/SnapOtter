#!/bin/sh
# Facts about the running runtime, as key=value lines (Plan 5 W17). Runs in
# the SnapOtter launcher distro (busybox ash plus util-linux) as root. The
# only write it tries is the read-only probe, which must fail.
#   ssh windows 'wsl.exe -d SnapOtter -u root -- sh -s RV PORT' < inspect-runtime.sh
RV=$1
PORT=$2
# shellcheck source=/dev/null
. /opt/launcher/lib.sh
/opt/launcher/status.sh
INIT=$(ns_init_pid) || {
  echo "init=none"
  exit 0
}
RT=$RUNTIMES/$RV
in_ns() { nsenter -t "$INIT" -m "$@"; }
in_root() { nsenter -t "$INIT" -m -p --fork chroot "$RT" "$@"; }
fstype() {
  # fstype MOUNTPOINT, as the runtime's mount namespace sees it.
  # shellcheck disable=SC2016
  in_ns awk -v p="$1" '$5 == p { for (i = 7; i <= NF; i++) if ($i == "-") { print $(i + 1); exit } }' /proc/self/mountinfo
}
echo "init=$INIT"
echo "nspid=$(awk '/^NSpid:/ { print NF, $NF }' "/proc/$INIT/status")"
for ns in mnt pid; do
  if [ "$(readlink "/proc/$INIT/ns/$ns")" != "$(readlink "/proc/self/ns/$ns")" ]; then
    echo "own_${ns}_ns=yes"
  else
    echo "own_${ns}_ns=no"
  fi
done
echo "pid1=$(in_ns cat "$RT/proc/1/comm")"
if in_root sh -c 'touch /usr/.ro-probe' 2>/dev/null; then
  in_root rm -f /usr/.ro-probe
  echo "root=rw"
else
  echo "root=ro"
fi
echo "root_fs=$(fstype "$RT")"
echo "ld_library_path=$(in_ns cat "$RT/run/s6/container_environment/LD_LIBRARY_PATH" 2>/dev/null)"
echo "cgroup_in_chroot=$(in_root sh -c 'grep -c " /sys/fs/cgroup " /proc/self/mountinfo')"
echo "cgroup_fs=$(fstype "$RT/sys/fs/cgroup")"
echo "cgroup_memory_max=$(in_root cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unreadable)"
echo "tmp_fs=$(fstype "$RT/tmp")"
echo "run_fs=$(fstype "$RT/run")"
echo "shm_fs=$(fstype "$RT/dev/shm")"
echo "data_fs=$(fstype "$RT/data")"
echo "libcuda=$([ -e /usr/lib/wsl/lib/libcuda.so.1 ] && echo yes || echo no)"
echo "env_handed_over=$([ -e "$STATE/desktop.env" ] && echo left-behind || echo gone)"
HEX=$(printf '%04X' "$PORT")
echo "listen=$(awk -v h=":$HEX" 'FNR > 1 && $4 == "0A" && substr($2, length($2) - 4) == h { print $2 }' /proc/net/tcp /proc/net/tcp6 | tr '\n' ' ')"
