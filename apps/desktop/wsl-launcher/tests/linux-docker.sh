#!/usr/bin/env bash
# Launcher lifecycle tests in a privileged container on a Linux Docker host.
#   bash tests/linux-docker.sh fake                       # fake runtime, about 30 s
#   RUNTIME_ARCHIVE=<.tar.zst> RV=<rv> [FIXTURES=<dir>] bash tests/linux-docker.sh real   # Plan 2's runtime, a few minutes
set -uo pipefail
MODE=${1:?usage: linux-docker.sh fake|real}
HERE=$(cd "$(dirname "$0")" && pwd)
C=so-p5-launcher-$MODE
WORK=$(mktemp -d)
FAILED=0
check() {
  if [ "$2" = "$3" ]; then printf 'ok   %s\n' "$1"; else printf 'FAIL %s: expected [%s], got [%s]\n' "$1" "$2" "$3"; FAILED=1; fi
}
cleanup() {
  exec 7>&-
  if [ -n "${LOOP:-}" ]; then docker exec "$C" losetup -d "$LOOP" >/dev/null 2>&1; fi
  docker rm -f "$C" >/dev/null 2>&1
  docker volume rm "$C-rt" "$C-data" >/dev/null 2>&1
  rm -rf "$WORK"
}
cleanup
WORK=$(mktemp -d)
trap cleanup EXIT

if [ "$MODE" = fake ]; then
  RV=0.0.9-r1
  bash "$HERE/fake-runtime/build.sh" >"$WORK/fake-build.log" 2>&1 || {
    cat "$WORK/fake-build.log"
    echo "FAIL the fake runtime did not build"
    exit 1
  }
  PORT=18431
else
  : "${RUNTIME_ARCHIVE:?set RUNTIME_ARCHIVE}" "${RV:?set RV}"
  PORT=18432
fi
TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')

docker run -d --privileged --name "$C" -v "$C-rt:/runtimes" -v "$C-data:/data" \
  so-p5-launcher:test sleep 2147483647 >/dev/null
# /usr/lib/wsl stands in for WSL's GPU library mount, so the prepend is tested.
docker exec "$C" mkdir -p /usr/lib/wsl/lib

echo "--- extract"
if [ "$MODE" = fake ]; then
  docker exec -i "$C" /opt/launcher/extract.sh "$RV" <"$HERE/fake-runtime/dist/fake-runtime.tar" >"$WORK/extract.log" 2>&1
else
  zstd -dc --long=31 "$RUNTIME_ARCHIVE" | docker exec -i "$C" /opt/launcher/extract.sh "$RV" >"$WORK/extract.log" 2>&1
fi
check "extract exits 0" 0 "$?"
check "extract reports its size" 1 "$(grep -c '^extract: installed_kb=' "$WORK/extract.log")"
check "extract says how it bounded the cache" 1 "$(grep -c '^extract: reclaim=\(cgroup\|drop_caches\)$' "$WORK/extract.log")"
check "marker written" yes "$(docker exec "$C" sh -c "[ -f /runtimes/$RV.complete ] && echo yes")"
check "GPU library mount point created" yes "$(docker exec "$C" sh -c "[ -d /runtimes/$RV/usr/lib/wsl ] && echo yes")"
docker exec -i "$C" /opt/launcher/extract.sh "$RV" </dev/null >/dev/null 2>&1
check "a second extract of the same version is refused" 73 "$?"
check "a tar that is not a runtime is refused" 65 \
  "$(tar -C "$WORK" -cf - . | docker exec -i "$C" /opt/launcher/extract.sh 0.0.8-r1 >/dev/null 2>&1; echo $?)"
check "a refused extract leaves nothing installed" no \
  "$(docker exec "$C" sh -c 'ls -A /runtimes | grep -q 0.0.8-r1 && echo yes || echo no')"
check "status lists it" "installed=$RV" "$(docker exec "$C" /opt/launcher/status.sh | grep '^installed=')"
check "status reports the launcher version" "launcher=$(cat "$HERE/../rootfs/opt/launcher/VERSION")" "$(docker exec "$C" /opt/launcher/status.sh | grep '^launcher=')"

