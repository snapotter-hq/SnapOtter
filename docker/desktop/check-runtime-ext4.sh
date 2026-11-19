#!/bin/sh
# Runs in the export helper: checks the macOS root disk at /c/rootfs.img
# against the export rules, with debugfs (no mount, no privileges).
#   check-runtime-ext4.sh <runtime-version>
set -u
rv=$1
img=/c/rootfs.img
failed=0
fail() {
  echo "FAIL $*"
  failed=1
}
cat_file() { debugfs -R "cat $1" "$img" 2> /dev/null; }
mode_of() { debugfs -R "stat $1" "$img" 2> /dev/null | grep -o 'Mode: *[0-7]*' | tr -s ' '; }
root_owned() { debugfs -R "stat $1" "$img" 2> /dev/null | grep -q 'User: *0 '; }
[ "$(e2label "$img")" = snapotter-root ] || fail "the label is not snapotter-root"
dumpe2fs -h "$img" 2> /dev/null | grep -q has_journal && fail "the root disk has a journal"
[ "$(cat_file /etc/hosts)" = "$(printf '127.0.0.1\tlocalhost\n127.0.1.1\tsnapotter\n::1\tlocalhost ip6-localhost ip6-loopback')" ] || fail "/etc/hosts"
[ "$(cat_file /etc/hostname)" = snapotter ] || fail "/etc/hostname"
[ "$(cat_file /etc/resolv.conf)" = "nameserver 192.168.127.1" ] || fail "/etc/resolv.conf"
[ "$(cat_file /etc/snapotter/runtime-version)" = "$rv" ] || fail "/etc/snapotter/runtime-version"
cat_file /etc/snapotter/image-env | grep -qx 'export SNAPOTTER_OFFICIAL_CONTAINER=1' || fail "image-env"
# assemble-rootfs.sh refuses images without these; checked again here so a
# disk built some other way can't slip through.
cat_file /usr/local/bin/embedded-postgres-bootstrap.sh |
  grep -qx 'install -d -o postgres -g postgres -m 2775 /run/postgresql' || fail "the image predates the /run/postgresql fix (#4504)"
debugfs -R "stat /app/apps/api/src/plugins/desktop-guard.ts" "$img" 2> /dev/null | grep -q 'Type: regular' || fail "the image has no desktop guard"
debugfs -R "stat /.dockerenv" "$img" 2> /dev/null | grep -q 'Inode:' && fail "/.dockerenv is still there"
debugfs -R "stat /dev/console" "$img" 2> /dev/null | grep -q 'Type: character special' || fail "/dev/console is not a character device"
for f in vm-init.sh vm-net.py stop_listener.py; do
  [ "$(mode_of "/opt/snapotter-vm/$f")" = "Mode: 0755" ] || fail "/opt/snapotter-vm/$f is not 0755"
done
# Sourced by vm-init.sh, never run, so they stay 0644.
for f in launch-env.sh disks.sh; do
  [ "$(mode_of "/opt/snapotter-vm/$f")" = "Mode: 0644" ] || fail "/opt/snapotter-vm/$f is not 0644"
done
for f in vm-init.sh vm-net.py stop_listener.py launch-env.sh disks.sh; do
  root_owned "/opt/snapotter-vm/$f" || fail "/opt/snapotter-vm/$f is not owned by root"
done
helpers=$(debugfs -R "ls -p /package/admin" "$img" 2> /dev/null | awk -F/ '$6 ~ /^s6-overlay-helpers-/ { print $6 }')
suexec=/package/admin/$helpers/command/s6-overlay-suexec
{ [ "$(mode_of "$suexec")" = "Mode: 04755" ] && root_owned "$suexec"; } || fail "s6-overlay-suexec is not setuid root"
debugfs -R "ea_list /usr/lib/aarch64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-ptp-helper" "$img" 2> /dev/null |
  grep -q security.capability || fail "gst-ptp-helper lost its file capability"
[ "$failed" = 0 ] && echo "ext4 checks passed"
exit "$failed"
