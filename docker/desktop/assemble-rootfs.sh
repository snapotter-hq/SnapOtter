#!/bin/sh
# Runs as root in the export helper (build-runtime.sh): unpacks a docker
# export stream from stdin into <work>/rootfs, keeping owners, set-id bits and
# file capabilities, applies the desktop export changes (spec 4.1 items 1 and
# 2), copies the platform overlay, and records facts for the manifest.
#   assemble-rootfs.sh <platform> <runtime-version> [<work>, default /w]
# The work directory is only an argument so the image checks can be tested
# without root; the helper always uses /w.
set -eu
platform=$1
rv=$2
W=${3:-/w}
R=$W/rootfs
mkdir "$R"
tar -xpf - -C "$R" --numeric-owner --xattrs --xattrs-include='*'

# Images that can't boot as a desktop runtime: no #4504 fix, or no desktop
# guard (PR 4). Both are image changes, so a re-export can't fix them.
grep -qx 'install -d -o postgres -g postgres -m 2775 /run/postgresql' \
  "$R/usr/local/bin/embedded-postgres-bootstrap.sh" ||
  { echo "this image predates the /run/postgresql fix (#4504)" >&2; exit 1; }
[ -f "$R/app/apps/api/src/plugins/desktop-guard.ts" ] ||
  { echo "this image has no desktop guard" >&2; exit 1; }

# docker export leaves empty placeholders for these (spike A3).
rm -f "$R/.dockerenv" "$R/etc/hosts" "$R/etc/hostname" "$R/etc/resolv.conf"
printf '127.0.0.1\tlocalhost\n127.0.1.1\tsnapotter\n::1\tlocalhost ip6-localhost ip6-loopback\n' > "$R/etc/hosts"
printf 'snapotter\n' > "$R/etc/hostname"
case $platform in
  linux-amd64)
    # bwrap and WSL bind the host's resolver over this file, and bwrap can't
    # create a mount point inside a read-only root, so it stays an empty file.
    : > "$R/etc/resolv.conf"
    ;;
  macos-arm64)
    # The VM only ever sits behind gvproxy, whose DNS is at its gateway.
    printf 'nameserver 192.168.127.1\n' > "$R/etc/resolv.conf"
    # A real console node. Docker leaves an empty regular file, which a
    # read-only root can't open read-write, and that turned an early udev
    # failure into a boot loop (spike A2). A device node opens fine.
    rm -f "$R/dev/console"
    mknod -m 600 "$R/dev/console" c 5 1
    ;;
  *)
    echo "unknown platform $platform" >&2
    exit 2
    ;;
esac
chmod 644 "$R/etc/hosts" "$R/etc/hostname" "$R/etc/resolv.conf"
install -d -m 755 "$R/etc/snapotter"
install -m 644 "$W/image-env" "$R/etc/snapotter/image-env"
printf '%s\n' "$rv" > "$R/etc/snapotter/runtime-version"
chmod 644 "$R/etc/snapotter/runtime-version"

# The platform's overlay, owned by root whatever the checkout's owner, without
# touching the modes of directories the image already has. git records only
# 0755 or 0644, but a checkout made under umask 002 or 077 widens or narrows
# them, so --mode puts every overlay entry back to 0755 or 0644. The excludes
# are a second line behind build-runtime.sh's clean-overlay check.
if [ -d "/overlay/$platform" ]; then
  tar -C "/overlay/$platform" --exclude=__pycache__ --exclude=.DS_Store \
    --owner=0 --group=0 --numeric-owner --mode='u+rw,go-w,go+rX' -cf - . |
    tar -C "$R" -xpf - --no-overwrite-dir
fi

# Postgres sized for one user instead of a server: the image's own postgres
# service script takes its settings from the command line, so one more line of
# -c flags there reaches every backend and every data directory, new or old.
# The line goes last: postgres lets the final -c for a setting win, so these
# values override the script's own EMBEDDED_PG_* defaults.
# max_connections 30: the API pool is 10, plus a migration or probe client at
# boot; superuser_reserved_connections (3) comes out of the 30.
pg_run=$R/etc/s6-overlay/s6-rc.d/postgres/run
# shellcheck disable=SC2016
tail -n 1 "$pg_run" | grep -qx '  -c "wal_buffers=${EMBEDDED_PG_WAL_BUFFERS:-1MB}"' ||
  { echo "the postgres service script changed: update the desktop tuning in assemble-rootfs.sh" >&2; exit 1; }
# Rewritten through cat so the script keeps its mode, and without sed -i
# so the same lines run on a Mac in the unit test.
awk '{ if (NR > 1) print prev; prev = $0 } END { print prev " \\" }' "$pg_run" > "$pg_run.new"
printf '  -c shared_buffers=64MB -c max_connections=30 -c work_mem=4MB\n' >> "$pg_run.new"
cat "$pg_run.new" > "$pg_run"
rm -f "$pg_run.new"

# The Postgres major the runtime's cluster needs (spec 5.2 item 5).
majors=$(ls "$R/usr/lib/postgresql")
case $majors in
  '' | *[!0-9]*)
    echo "expected one Postgres major under /usr/lib/postgresql, found: $majors" >&2
    exit 1
    ;;
esac
printf '%s\n' "$majors" > "$W/pg-major"
du -sB1 "$R" | cut -f 1 > "$W/installed-bytes"
