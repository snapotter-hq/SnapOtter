#!/bin/sh
# Guest init for the macOS runtime VM. The kernel runs it as PID 1
# (init=/opt/snapotter-vm/vm-init.sh). It mounts what s6-overlay and the OCR
# memory gate need, finds the data disk by its serial, brings up the gvproxy
# network, loads the launch environment, and execs entrypoint.sh, which makes
# s6-overlay PID 1 as in the container. It never uses set -e: PID 1 exiting
# panics the kernel, so failures go through fail(), which powers the VM off.
# Every line it prints starts with "vm-init:" so the console log is easy to grep.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
VM=/opt/snapotter-vm

say() { printf 'vm-init: %s\n' "$*"; }
on_cmdline() {
  case " $(cat /proc/cmdline) " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}
fail() {
  say "FATAL: $*"
  sync
  sleep 2
  echo o > /proc/sysrq-trigger
  sleep 30
  exit 1
}
# vfkit's deviceId= is the virtio serial, so disks never depend on vda/vdb order.
disk_by_serial() {
  for b in /sys/block/vd*; do
    [ "$(cat "$b/serial" 2> /dev/null)" = "$1" ] || continue
    printf '/dev/%s\n' "${b##*/}"
    return 0
  done
  return 1
}

# 1. Pseudo filesystems. initramfs-tools already moved /proc, /sys, /dev and
# /run onto the new root, so most of these are no-ops.
mountpoint -q /proc || mount -t proc -o nosuid,nodev,noexec proc /proc
mountpoint -q /sys || mount -t sysfs -o nosuid,nodev,noexec sysfs /sys
mountpoint -q /dev || mount -t devtmpfs -o nosuid,mode=0755 devtmpfs /dev
# Without cgroup2 the OCR memory gate fails closed (memory-capacity-unknown).
mount -t cgroup2 -o nosuid,nodev,noexec cgroup2 /sys/fs/cgroup || fail "cgroup2 mount"
mkdir -p /dev/pts /dev/shm
mountpoint -q /dev/pts || mount -t devpts -o nosuid,noexec,gid=5,mode=0620 devpts /dev/pts
mount -t tmpfs -o nosuid,nodev,mode=1777,size=1g shm /dev/shm || fail "/dev/shm mount"
# s6-overlay runs its supervisor from /run, and initramfs-tools mounted it noexec.
if mountpoint -q /run; then
  mount -o remount,exec,nosuid,nodev /run || fail "/run remount"
else
  mount -t tmpfs -o nosuid,nodev,mode=0755 run /run || fail "/run mount"
fi
mount -t tmpfs -o nosuid,nodev,mode=1777 tmp /tmp || fail "/tmp mount"
say "root $(awk '$2 == "/" { print $1, $4 }' /proc/mounts)"

# 2. Data disk. Formatting needs the cmdline flag AND a disk with no
# signature at all (blkid -p exit 2), so a stale flag can't wipe a library.
data=$(disk_by_serial snapotter-data) || fail "no disk with serial snapotter-data"
if on_cmdline snapotter.format_data=1; then
  blkid -p "$data" > /dev/null 2>&1
  probe=$?
  if [ "$probe" -eq 2 ]; then
    say "formatting $data"
    mkfs.ext4 -q -L snapotter-data -E lazy_itable_init=1,lazy_journal_init=1 "$data" || fail "mkfs.ext4 $data"
  else
    say "snapotter.format_data=1 ignored: blkid -p exit $probe on $data"
  fi
fi
# noinit_itable: zeroing inode tables in the background would fill the sparse
# data.img on the Mac with zeros its holes already read back as.
mount -t ext4 -o rw,noatime,nosuid,nodev,noinit_itable "$data" /data || fail "mount $data on /data"
if [ ! -f /data/.swapfile ]; then
  { fallocate -l 2G /data/.swapfile && chmod 600 /data/.swapfile && mkswap /data/.swapfile > /dev/null; } || fail "swap file"
fi
swapon /data/.swapfile 2> /dev/null || say "WARNING: swapon failed"

# 3. Network for gvproxy: lo up, eth0 192.168.127.2/24, gateway and DNS .1.
# The image has no ip, busybox or DHCP client, so the image's Python does it.
python3 -I "$VM/vm-net.py" 192.168.127.2/24 192.168.127.1 || fail "network setup"
hostname snapotter

# 4. Environment: the image's ENV and WORKDIR, which docker export drops, then
# the launch environment from the read-only disk with serial snapotter-env:
# KEY=VALUE lines padded with NUL bytes. Values go through export untouched, so
# nothing in them is expanded or run, and no line is ever printed: one holds
# the session token.
[ -r /etc/snapotter/image-env ] || fail "no /etc/snapotter/image-env"
# shellcheck source=/dev/null
. /etc/snapotter/image-env
if envdisk=$(disk_by_serial snapotter-env); then
  count=0
  while IFS= read -r line; do
    case $line in
      '') continue ;;
      [A-Z_]*=*) ;;
      *) fail "launch env line $((count + 1)) is not KEY=VALUE" ;;
    esac
    key=${line%%=*}
    case $key in
      *[!A-Z0-9_]*) fail "launch env key on line $((count + 1)) is not [A-Z0-9_]" ;;
    esac
    export "$line"
    count=$((count + 1))
  done << EOF
$(tr -d '\000' < "$envdisk")
EOF
  say "launch env: $count variables"
else
  say "no launch env disk"
fi
# Stage 3 then calls sync() before poweroff (s6-linux-init-hpr -fp, not -fpn).
export S6_SYNC_DISKS=1

# 5. Control channel on vsock port 6, then hand PID 1 over.
python3 -I "$VM/stop_listener.py" &
say "control listener pid $!"
exec entrypoint.sh
