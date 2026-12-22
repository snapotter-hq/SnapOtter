#!/bin/sh
# The body of refresh.sh, run inside its container. D is the distro's root.
set -u
D=/w/distro
TAR=/dist/launcher-rootfs.tar
STAGE=/opt/.launcher-new
WANT=$(tar -xOf "$TAR" opt/launcher/VERSION)
failed=0
check() {
  if [ "$2" = "$3" ]; then printf 'ok   %s\n' "$1"; else
    printf 'FAIL %s: expected [%s], got [%s]\n' "$1" "$2" "$3"
    failed=1
  fi
}
# Everything in the distro runs through here. KILL=<command>:<before|after>
# makes that command kill the script that runs it, at that point.
in_distro() { env PATH="/shim:/usr/bin:/bin:/usr/sbin:/sbin" KILL="${KILL:-}" chroot "$D" "$@"; }

new_distro() {
  # new_distro: a distro with an older launcher that works, and user data.
  rm -rf "$D"
  mkdir -p "$D/proc" "$D/shim"
  tar -xpf "$TAR" -C "$D"
  echo 7 >"$D/opt/launcher/VERSION"
  echo '# old' >"$D/etc/wsl.conf"
  (cd "$D/opt/launcher" && sha256sum -- * | grep -v ' SHA256SUMS$' >/w/sums; mv /w/sums SHA256SUMS)
  echo library >"$D/data/data.img"
  echo runtime >"$D/runtimes/2.4.0-r1.complete"
  for _c in sync mv exch rm; do
    _real=$(chroot "$D" /bin/sh -c "PATH=/usr/bin:/bin; command -v $_c")
    cat >"$D/shim/$_c" <<SHIM
#!/bin/sh
[ "\${KILL:-}" != $_c:before ] || { kill -9 \$PPID; exit 1; }
$_real "\$@" || exit
[ "\${KILL:-}" != $_c:after ] || kill -9 \$PPID
SHIM
    chmod 755 "$D/shim/$_c"
  done
}
launcher_now() { in_distro /opt/launcher/status.sh 2>/dev/null | sed -n 's/^launcher=//p'; }
unpack() { in_distro /bin/tar -x -p -f - "--one-top-level=$STAGE" opt/launcher etc/wsl.conf; }
swap() { in_distro sh "$STAGE/opt/launcher/refresh.sh" "$WANT"; }
shell_start() {
  # What the shell does on every start.
  [ "$(launcher_now)" != "$WANT" ] || return 0
  in_distro /bin/rm -rf "$STAGE" && unpack <"$TAR" 2>/dev/null && swap && [ "$(launcher_now)" = "$WANT" ]
}
same_as_tar() {
  rm -rf /w/ref
  mkdir /w/ref
  tar -xpf "$TAR" -C /w/ref opt/launcher etc/wsl.conf
  diff -r "$D/opt/launcher" /w/ref/opt/launcher >/dev/null && cmp -s "$D/etc/wsl.conf" /w/ref/etc/wsl.conf && echo yes || echo no
}
recovers() {
  # recovers NAME: the next start ends with the shipped launcher, whole.
  shell_start
  check "$1: the next start succeeds" 0 "$?"
  check "$1: every launcher file is the shipped one" yes "$(same_as_tar)"
  check "$1: no staging folder left" no "$([ -e "$D$STAGE" ] && echo yes || echo no)"
  check "$1: the data and runtimes are untouched" "library runtime" "$(cat "$D/data/data.img" "$D/runtimes/2.4.0-r1.complete" | xargs)"
}

new_distro
check "an older launcher works before the refresh" 7 "$(launcher_now)"
recovers "a clean refresh"

echo "--- a launcher an earlier refresh left broken"
for f in lib.sh status.sh boot.sh enter.sh; do
  new_distro
  tar -xpf "$TAR" -C "$D" opt/launcher
  size=$(stat -c %s "$D/opt/launcher/$f")
  truncate -s $((size / 2)) "$D/opt/launcher/$f"
  recovers "half of $f"
done
new_distro
rm "$D/opt/launcher/status.sh"
recovers "no status.sh"
new_distro
: >"$D/opt/launcher/status.sh"
recovers "an empty status.sh"
new_distro
tar -xpf "$TAR" -C "$D" opt/launcher
sed -i '$d' "$D/opt/launcher/SHA256SUMS"
recovers "a short SHA256SUMS"