env_lines() {
  printf 'SNAPOTTER_DESKTOP=1\nAUTH_ENABLED=false\nPORT=%s\nHOST=127.0.0.1\n' "$PORT"
  printf 'SNAPOTTER_DESKTOP_TOKEN=%s\nEMBEDDED_PG_PORT=15499\nEMBEDDED_REDIS_PORT=16499\n' "$TOKEN"
  printf 'EMBEDDED_DB_PASSWORDS=1\nNODE_ENV=production\nWORKSPACE_PATH=/data/workspace\n'
  printf 'SNAPOTTER_TELEMETRY=0\nSNAPOTTER_RUNTIME_BACKEND=wsl2\n\n'
}

boot() {
  # boot LOG: start boot.sh with the env on a FIFO held open on fd 7.
  rm -f "$WORK/in"
  mkfifo "$WORK/in"
  # A wsl.exe session hands boot.sh WSL's own environment, LANG included,
  # which names a locale the runtime doesn't have.
  docker exec -i -e LANG=en_US.UTF-8 -e WSL_DISTRO_NAME=SnapOtter -e WAYLAND_DISPLAY=wayland-0 \
    "$C" /opt/launcher/boot.sh "$RV" <"$WORK/in" >"$1" 2>&1 &
  BOOT=$!
  exec 7>"$WORK/in"
  env_lines >&7
}
http() { docker exec "$C" wget -q -O - -T 3 "http://127.0.0.1:$PORT$1" 2>/dev/null; }
wait_ready() {
  for _ in $(seq 1 "$1"); do
    [ "$(http /api/v1/readyz | head -c 2)" = ok ] && return 0
    [ "$MODE" = real ] && docker exec "$C" wget -q -O /dev/null -T 3 "http://127.0.0.1:$PORT/api/v1/readyz" 2>/dev/null && return 0
    sleep 1
  done
  return 1
}
# mark_snapotter_ready (embedded-lib.sh) polls the API once a second. A stop
# before it writes its marker reads as the API failing its first boot, and
# the runtime then exits with the API's 143 instead of 0.
wait_marked() {
  [ "$MODE" = real ] || return 0
  _init=$(docker exec "$C" cat /run/snapotter-launcher/init.pid)
  for _ in $(seq 1 15); do
    docker exec "$C" nsenter -t "$_init" -m test -e "/runtimes/$RV/run/s6/snapotter-ready" && return 0
    sleep 1
  done
  return 1
}
wait_gone() {
  for _ in $(seq 1 "$1"); do kill -0 "$BOOT" 2>/dev/null || return 0; sleep 1; done
  return 1
}
boot_status() {
  wait "$BOOT"
  echo $?
}

echo "--- boot 1"
boot "$WORK/boot1.log"
if [ "$MODE" = fake ]; then wait_ready 20; else wait_ready 240; fi
check "runtime answers readyz" 0 "$?"
INIT=$(docker exec "$C" cat /run/snapotter-launcher/init.pid)
check "init.pid is PID 1 of a child namespace" "3 1" "$(docker exec "$C" awk '/^NSpid:/ { print NF, $NF }' "/proc/$INIT/status")"
check "a second boot is refused while one runs" 75 \
  "$(printf '\n' | docker exec -i "$C" /opt/launcher/boot.sh "$RV" >/dev/null 2>&1; echo $?)"
check "remove is refused while a runtime runs" 75 \
  "$(docker exec "$C" /opt/launcher/remove.sh "$RV" >/dev/null 2>&1; echo $?)"
