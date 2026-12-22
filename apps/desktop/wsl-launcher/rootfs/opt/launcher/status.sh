#!/bin/sh
# status.sh: what the shell needs to know, as key=value lines.
set -u
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
# A damaged launcher never reports a version, so the shell replaces it.
if launcher_intact "$LIB"; then
  printf 'launcher=%s\n' "$(cat "$LIB/VERSION")"
else
  printf 'launcher=damaged\n'
fi
if ns_init_pid >/dev/null; then printf 'running=yes\n'; else printf 'running=no\n'; fi
_list=
for _marker in "$RUNTIMES"/*.complete; do
  [ -e "$_marker" ] || continue
  _v=${_marker##*/}
  _list="$_list${_list:+ }${_v%.complete}"
done
# Runtimes on a disk the shell attaches (rootfs-vhdx), installed as well.
_disks=
for _marker in "$RUNTIMES"/*.disk; do
  [ -e "$_marker" ] || continue
  _v=${_marker##*/}
  _disks="$_disks${_disks:+ }${_v%.disk}"
done
printf 'installed=%s\n' "$_list${_list:+${_disks:+ }}$_disks"
printf 'disks=%s\n' "$_disks"
# The two facts the shell would otherwise fetch with a wsl.exe call each (a
# call costs about a second): what the distro's memory is, and whether a
# runtime holds the boot lock (a missing lock file means none ever ran).
printf 'memtotal_kib=%s\n' "$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)"
if [ -e "$STATE/boot.lock" ] && ! flock -n "$STATE/boot.lock" true 2>/dev/null; then
  printf 'boot_lock=held\n'
else
  printf 'boot_lock=free\n'
fi