echo "--- a broken launcher with a crashed session's runtime still up"
status_of() { in_distro /opt/launcher/status.sh 2>/dev/null | sed -n "s/^$1=//p"; }
new_distro
mount -t proc proc "$D/proc"
mkdir -p "$D/run/snapotter-launcher"
# Stands in for boot.sh: PID 1 of its own PID namespace, holding the lock.
# exec, so $! is unshare and its only child is the init.
(exec chroot "$D" /bin/sh -c 'exec 9>/run/snapotter-launcher/boot.lock; flock 9
  exec unshare --pid --fork /bin/sh -c "trap \"exit 0\" TERM; while :; do sleep 1; done"') &
runtime=$!
init=
tries=0
while [ -z "$init" ] && [ "$tries" -lt 50 ]; do
  # Before it becomes unshare, its child is flock.
  [ "$(cat "/proc/$runtime/comm" 2>/dev/null)" != unshare ] ||
    init=$(tr -d ' ' <"/proc/$runtime/task/$runtime/children")
  [ -n "$init" ] || sleep 0.1
  tries=$((tries + 1))
done
check "a live runtime: it started" yes "$([ -n "$init" ] && echo yes || echo no)"
echo "$init" >"$D/run/snapotter-launcher/init.pid"
rm "$D/opt/launcher/status.sh"
recovers "a live runtime"
check "a live runtime: it survived the swap" yes "$(kill -0 "$init" 2>/dev/null && echo yes || echo no)"
check "a live runtime: the new status.sh finds it" "yes held" "$(status_of running) $(status_of boot_lock)"
in_distro /opt/launcher/stop.sh 15
check "a live runtime: the new stop.sh stops it cleanly" 0 "$?"
check "a live runtime: nothing is left running" "no free" "$(status_of running) $(status_of boot_lock)"
# unshare ignores TERM, so a failed stop would leave this waiting for good.
kill -9 ${init:-"$runtime"} 2>/dev/null
wait "$runtime" 2>/dev/null
umount "$D/proc"

echo "--- the unpack cut short"
first=$(tar -tRf "$TAR" | sed -n 's/^block \([0-9]*\): opt\/launcher\/.*/\1/p' | head -1)
last=$(tar -tRf "$TAR" | sed -n 's/^block \([0-9]*\): opt\/launcher\/.*/\1/p' | tail -1)
block=$first
cuts=0
unsafe=
while [ "$block" -le $((last + 4)) ]; do
  for off in 0 700; do
    new_distro
    # The shell only swaps after a clean unpack; the swap has to refuse a
    # short one by itself too, so run it whatever tar said.
    head -c $((block * 512 + off)) "$TAR" | unpack 2>/dev/null
    swap >/dev/null 2>&1 && swapped=yes || swapped=no
    now=$(launcher_now)
    case "$swapped $now" in
      "no 7" | "yes $WANT") ;;
      *) unsafe="$unsafe block $block+$off: swapped=$swapped launcher=$now;" ;;
    esac
    cuts=$((cuts + 1))
  done
  block=$((block + 7))
done
check "$cuts cuts each leave a whole launcher" "" "$unsafe"
new_distro
head -c $(((block + first) * 256)) "$TAR" | unpack 2>/dev/null
recovers "a cut unpack"

echo "--- the swap killed at each step"
for step in sync:before sync:after mv:before mv:after exch:before exch:after rm:before rm:after; do
  new_distro
  in_distro /bin/rm -rf "$STAGE"
  unpack <"$TAR"
  KILL=$step swap 2>/dev/null
  check "$step: the swap was killed" 137 "$?"
  now=$(launcher_now)
  case $step in
    exch:after | rm:*) check "$step: the new launcher is in place" "$WANT" "$now" ;;
    *) check "$step: the old launcher still works" 7 "$now" ;;
  esac
  in_distro /bin/rm -rf "$STAGE"
  recovers "$step"
done
new_distro
in_distro /bin/rm -rf "$STAGE"
unpack <"$TAR"
in_distro sh "$STAGE/opt/launcher/refresh.sh" 999 2>/dev/null
check "a launcher of another version is refused" 65 "$?"
check "and the old one still works" 7 "$(launcher_now)"
[ "$failed" = 0 ] && echo "all passed"
exit "$failed"