check "status says running" running=yes "$(docker exec "$C" /opt/launcher/status.sh | grep '^running=')"
HEX=$(printf '%04X' "$PORT")
check "API listens on 127.0.0.1 only" "0100007F:$HEX" "$(docker exec "$C" awk -v h=":$HEX" 'FNR > 1 && $4 == "0A" && substr($2, length($2) - 4) == h { print $2 }' /proc/net/tcp /proc/net/tcp6)"
check "ports-busy sees the API port" "$PORT" "$(docker exec "$C" /opt/launcher/ports-busy.sh "$PORT" 1)"
check "ports-busy refuses a non-number" 64 "$(docker exec "$C" /opt/launcher/ports-busy.sh 80x >/dev/null 2>&1; echo $?)"
check "env file gone from the launcher state" gone "$(docker exec "$C" sh -c '[ -e /run/snapotter-launcher/desktop.env ] && echo there || echo gone')"
# The bracket keeps this probe's own command line from matching.
check "token on no process command line" 0 "$(docker exec "$C" sh -c "cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\0' '\n' | grep -c '[${TOKEN:0:1}]${TOKEN:1}'")"
# The runtime's mount namespace. Its /proc is mounted at /runtimes/<rv>/proc,
# so PID 1 of the namespace is read there, not at /proc/1.
NSROOT="nsenter -t $INIT -m"
if [ "$MODE" = fake ]; then
  check "fake entrypoint is PID 1" 1 "$(docker exec "$C" cat /data/fake/pid.txt)"
  check "runtime root is read-only" ro "$(docker exec "$C" cat /data/fake/root.txt)"
  ENV=$(docker exec "$C" cat /data/fake/env.txt)
  check "shell PORT beats image-env PORT" "PORT=$PORT" "$(grep '^PORT=' <<<"$ENV")"
  check "image-env was sourced" FAKE_IMAGE_ENV=yes "$(grep '^FAKE_IMAGE_ENV=' <<<"$ENV")"
  check "token reached the runtime" "SNAPOTTER_DESKTOP_TOKEN=$TOKEN" "$(grep '^SNAPOTTER_DESKTOP_TOKEN=' <<<"$ENV")"
  check "LD_LIBRARY_PATH starts with /usr/lib/wsl/lib" yes "$(grep -q '^LD_LIBRARY_PATH=/usr/lib/wsl/lib' <<<"$ENV" && echo yes)"
  check "S6_SYNC_DISKS set" S6_SYNC_DISKS=1 "$(grep '^S6_SYNC_DISKS=' <<<"$ENV")"
  check "no PUID" 0 "$(grep -c '^PUID=' <<<"$ENV")"
  check "the WSL session's environment stays out of the runtime" 0 "$(grep -c -E '^(LANG|WSL_DISTRO_NAME|WAYLAND_DISPLAY)=' <<<"$ENV")"
  MI=$(docker exec "$C" cat /data/fake/mountinfo.txt)
  # fstype MOUNTPOINT: the filesystem type of the top mount there (mountinfo
  # puts it after the "-" that ends the optional fields).
  fstype() { awk -v m="$1" '$5 == m { for (i = 7; i < NF; i++) if ($i == "-") t = $(i + 1) } END { print t }' <<<"$MI"; }
  check "/sys/fs/cgroup is visible" yes "$(grep -q ' /sys/fs/cgroup ' <<<"$MI" && echo yes)"
  check "/run is a tmpfs" tmpfs "$(fstype /run)"
  check "/tmp is the distro's disk, not a tmpfs" yes "$(t=$(fstype /tmp); [ -n "$t" ] && [ "$t" != tmpfs ] && echo yes)"
  check "/dev/shm is a tmpfs" tmpfs "$(fstype /dev/shm)"
  check "/usr/lib/wsl is mounted" yes "$(grep -q ' /usr/lib/wsl ' <<<"$MI" && echo yes)"
  check "env file removed from /run" gone "$(docker exec "$C" sh -c "$NSROOT test -e /runtimes/$RV/run/snapotter-desktop.env && echo there || echo gone")"
  # Output past the cap, appended the way the runtime writes: the log
  # rotates once and the relay carries on from the restarted log.
  RUNLOG=/var/lib/snapotter/runtime.log
  docker exec "$C" sh -c "head -c 11000000 /dev/zero | tr '\\0' x >>$RUNLOG; printf '\\nfake: past the cap\\n' >>$RUNLOG"
  for _ in $(seq 1 15); do docker exec "$C" test -e "$RUNLOG.1" && break; sleep 1; done
  docker exec "$C" sh -c "printf 'fake: after the cap\\n' >>$RUNLOG"
  for _ in $(seq 1 15); do grep -q '^fake: after the cap$' "$WORK/boot1.log" && break; sleep 1; done
  check "the runtime log rotated past its cap" yes "$(docker exec "$C" sh -c "[ -e $RUNLOG.1 ] && [ \$(stat -c %s $RUNLOG.1) -le 10485760 ] && [ \$(stat -c %s $RUNLOG) -lt 10485760 ] && echo yes")"
  check "the rotated log is root-only" 600 "$(docker exec "$C" stat -c %a "$RUNLOG.1")"
  check "the relay passed the line at the cap" 1 "$(grep -c '^fake: past the cap$' "$WORK/boot1.log")"
  check "the relay carries on after the rotation" 1 "$(grep -c '^fake: after the cap$' "$WORK/boot1.log")"
