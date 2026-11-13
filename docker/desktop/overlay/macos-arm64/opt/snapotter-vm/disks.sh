# shellcheck shell=sh
# Sourced by vm-init.sh, and by the guest unit test with a fake SYS_BLOCK.
# Disks are found by serial only, never by vda/vdb order.
SYS_BLOCK=${SYS_BLOCK:-/sys/block}

# disk_by_serial <serial>: prints /dev/<name> for the disk whose virtio serial
# (vfkit's deviceId=) is <serial>.
disk_by_serial() {
  for b in "$SYS_BLOCK"/vd*; do
    [ "$(cat "$b/serial" 2> /dev/null)" = "$1" ] || continue
    printf '/dev/%s\n' "${b##*/}"
    return 0
  done
  return 1
}

# swap_disk_ok <dev>: true only for a writable disk of at most 4 GiB
# (8388608 512-byte sectors) whose serial is snapotter-swap, so a mixed-up
# serial or attachment can never point mkswap at the library.
swap_disk_ok() {
  b=$SYS_BLOCK/${1#/dev/}
  [ "$(cat "$b/serial" 2> /dev/null)" = snapotter-swap ] || return 1
  [ "$(cat "$b/ro" 2> /dev/null)" = 0 ] || return 1
  size=$(cat "$b/size" 2> /dev/null) || return 1
  case $size in '' | *[!0-9]*) return 1 ;; esac
  [ "$size" -gt 0 ] && [ "$size" -le 8388608 ]
}
