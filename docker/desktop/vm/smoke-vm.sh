#!/usr/bin/env bash
# Boots the macos-arm64 artifacts under vfkit and gvproxy on a Mac, the way
# Plan 4's shell will: a read-only root disk, a fresh sparse data disk, the
# launch env on its own read-only disk, one port on both sides of gvproxy.
# Then: the desktop guard, six tools, a vsock stop, a warm boot that keeps the
# data, and a root disk that never changed. Uses /tmp for sockets because a
# unix socket path must stay under 104 bytes. The session token never goes on
# a command line (every user can read argv with ps): curl reads it from a
# 0600 header file, the tool smoke from SO_DESKTOP_TOKEN.
#   smoke-vm.sh <dir with the .zst artifacts> <runtime-version> <repo-root>
set -uo pipefail
dir=$(cd "${1:?dir}" && pwd)
rv=${2:?runtime version}
repo=${3:?repo root}
here=$(cd "$(dirname "$0")" && pwd)
CACHE=$HOME/Library/Caches/snapotter-desktop-test
RUN=/tmp/so-desktop-vm
VM=$dir/vm
PORT=18353
FAILED=0
VFPID=
GVPID=
STOPPID=
# arm64.nosve arm64.nosme: on an M4 the 6.1 kernel advertises sve2 without
# sve, and libx264 dies with SIGILL in its SVE code (the shell's vfkit.rs).
CMDLINE="console=tty0 console=hvc0 root=LABEL=snapotter-root ro rootfstype=ext4 init=/opt/snapotter-vm/vm-init.sh net.ifnames=0 panic=0 arm64.nosve arm64.nosme"
check() {
  if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; FAILED=1; fi
}
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@"; }
fetch_tool() {
  if [ -x "$CACHE/$1" ] && echo "$3  $CACHE/$1" | shasum -a 256 -c - > /dev/null 2>&1; then return 0; fi
  mkdir -p "$CACHE"
  curl -fsSL -o "$CACHE/$1" "$2"
  echo "$3  $CACHE/$1" | shasum -a 256 -c - > /dev/null || { echo "$1 does not match its pinned sha256" >&2; exit 1; }
  chmod +x "$CACHE/$1"
}
# A pid file can outlive its process and the pid be reused, so a pid read
# from one is only signalled while it still names the expected program.
pid_from() {
  [ -s "$RUN/$1.pid" ] || return 1
  p=$(tr -dc '0-9' < "$RUN/$1.pid")
  [ -n "$p" ] && ps -p "$p" -o comm= 2> /dev/null | grep -q "$1" && echo "$p"
}
# Signals each pid, waits up to 10 s for it to go, then SIGKILLs what is left.
end_pids() {
  sig=$1
  shift
  for p in "$@"; do kill "-$sig" "$p" 2> /dev/null; done
  for _ in $(seq 1 40); do
    alive=0
    for p in "$@"; do kill -0 "$p" 2> /dev/null && alive=1; done
    [ "$alive" = 0 ] && return 0
    sleep 0.25
  done
  for p in "$@"; do kill -9 "$p" 2> /dev/null; done
  sleep 0.5
}
# Every process a boot started, from its $! and from its pid file, so a failed
# boot never leaves a vfkit or gvproxy behind for the next one to orphan.
stop_children() {
  vf="$VFPID $(pid_from vfkit)"
  gv="$GVPID $(pid_from gvproxy)"
  # shellcheck disable=SC2086 # word splitting the pid lists is the point
  [ -n "${vf// /}" ] && end_pids 9 $vf
  # shellcheck disable=SC2086
  [ -n "${gv// /}" ] && end_pids 15 $gv
  # shellcheck disable=SC2086
  [ -n "$STOPPID" ] && end_pids 15 $STOPPID
  VFPID='' GVPID='' STOPPID=''
  rm -f "$RUN"/*.sock "$RUN"/*.pid
}
# shellcheck disable=SC2329
stop_all() {
  stop_children
  rm -f "$RUN/auth.header" "$RUN/gvproxy.token"
}
hardstop() {
  curl -s -o /dev/null --unix-socket "$RUN/vfkit.sock" -X POST -d '{"state":"HardStop"}' http://vfkit/vm/state
  sleep 2
}
port_free() {
  for _ in $(seq 1 40); do
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN > /dev/null 2>&1 || return 0
    sleep 0.25
  done
  return 1
}
# Fails if the token appears in any of the files, without the token ever
# being an argument: python reads it from the environment.
token_absent() {
  SO_TOKEN=$TOKEN python3 -I -c '
import os, sys
token = os.environ["SO_TOKEN"].encode()
hits = []
for path in sys.argv[1:]:
    try:
        with open(path, "rb") as f:
            if token in f.read():
                hits.append(path)
    except FileNotFoundError:
        pass
for path in hits:
    print("FAIL the token reached " + path)
sys.exit(1 if hits else 0)
' "$@"
}
write_env() {
  SO_TOKEN=$TOKEN SO_INSTANCE=$1 SO_PORT=$PORT python3 -I -c '
import os, sys
e = os.environ
lines = [
    "SNAPOTTER_DESKTOP=1",
    "SNAPOTTER_DESKTOP_TOKEN=" + e["SO_TOKEN"],
    "PORT=" + e["SO_PORT"],
    "AUTH_ENABLED=false",
    "SNAPOTTER_TELEMETRY=0",
    "EMBEDDED_DB_PASSWORDS=1",
    "SNAPOTTER_INSTANCE_ID=" + e["SO_INSTANCE"],
    "SNAPOTTER_ANALYTICS_DEFAULT=off",
    "SNAPOTTER_HOST_OS=darwin",
    "SNAPOTTER_HOST_ARCH=arm64",
    "SNAPOTTER_INSTALL_FORMAT=dmg",
    "SNAPOTTER_RUNTIME_BACKEND=vz-vfkit",
]
data = ("\n".join(lines) + "\n").encode()
data += b"\0" * (1048576 - len(data))
fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
os.write(fd, data)
os.close(fd)
' "$VM/env.img"
}
boot() {
  label=$1
  shift
  log=$VM/logs/$label
  mkdir -p "$log"
  stop_children
  port_free || { echo "$label: port $PORT is still busy"; return 1; }
  (umask 077 && openssl rand -hex 32 > "$RUN/gvproxy.token")
  "$CACHE/gvproxy" -mtu 1500 -ssh-port -1 -api-token-file "$RUN/gvproxy.token" \
    -listen "unix://$RUN/gvproxy.sock" -listen-vfkit "unixgram://$RUN/net.sock" \
    -pid-file "$RUN/gvproxy.pid" -log-file "$log/gvproxy.log" < /dev/null > "$log/gvproxy.out" 2>&1 &
  GVPID=$!
  for _ in $(seq 1 50); do
    [ -S "$RUN/gvproxy.sock" ] && [ -S "$RUN/net.sock" ] && break
    sleep 0.2
  done
  curl -fsS --unix-socket "$RUN/gvproxy.sock" -X POST http://gvproxy/services/forwarder/expose \
    -d "{\"local\":\"127.0.0.1:$PORT\",\"remote\":\"192.168.127.2:$PORT\"}" || {
    echo "$label: gvproxy did not take the port forward"
    stop_children
    return 1
  }
  "$CACHE/vfkit" --cpus 4 --memory 4608 \
    --bootloader "linux,kernel=$VM/Image,initrd=$VM/initrd.img,cmdline=\"$CMDLINE $*\"" \
    --device "virtio-blk,path=$VM/rootfs.img,readonly,deviceId=snapotter-root" \
    --device "virtio-blk,path=$VM/data.img,deviceId=snapotter-data" \
    --device "virtio-blk,path=$VM/swap.img,deviceId=snapotter-swap" \
    --device "virtio-blk,path=$VM/env.img,readonly,deviceId=snapotter-env" \
    --device "virtio-net,unixSocketPath=$RUN/net.sock,mac=5a:94:ef:e4:0c:ee" \
    --device "virtio-serial,logFilePath=$log/console.log" \
    --device virtio-rng \
    --device "virtio-vsock,port=6,socketURL=$RUN/control.sock,connect" \
    --restful-uri "unix://$RUN/vfkit.sock" --pidfile "$RUN/vfkit.pid" \
    < /dev/null > "$log/vfkit.log" 2>&1 &
  VFPID=$!
  t0=$(date +%s)
  # A boot that hangs must not hang the smoke: 120 s, then HardStop (spike A2).
  while [ $(($(date +%s) - t0)) -lt 120 ]; do
    if [ "$(code "http://127.0.0.1:$PORT/api/v1/readyz")" = 200 ]; then
      echo "$label: readyz after $(($(date +%s) - t0)) s"
      return 0
    fi
    if ! kill -0 "$VFPID" 2> /dev/null; then
      echo "$label: vfkit exited during boot"
      tail -n 40 "$log/console.log"
      stop_children
      return 1
    fi
    sleep 0.5
  done
  echo "$label: no readyz within 120 s"
  tail -n 40 "$log/console.log"
  hardstop
  stop_children
  return 1
}
stop_vm() {
  vfpid=$(pid_from vfkit)
  if [ -z "$vfpid" ]; then
    check "$1: vfkit wrote a pid file for a running vfkit" missing present
    stop_children
    return
  fi
  t0=$(date +%s)
  # The deadline starts at the request, not at the reply (spike A2).
  python3 -I "$here/vsock-cmd.py" "$RUN/control.sock" stop > "$RUN/stop.reply" 2>&1 &
  STOPPID=$!
  for _ in $(seq 1 60); do
    kill -0 "$vfpid" 2> /dev/null || break
    sleep 0.25
  done
  if kill -0 "$vfpid" 2> /dev/null; then
    hardstop
    check "$1: the vsock stop powers the VM off within 15 s" running stopped
  else
    check "$1: the vsock stop powers the VM off within 15 s ($(tr -d '\n' < "$RUN/stop.reply"))" stopped stopped
  fi
  echo "$1: vfkit gone $(($(date +%s) - t0)) s after the stop request"
  # gvproxy holds the forwarded port; the next boot needs it gone and the port free.
  stop_children
  port_free || check "$1: port $PORT is free after the stop" busy free
}
# Read from the settings row, not /config/analytics: that route blanks the id
# whenever analytics is off, and the launch env turns it off.
instance_id() {
  curl -s -H "@$RUN/auth.header" "http://127.0.0.1:$PORT/api/v1/settings/instance_id" |
    python3 -I -c 'import json, sys; print(json.load(sys.stdin)["value"])'
}

trap stop_all EXIT
fetch_tool vfkit https://github.com/crc-org/vfkit/releases/download/v0.6.4/vfkit 0ed83fc8ca7aa708598835480dba1362406aa7cd1dab3b27464eb76327d9652d
fetch_tool gvproxy https://github.com/containers/gvisor-tap-vsock/releases/download/v0.9.0/gvproxy-darwin e2a6825ba789fe588828b418c09aaf16525dec6d8cb2d16c94e72535dd4606be
codesign -d --entitlements - "$CACHE/vfkit" 2> /dev/null | grep -q com.apple.security.virtualization ||
  { echo "vfkit lacks the virtualization entitlement" >&2; exit 1; }
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN > /dev/null 2>&1; then echo "port $PORT is busy" >&2; exit 1; fi
# The run dir holds the token header and the control sockets: ours alone.
[ -d "$RUN" ] || mkdir -m 700 "$RUN" || exit 1
if [ -L "$RUN" ] || [ ! -O "$RUN" ]; then echo "$RUN is not a directory owned by $(id -un)" >&2; exit 1; fi
chmod 700 "$RUN" || exit 1
rm -rf "$VM"
mkdir -p "$VM" || exit 1
unpack() { zstd -q -d "$@" || { echo "could not unpack $1" >&2; exit 1; }; }
unpack "$dir/snapotter-runtime-$rv-macos-arm64-rootfs.img.zst" --long=27 --sparse -o "$VM/rootfs.img"
unpack "$dir/snapotter-runtime-$rv-macos-arm64-kernel.zst" -o "$VM/Image"
unpack "$dir/snapotter-runtime-$rv-macos-arm64-initrd.zst" -o "$VM/initrd.img"
root_sha=$(shasum -a 256 "$VM/rootfs.img" | cut -d ' ' -f 1)
mkfile -n 256g "$VM/data.img" || { echo "could not create the data disk" >&2; exit 1; }
mkfile -n 2g "$VM/swap.img" || { echo "could not create the swap disk" >&2; exit 1; }
TOKEN=$(openssl rand -hex 32)
[ ${#TOKEN} = 64 ] || { echo "could not make a token" >&2; exit 1; }
(umask 077 && printf 'Cookie: snapotter-desktop=%s\n' "$TOKEN" > "$RUN/auth.header") || exit 1
IID1=$(uuidgen | tr '[:upper:]' '[:lower:]')
IID2=$(uuidgen | tr '[:upper:]' '[:lower:]')

write_env "$IID1"
if boot cold snapotter.format_data=1; then
  check "cold: a foreign Host is refused" "$(code -H "Host: evil.example:$PORT" "http://127.0.0.1:$PORT/api/v1/health")" 403
  check "cold: a request without the token is refused" "$(code "http://127.0.0.1:$PORT/api/v1/settings")" 401
  check "cold: the instance id came from the launch env disk" "$(instance_id)" "$IID1"
  SO_DESKTOP_TOKEN=$TOKEN bash "$repo/docker/desktop/runtime-tool-smoke.sh" "http://127.0.0.1:$PORT" "$repo" || FAILED=1
  stop_vm cold
else
  FAILED=1
fi
grep -q 'vm-init: launch env: 12 variables' "$VM/logs/cold/console.log" ||
  { echo "FAIL the guest did not load the 12 launch variables"; FAILED=1; }

write_env "$IID2"
if boot warm; then
  check "warm: the data disk kept the first instance id" "$(instance_id)" "$IID1"
  stop_vm warm
else
  FAILED=1
fi
for label in cold warm; do
  token_absent "$VM/logs/$label/console.log" "$VM/logs/$label/vfkit.log" \
    "$VM/logs/$label/gvproxy.log" "$VM/logs/$label/gvproxy.out" || FAILED=1
done
check "the root disk is unchanged after both boots" "$(shasum -a 256 "$VM/rootfs.img" | cut -d ' ' -f 1)" "$root_sha"
check "the 256 GiB data disk stays sparse" "$([ "$(du -k "$VM/data.img" | cut -f 1)" -lt 4194304 ] && echo yes)" yes
exit "$FAILED"