else
  wait_marked
  check "runtime wrote its ready marker" 0 "$?"
  check "s6-overlay is PID 1" s6-svscan "$(docker exec "$C" sh -c "$NSROOT cat /runtimes/$RV/proc/1/comm")"
  check "runtime root is read-only for root too" yes "$(docker exec "$C" sh -c "$NSROOT chroot /runtimes/$RV sh -c 'touch /usr/.ro 2>&1' | grep -c 'Read-only' | sed 's/^1$/yes/'")"
  # The image keeps the environment (S6_KEEP_ENV), so s6 writes no
  # container_environment; read the API's own environment instead.
  NODE=$(docker exec "$C" pgrep -o node)
  check "LD_LIBRARY_PATH prepend reached the API" yes "$(docker exec "$C" sh -c "tr '\\0' '\\n' </proc/$NODE/environ" | grep -q '^LD_LIBRARY_PATH=/usr/lib/wsl/lib' && echo yes)"
  check "env file removed from /run" gone "$(docker exec "$C" sh -c "$NSROOT test -e /runtimes/$RV/run/snapotter-desktop.env && echo there || echo gone")"
  # The repo's tests/fixtures; set FIXTURES when the launcher was shipped alone.
  FIXTURES=${FIXTURES:-$HERE/../../../../tests/fixtures}
  CURL="docker run --rm --network container:$C -v $FIXTURES:/f:ro so-p5-curl:test"
  check "token-less request refused" 401 "$($CURL -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/v1/settings")"
  check "foreign Host refused" 403 "$($CURL -s -o /dev/null -w '%{http_code}' -H "Host: evil.example:$PORT" "http://127.0.0.1:$PORT/api/v1/health")"
  check "resize runs" 200 "$($CURL -s -o /dev/null -w '%{http_code}' --max-time 120 -b "snapotter-desktop=$TOKEN" -F file=@/f/image/valid/ocr-chat.jpeg -F 'settings={"width":64}' "http://127.0.0.1:$PORT/api/v1/tools/image/resize" | sed 's/^202$/200/')"
fi

echo "--- stop by closing stdin (what a shell crash or quit looks like)"
exec 7>&-
wait_gone 25
check "boot.sh exits after EOF" 0 "$?"
check "boot.sh exit status after a clean stop" 0 "$(boot_status)"
check "init.pid removed" gone "$(docker exec "$C" sh -c '[ -e /run/snapotter-launcher/init.pid ] && echo there || echo gone')"
check "no runtime processes left" 0 "$(docker exec "$C" sh -c 'ps -o comm | grep -v -E "^(COMMAND|sleep|ps|sh|grep|wc)$" | wc -l' | tr -d ' ')"
check "status says not running" running=no "$(docker exec "$C" /opt/launcher/status.sh | grep '^running=')"
check "runtime log is root-only" 600 "$(docker exec "$C" stat -c %a /var/lib/snapotter/runtime.log)"
check "token never reached the runtime log" 0 "$(docker exec "$C" grep -c "$TOKEN" /var/lib/snapotter/runtime.log)"
if [ "$MODE" = fake ]; then
  check "fake runtime saw SIGTERM" clean "$(docker exec "$C" cat /data/fake/stopped.txt)"
  check "the runtime's output is relayed" 1 "$(grep -c "^fake: serving on 127.0.0.1:$PORT$" "$WORK/boot1.log")"
  check "the runtime's last line is relayed before boot.sh exits" 1 "$(grep -c '^fake: stopped cleanly$' "$WORK/boot1.log")"
else
  check "Postgres shut down cleanly" yes "$(grep -q 'database system is shut down' "$WORK/boot1.log" && echo yes)"
fi
check "token never reached the boot log" 0 "$(grep -c "$TOKEN" "$WORK/boot1.log")"

