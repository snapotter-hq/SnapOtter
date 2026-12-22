#!/usr/bin/env bash
# vm.sh <debian12|fedora> <dist dir>: boots a cloud image under KVM and runs guest.sh in it.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../../.." && pwd); V=$HOME/vm; mkdir -p "$V"; cd "$V"
if [ "$1" = debian12 ]; then U=https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-generic-amd64.qcow2; else
  B=https://dl.fedoraproject.org/pub/fedora/linux/releases
  N=$(curl -fsSL $B/ | grep -oE 'href="[0-9]+/' | grep -oE '[0-9]+' | sort -n | tail -1)
  D=$B/$N/Cloud/x86_64/images; F=$(curl -fsSL $D/ | grep -oE 'Fedora-Cloud-Base-Generic[^"<>]*\.qcow2' | head -1); U=$D/$F; fi
echo "image: $U"; curl -fsSL -o base.qcow2 "$U"; qemu-img resize base.qcow2 60G
ssh-keygen -q -t ed25519 -N '' -f key
cat >user-data <<U2
#cloud-config
users:
  - name: lt
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    ssh_authorized_keys: ["$(cat key.pub)"]
U2
echo 'instance-id: lt' >meta-data; cloud-localds seed.img user-data meta-data
sudo chmod 666 /dev/kvm
qemu-system-x86_64 -enable-kvm -cpu host -smp 4 -m 11000 -display none -serial file:serial.log -daemonize \
  -drive file=base.qcow2,if=virtio -drive file=seed.img,if=virtio,format=raw -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22
S="ssh -i $V/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ServerAliveInterval=15 -o ServerAliveCountMax=10"
for _ in $(seq 60); do $S -o ConnectTimeout=5 lt@127.0.0.1 true 2>/dev/null && break; sleep 3; done
$S lt@127.0.0.1 'cloud-init status --wait >/dev/null; mkdir -p repo dist bin'
tar -C "$REPO" -cf - apps/desktop/e2e tests/fixtures | $S lt@127.0.0.1 'tar -C repo -xf -'
tar -C "$2" -cf - . | $S lt@127.0.0.1 'tar -C dist -xf -'
tar -C "$(dirname "$(readlink -f "$(command -v node)")")" -cf - node | $S lt@127.0.0.1 'tar -C bin -xf -'
tar -C "$HOME/.cargo/bin" -cf - tauri-driver | $S lt@127.0.0.1 'tar -C bin -xf -'
G="bash repo/apps/desktop/e2e/linux-scratch/guest.sh"
rc=0; $S lt@127.0.0.1 "$G ${GUEST:-}" || rc=$?
if [ "${GUEST:-}" = power ]; then for f in deb appimage; do
  echo "##### $f: the machine restarts with the app open"
  $S lt@127.0.0.1 "$G hold $f" & H=$!
  $S lt@127.0.0.1 "timeout 180 bash -c 'until [ -e ~/lt/$f/holding ]; do sleep 1; done'" || rc=1
  B=$($S lt@127.0.0.1 cat /proc/sys/kernel/random/boot_id)
  $S lt@127.0.0.1 'sudo systemctl reboot' || true; wait $H || true
  N=$B; for _ in $(seq 60); do N=$($S -o ConnectTimeout=5 lt@127.0.0.1 cat /proc/sys/kernel/random/boot_id 2>/dev/null) && [ "$N" != "$B" ] && break; sleep 3; done
  [ -n "$N" ] && [ "$N" != "$B" ] && echo "PASS $f: control: a new boot" || { echo "FAIL $f: no new boot"; rc=1; }
  $S lt@127.0.0.1 "$G after $f" || rc=1
done; fi
$S lt@127.0.0.1 'tar -C lt -cf - $(cd lt && ls -d */evidence)' | tar -C "$HOME/lt" -xf - || true
exit $rc
