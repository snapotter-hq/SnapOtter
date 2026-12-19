#!/bin/sh
# Runs in the export helper: checks the Windows disk, converted back to a raw
# image at /c/rootfs.img, against the export rules, with debugfs (no mount,
# no privileges). The same rules check-runtime-tar.py applies to the tar.
#   check-runtime-vhdx.sh <runtime-version> <fs uuid>
set -u
rv=$1
uuid=$2
img=/c/rootfs.img
failed=0
fail() {
  echo "FAIL $*"
  failed=1
}
cat_file() { debugfs -R "cat $1" "$img" 2> /dev/null; }
stat_of() { debugfs -R "stat $1" "$img" 2> /dev/null; }
mode_of() { stat_of "$1" | grep -o 'Mode: *[0-7]*' | tr -s ' '; }
root_owned() { stat_of "$1" | grep -q 'User: *0 '; }
header=$(dumpe2fs -h "$img" 2> /dev/null)
[ "$(printf '%s\n' "$header" | sed -n 's/^Filesystem UUID: *//p')" = "$uuid" ] || fail "the UUID is not $uuid"
printf '%s\n' "$header" | grep -q has_journal && fail "the disk has a journal"
[ "$(cat_file /etc/hosts)" = "$(printf '127.0.0.1\tlocalhost\n127.0.1.1\tsnapotter\n::1\tlocalhost ip6-localhost ip6-loopback')" ] || fail "/etc/hosts"
[ "$(cat_file /etc/hostname)" = snapotter ] || fail "/etc/hostname"
# WSL binds the distro's resolver over it; the file has to exist, empty.
stat_of /etc/resolv.conf | grep -q 'Size: 0$' || fail "/etc/resolv.conf is not an empty file"
[ "$(cat_file /etc/snapotter/runtime-version)" = "$rv" ] || fail "/etc/snapotter/runtime-version"
cat_file /etc/snapotter/image-env | grep -qx 'export SNAPOTTER_OFFICIAL_CONTAINER=1' || fail "image-env"
stat_of /usr/lib/wsl | grep -q 'Type: directory' || fail "no /usr/lib/wsl mount point"
stat_of /data | grep -q 'Type: directory' || fail "no /data"
cat_file /usr/local/bin/embedded-postgres-bootstrap.sh |
  grep -qx 'install -d -o postgres -g postgres -m 2775 /run/postgresql' || fail "the image predates the /run/postgresql fix (#4504)"
stat_of /app/apps/api/src/plugins/desktop-guard.ts | grep -q 'Type: regular' || fail "the image has no desktop guard"
stat_of /usr/local/bin/entrypoint.sh | grep -q 'Type: regular' || fail "no /usr/local/bin/entrypoint.sh"
stat_of /.dockerenv | grep -q 'Inode:' && fail "/.dockerenv is still there"
for f in s6-setuidgid chown install halt; do
  shim=/opt/snapotter-desktop/shim/$f
  { [ "$(mode_of "$shim")" = "Mode: 0755" ] && root_owned "$shim"; } || fail "$shim must be a root-owned 0755 file"
done
helpers=$(debugfs -R "ls -p /package/admin" "$img" 2> /dev/null | awk -F/ '$6 ~ /^s6-overlay-helpers-/ { print $6 }')
suexec=/package/admin/$helpers/command/s6-overlay-suexec
{ [ "$(mode_of "$suexec")" = "Mode: 04755" ] && root_owned "$suexec"; } || fail "s6-overlay-suexec is not setuid root"
debugfs -R "ea_list /usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-ptp-helper" "$img" 2> /dev/null |
  grep -q security.capability || fail "gst-ptp-helper lost its file capability"
[ "$failed" = 0 ] && echo "vhdx checks passed"
exit "$failed"