echo "--- boot 2 on the same /data, stopped by stop.sh"
# What the runtime left in /tmp: tsx's transform cache stays for the same
# runtime version, everything else goes.
docker exec "$C" sh -c 'mkdir -p /var/lib/snapotter/tmp/tsx-999 && : >/var/lib/snapotter/tmp/tsx-999/entry && : >/var/lib/snapotter/tmp/upload.tmp'
boot "$WORK/boot2.log"
if [ "$MODE" = fake ]; then wait_ready 20; else wait_ready 240; fi
check "second boot answers readyz" 0 "$?"
wait_marked
check "the tsx cache survives a start of the same runtime" yes "$(docker exec "$C" sh -c '[ -e /var/lib/snapotter/tmp/tsx-999/entry ] && echo yes')"
check "the rest of /tmp is emptied at every start" gone "$(docker exec "$C" sh -c '[ -e /var/lib/snapotter/tmp/upload.tmp ] && echo there || echo gone')"
docker exec "$C" /opt/launcher/stop.sh 15
check "stop.sh exits 0" 0 "$?"
wait_gone 10
check "boot.sh exits after stop.sh" 0 "$?"
exec 7>&-
check "stop.sh with nothing running exits 0" 0 "$(docker exec "$C" /opt/launcher/stop.sh 15 >/dev/null 2>&1; echo $?)"

if [ "$MODE" = fake ]; then
  echo "--- boot 3, stopped by signals to boot.sh (a second one must not cut the stop short)"
  boot "$WORK/boot3.log"
  wait_ready 20
  check "third boot answers readyz" 0 "$?"
  # Hold the fake runtime's SIGTERM for 3 s, so the second signal lands mid-stop.
  docker exec "$C" sh -c ": >/data/fake/slow-stop"
  BPID=$(docker exec "$C" pgrep -f '^/bin/sh /opt/launcher/boot.sh')
  docker exec "$C" kill -TERM "$BPID"
  sleep 1
  docker exec "$C" kill -TERM "$BPID" 2>/dev/null
  wait_gone 25
  check "boot.sh exits after SIGTERM" 0 "$?"
  check "the runtime stopped cleanly despite the second signal" clean "$(docker exec "$C" cat /data/fake/stopped.txt)"
  check "no runtime processes left after SIGTERM" 0 "$(docker exec "$C" sh -c 'ps -o comm | grep -v -E "^(COMMAND|sleep|ps|sh|grep|wc)$" | wc -l' | tr -d ' ')"
  docker exec "$C" rm -f /data/fake/slow-stop
  exec 7>&-

  echo "--- boot 4, wsl.exe killed (a crashed shell): EOF, SIGHUP and dead output pipes at once"
  # W4 P8 measured what boot.sh sees: stdin EOF and SIGHUP to its process
  # group within about 0.15 s, and every later write to stdout or stderr
  # fails. Inside the container, a FIFO writer stands in for wsl.exe's stdin,
  # a reader for its output pipe, and a setsid wrapper for the session the
  # hangup goes to.
  env_lines | docker exec -i "$C" sh -c 'umask 077; cat >/tmp/crash-input'
  docker exec "$C" rm -f /data/fake/stopped.txt /tmp/crash-output
  # shellcheck disable=SC2016
  docker exec -d "$C" setsid sh -c '
    echo $$ >/tmp/crash-pgid
    rm -f /tmp/crash-fifo
    mkfifo /tmp/crash-fifo
    sh -c "echo \$\$ >/tmp/crash-writer; cat /tmp/crash-input; exec sleep 2147483647" >/tmp/crash-fifo &
    /opt/launcher/boot.sh "$1" </tmp/crash-fifo 2>&1 | sh -c "echo \$\$ >/tmp/crash-reader; exec cat >/tmp/crash-output"
  ' crash "$RV"
  wait_ready 20
  check "fourth boot answers readyz" 0 "$?"
  docker exec "$C" rm -f /tmp/crash-input
  # Output pipe first, so boot.sh's first write after the hangup hits it.
  # shellcheck disable=SC2016
  docker exec "$C" sh -c 'kill -KILL "$(cat /tmp/crash-reader)" "$(cat /tmp/crash-writer)"; kill -s HUP "-$(cat /tmp/crash-pgid)"'
  # shellcheck disable=SC2016
  CRASH_MS=$(docker exec "$C" sh -c '
    i=0
    while [ "$i" -lt 100 ]; do
      if ! pgrep -f "^/bin/sh /opt/launcher/boot.sh" >/dev/null && flock -n /run/snapotter-launcher/boot.lock true; then
        echo $((i * 100))
        exit 0
      fi
      sleep 0.1
      i=$((i + 1))
    done
    echo timeout')
  echo "runtime down and lock free ${CRASH_MS} ms after the kill"
  check "the runtime stops and frees the boot lock within 5 s" yes "$([ "$CRASH_MS" != timeout ] && [ "$CRASH_MS" -le 5000 ] && echo yes)"
  check "the runtime stopped cleanly after the kill" clean "$(docker exec "$C" cat /data/fake/stopped.txt)"
  # The container's PID 1 is sleep, which reaps nothing, so the wrapper and
  # boot.sh stay as zombies there; WSL's init reaps them.
  check "no runtime processes left after the kill" 0 "$(docker exec "$C" sh -c 'ps -o stat,comm | awk "\$1 !~ /^Z/ { print \$2 }" | grep -v -E "^(COMMAND|sleep|ps|sh|grep|wc|awk)$" | wc -l' | tr -d ' ')"
  check "init.pid removed after the kill" gone "$(docker exec "$C" sh -c '[ -e /run/snapotter-launcher/init.pid ] && echo there || echo gone')"
  check "the runtime log kept its output after the pipe died" 1 "$(docker exec "$C" grep -c '^fake: stopped cleanly$' /var/lib/snapotter/runtime.log)"
fi

echo "--- bad environment"
check "PUID is refused" 66 "$(printf 'PUID=1\n\n' | docker exec -i "$C" /opt/launcher/boot.sh "$RV" >/dev/null 2>&1; echo $?)"
check "stdin closed before the empty line is refused" 66 "$(printf 'PORT=1\n' | docker exec -i "$C" /opt/launcher/boot.sh "$RV" >/dev/null 2>&1; echo $?)"
check "an environment without the session token is refused" 66 "$(printf 'PORT=1\n\n' | docker exec -i "$C" /opt/launcher/boot.sh "$RV" >/dev/null 2>&1; echo $?)"
check "an empty environment is refused" 66 "$(printf '\n' | docker exec -i "$C" /opt/launcher/boot.sh "$RV" >/dev/null 2>&1; echo $?)"
check "a bad line after the token is refused" 66 "$(printf 'SNAPOTTER_DESKTOP_TOKEN=%s\nPATH=/x\n\n' "$TOKEN" | docker exec -i "$C" /opt/launcher/boot.sh "$RV" >/dev/null 2>&1; echo $?)"
check "a refused boot leaves no env file with the token" gone "$(docker exec "$C" sh -c '[ -e /run/snapotter-launcher/desktop.env ] && echo there || echo gone')"
check "unknown version is refused" 65 "$(printf '\n' | docker exec -i "$C" /opt/launcher/boot.sh 9.9.9-r1 >/dev/null 2>&1; echo $?)"
check "bad version is refused" 64 "$(printf '\n' | docker exec -i "$C" /opt/launcher/boot.sh '../x' >/dev/null 2>&1; echo $?)"

if [ "$MODE" = fake ]; then
  echo "--- a runtime on a disk (rootfs-vhdx): a loop device stands in for wsl --mount --vhd --bare"
  # The fake runtime as an ext4 image of its own version, as make-vhdx.sh
  # builds it: no journal, a UUID to be found by.
  DRV=0.0.9-r2
  DUUID=$(python3 -I -c 'import uuid; print(uuid.uuid4())')
  mkdir "$WORK/disk"
  docker exec "$C" tar -C "/runtimes/$RV" -cf - . | tar -C "$WORK/disk" -xf - 2>/dev/null
  printf '%s\n' "$DRV" >"$WORK/disk/etc/snapotter/runtime-version"
  mke2fs -q -t ext4 -O ^has_journal -m 0 -U "$DUUID" -E root_owner=0:0 -d "$WORK/disk" "$WORK/disk.img" 64M
  docker cp "$WORK/disk.img" "$C:/tmp/disk.img" >/dev/null
  DSHA=$(docker exec "$C" sha256sum /tmp/disk.img | cut -d ' ' -f 1)
  attach() { LOOP=$(docker exec "$C" losetup -f --show /tmp/disk.img); }
  attach
  check "the test disk is attached" yes "$([ -n "$LOOP" ] && echo yes)"
  check "mount.sh refuses a UUID no disk has" 67 \
    "$(docker exec "$C" /opt/launcher/mount.sh "$DRV" 00000000-0000-0000-0000-000000000000 >/dev/null 2>&1; echo $?)"
  check "mount.sh refuses a bad UUID" 64 "$(docker exec "$C" /opt/launcher/mount.sh "$DRV" x >/dev/null 2>&1; echo $?)"
  check "mount.sh refuses a disk of another version" 65 \
    "$(docker exec "$C" /opt/launcher/mount.sh 0.0.9-r3 "$DUUID" >/dev/null 2>&1; echo $?)"
  check "and leaves no marker for it" no "$(docker exec "$C" sh -c '[ -e /runtimes/0.0.9-r3.disk ] && echo yes || echo no')"
  docker exec "$C" /opt/launcher/mount.sh "$DRV" "$DUUID" >"$WORK/mount.log" 2>&1
  check "mount.sh installs the disk" 0 "$?"
  check "the marker holds the UUID" "$DUUID" "$(docker exec "$C" cat "/runtimes/$DRV.disk")"
  check "status lists it beside the unpacked one" "installed=$RV $DRV" "$(docker exec "$C" /opt/launcher/status.sh | grep '^installed=')"
  check "status says it is a disk" "disks=$DRV" "$(docker exec "$C" /opt/launcher/status.sh | grep '^disks=')"
  check "mounted read-only" ro "$(docker exec "$C" awk -v m="/runtimes/$DRV" '$2 == m { split($4, o, ","); print o[1] }' /proc/mounts)"
  check "the block device is read-only" 1 "$(docker exec "$C" blockdev --getro "$LOOP")"
  check "an extract of a disk-installed version is refused as a disk" 76 \
    "$(docker exec -i "$C" /opt/launcher/extract.sh "$DRV" </dev/null >/dev/null 2>&1; echo $?)"
  # What a stopped distro looks like at its next start: the disk still
  # attached, its mount gone. boot.sh mounts it again.
  docker exec "$C" umount "/runtimes/$DRV"
  RV=$DRV
  boot "$WORK/boot-disk.log"
  wait_ready 20
  check "the disk runtime answers readyz" 0 "$?"
  check "boot.sh mounted the disk again" ro "$(docker exec "$C" awk -v m="/runtimes/$DRV" '$2 == m { split($4, o, ","); print o[1] }' /proc/mounts)"
  check "the disk runtime's root is read-only" ro "$(docker exec "$C" cat /data/fake/root.txt)"
  exec 7>&-
  wait_gone 25
  check "the disk runtime stops on EOF" 0 "$?"
  # The disk gone too (the VM restarted): boot.sh says so before reading the env.
  docker exec "$C" umount "/runtimes/$DRV"
  docker exec "$C" losetup -d "$LOOP"
  LOOP=
  check "a boot without the disk attached is refused" 67 \
    "$(printf '\n' | docker exec -i "$C" /opt/launcher/boot.sh "$DRV" >/dev/null 2>&1; echo $?)"
  attach
  docker exec "$C" /opt/launcher/mount.sh "$DRV" "$DUUID" >/dev/null 2>&1
  docker exec "$C" /opt/launcher/remove.sh "$DRV"
  check "remove of a disk runtime exits 0" 0 "$?"
  check "its marker is gone" no "$(docker exec "$C" sh -c "[ -e /runtimes/$DRV.disk ] && echo yes || echo no")"
  check "its disk is unmounted" no "$(docker exec "$C" sh -c "grep -q ' /runtimes/$DRV ' /proc/mounts && echo yes || echo no")"
  check "its mount point is gone" no "$(docker exec "$C" sh -c "[ -e /runtimes/$DRV ] && echo yes || echo no")"
  check "a boot wrote nothing to the disk" "$DSHA" "$(docker exec "$C" sha256sum /tmp/disk.img | cut -d ' ' -f 1)"
  RV=0.0.9-r1
fi

if [ "$MODE" = fake ]; then
  echo "--- an engine update: the data copy, its restore, and removing the old runtime"
  dsh() { docker exec "$C" sh -c "$1"; }
  data() { docker exec "$C" /opt/launcher/data.sh "$1" >"$WORK/data.log" 2>&1; echo $?; }
  dsh 'cd /data && rm -rf postgres redis ai && mkdir -p postgres/base redis ai/venv/lib ai/models files &&
    echo old >postgres/base/1 && ln -s base/1 postgres/link && chown -R 999:999 postgres && chmod 700 postgres &&
    echo old >redis/a.aof && echo old >ai/installed.json && echo old >ai/venv/lib/x.py &&
    ln -s /usr/bin/python3 ai/venv/python && echo m >ai/models/m.bin && echo u >files/upload.png'
  migrate='cd /data && echo new >postgres/base/1 && echo new >postgres/base/2 && echo new >redis/a.aof &&
    rm -rf ai/installed.json ai/venv && echo new >ai/pending-reinstall.json && mkdir -p ai/venv/lib && echo new >ai/venv/lib/y.py &&
    echo later >files/upload2.png'
  # shellcheck disable=SC2016
  state='cd /data && for f in postgres/base/1 postgres/base/2 redis/a.aof ai/installed.json ai/pending-reinstall.json \
    ai/venv/lib/x.py ai/venv/lib/y.py ai/models/m.bin files/upload.png .engine-backup .engine-backup.partial; do
    if [ -f "$f" ]; then cat "$f"; elif [ -e "$f" ]; then echo dir; else echo -; fi; done | tr "\n" " "'
  OLD_STATE='old - old old - old - m u - - '
  check "data.sh says how much a copy takes" 1 "$(docker exec "$C" /opt/launcher/data.sh size | grep -cE '^backup_kb=[1-9][0-9]*$')"
  check "data.sh backup exits 0" 0 "$(data backup)"
  check "the AI environment is linked, not copied" 2 "$(dsh 'stat -c %h /data/ai/venv/lib/x.py')"
  check "the database is copied, not linked" 1 "$(dsh 'stat -c %h /data/postgres/base/1')"
  dsh "$migrate"
  check "data.sh restore exits 0" 0 "$(data restore)"
  check "a restore puts back what the newer runtime changed" "$OLD_STATE" "$(dsh "$state")"
  check "the database keeps its owner and mode" "999:999 700" "$(dsh 'stat -c "%u:%g %a" /data/postgres')"
  check "links stay links" base/1 "$(dsh 'readlink /data/postgres/link')"
  check "files saved since stay" later "$(dsh 'cat /data/files/upload2.png')"
  check "a restore with nothing to restore changes nothing" "0 $OLD_STATE" "$(data restore) $(dsh "$state")"
  # Cut short halfway: the database is back, Redis was deleted and not yet put
  # back, the rest is untouched.
  data backup >/dev/null
  dsh "$migrate"
  dsh 'cd /data && rm -rf postgres redis && mv .engine-backup/postgres postgres'
  check "a restore cut short is finished by the next" "0 $OLD_STATE" "$(data restore) $(dsh "$state")"
  dsh 'mkdir /data/.engine-backup.partial && echo junk >/data/.engine-backup.partial/postgres'
  check "half a copy is never restored" "0 old" "$(data restore) $(dsh 'cat /data/postgres/base/1')"
  data backup >/dev/null
  check "data.sh discard exits 0" 0 "$(data discard)"
  check "a discarded copy is gone" "$OLD_STATE" "$(dsh "$state")"
  check "an unknown word is refused" 64 "$(data x)"

  docker exec -i "$C" sh -c "cat >/tmp/next.tar && mkdir /tmp/next && tar -xpf /tmp/next.tar -C /tmp/next && echo 0.0.9-r4 >/tmp/next/etc/snapotter/runtime-version" \
    <"$HERE/fake-runtime/dist/fake-runtime.tar"
  boot "$WORK/boot-old.log"
  wait_ready 20
  check "the old runtime answers readyz" 0 "$?"
  check "the next runtime unpacks while the old one runs" 0 \
    "$(dsh 'tar -C /tmp/next -cf - . | /opt/launcher/extract.sh 0.0.9-r4 >/dev/null 2>&1; echo $?')"
  check "the data of a running runtime is never copied" 75 "$(data backup)"
  check "or replaced" 75 "$(data restore)"
  check "the running runtime is never removed" 75 "$(docker exec "$C" /opt/launcher/remove.sh "$RV" >/dev/null 2>&1; echo $?)"
  check "another one is" 0 "$(docker exec "$C" /opt/launcher/remove.sh 0.0.9-r4 >/dev/null 2>&1; echo $?)"
  check "and only that one" "installed=$RV" "$(docker exec "$C" /opt/launcher/status.sh | grep '^installed=')"
  check "the old runtime still answers" ok "$(http /api/v1/readyz | head -c 2)"
  exec 7>&-
  wait_gone 25
fi

echo "--- remove"
docker exec "$C" /opt/launcher/remove.sh "$RV"
check "remove exits 0" 0 "$?"
check "status lists nothing" "installed=" "$(docker exec "$C" /opt/launcher/status.sh | grep '^installed=')"
check "runtime tree gone" gone "$(docker exec "$C" sh -c "[ -e /runtimes/$RV ] && echo there || echo gone")"

exit "$FAILED"
