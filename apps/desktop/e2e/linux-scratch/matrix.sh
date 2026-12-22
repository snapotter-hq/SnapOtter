#!/usr/bin/env bash
# matrix.sh <deb|appimage> <dist dir>: the release matrix, as an ordinary user
# whose home has a space and non-English letters. Runs on a throwaway VM.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); SRC=$(cd "$HERE/../../../.." && pwd)
FMT=$1 DIST=$(realpath "$2") rc=0 U=lt H="/home/Zoë Müller 测试"
s() { echo; echo "##### $FMT: $*"; }
sudo useradd -m -d "$H" -s /bin/bash $U
echo "$U ALL=(ALL) NOPASSWD:ALL" | sudo tee /etc/sudoers.d/lt >/dev/null   # for iptables and the balloon
sudo cp ~/.cargo/bin/tauri-driver /usr/local/bin/
sudo mkdir -p /opt/lt; sudo cp -r "$SRC/apps" "$SRC/tests" /opt/lt/; sudo chown -R $U /opt/lt
UIDN=$(id -u $U); LT="$H/lt"
sudo -u $U mkdir -p "$LT"
phases() { # [VAR=value...] -- <phase>...
  local e=(); while [ "$1" != -- ]; do e+=("$1"); shift; done; shift
  s "$*"
  (cd / && sudo -u $U -H env LANG=C.UTF-8 "PATH=$PATH" REPO=/opt/lt "${e[@]}" bash /opt/lt/apps/desktop/e2e/linux-scratch/run.sh "$FMT" "$APP" "$@") || rc=1
}
cut_net() { for t in iptables ip6tables; do sudo $t -A OUTPUT ! -o lo -m owner --uid-owner $UIDN -j REJECT; done; }
restore_net() { for t in iptables ip6tables; do sudo $t -D OUTPUT ! -o lo -m owner --uid-owner $UIDN -j REJECT; done; }
cap_on() { # every connection and DNS question of this user, before any REJECT
  for t in iptables ip6tables; do
    sudo $t -I OUTPUT ! -o lo -m owner --uid-owner $UIDN -j NFLOG --nflog-group 5
    sudo $t -I OUTPUT -o lo -p udp --dport 53 -m owner --uid-owner $UIDN -j NFLOG --nflog-group 5
  done
  sudo tcpdump -i nflog:5 -s 600 -U -w "/tmp/$1.pcap" 2>/dev/null & sleep 2
}
cap_off() {
  sleep 1; sudo pkill -INT tcpdump; sleep 1
  for t in iptables ip6tables; do
    sudo $t -D OUTPUT ! -o lo -m owner --uid-owner $UIDN -j NFLOG --nflog-group 5
    sudo $t -D OUTPUT -o lo -p udp --dport 53 -m owner --uid-owner $UIDN -j NFLOG --nflog-group 5
  done
  sudo chmod 644 "/tmp/$1.pcap"
  echo "--- $1: DNS names"; tshark -r "/tmp/$1.pcap" -Y dns.qry.name -T fields -e dns.qry.name 2>/dev/null | sort | uniq -c
  echo "--- $1: TLS server names"; tshark -r "/tmp/$1.pcap" -Y tls.handshake.extensions_server_name -T fields -e tls.handshake.extensions_server_name 2>/dev/null | sort | uniq -c
  echo "--- $1: addresses"; tshark -r "/tmp/$1.pcap" -Y 'tcp.flags.syn==1' -T fields -e ip.dst -e ipv6.dst -e tcp.dstport 2>/dev/null | sort | uniq -c
}
names() { # <capture> [from epoch]: the DNS names asked for
  tshark -r "/tmp/$1.pcap" -Y "dns.qry.name && frame.time_epoch >= ${2:-0}" -T fields -e dns.qry.name 2>/dev/null | sort | uniq -c
}
TELE='posthog|sentry|e\.snapotter\.com'
block_tele() { # telemetry names are refused after the capture has seen them, so tests send nothing
  sudo modprobe xt_string || { sudo apt-get install -y -qq "linux-modules-extra-$(uname -r)" >/dev/null; sudo modprobe xt_string; }
  for t in iptables ip6tables; do for n in posthog sentry; do
    sudo $t "$1" OUTPUT -p udp --dport 53 -m owner --uid-owner $UIDN -m string --algo bm --string $n -j REJECT || return 1
  done; done
}
install_app() {
  if [ "$FMT" = deb ]; then sudo apt-get install -y "$DIST"/*.deb 2>&1 | tail -2; APP=/usr/bin/snapotter
  else
    APP="$LT/Mes applis/SnapOtter été.AppImage"
    sudo -u $U mkdir -p "$(dirname "$APP")"; sudo cp "$DIST"/*.AppImage "$APP"; sudo chown $U "$APP"; sudo chmod 755 "$APP"
  fi
}
(cd "$DIST" && sha256sum *.deb *.AppImage)
s install; T=$SECONDS; install_app; echo "installed in $((SECONDS - T)) s"
if [ "$FMT" = appimage ]; then
  echo 'polkit.addRule(function(a,s){ if (a.id=="org.freedesktop.policykit.exec") return polkit.Result.YES; });' | sudo tee /etc/polkit-1/rules.d/00-lt.rules >/dev/null
fi

s "first tool, then opting out in Settings"
if block_tele -A; then
  C="$LT/clicks"
  cap_on tele-first; phases "RUN=$C" -- m-clicks; cap_off tele-first
  if [ -n "${QUICK:-}" ]; then
    phases "RUN=$C" WM=1 -- m-ui m-reset; block_tele -D
    mkdir -p "/tmp/ev/$FMT"; sudo cp -r "$C/evidence" "/tmp/ev/$FMT/quick"; sudo chmod -R a+rX /tmp/ev; exit $rc
  fi
  cap_on tele-on; phases "RUN=$C" -- m-tele-on; cap_off tele-on
  names tele-on | grep -qE "$TELE" && echo "PASS control: the capture sees telemetry names" || { echo "FAIL control: no telemetry name seen"; rc=1; }
  cap_on tele-off; phases "RUN=$C" -- m-tele-off; cap_off tele-off
  O=$(sudo cat "$C/opted-out" 2>/dev/null)
  if [ -z "$O" ]; then echo "FAIL the opt-out phase left no time"; rc=1
  else echo "--- names after opting out"; names tele-off "$O"
    names tele-off "$O" | grep -E "$TELE" && { echo "FAIL telemetry after opting out"; rc=1; } || echo "PASS no telemetry after opting out, up to and including quitting"; fi
  cap_on tele-still; phases "RUN=$C" -- m-tele-still; cap_off tele-still
  [ "$(names tele-still | wc -l)" -gt 0 ] && echo "PASS control: the capture sees other names" || echo "note: no names at all in tele-still"
  names tele-still | grep -E "$TELE" && { echo "FAIL telemetry after a restart"; rc=1; } || echo "PASS no telemetry after a restart"
  block_tele -D
  sudo cp -r "$C/evidence" /tmp/ev-clicks; sudo rm -rf "$C"
else echo "FAIL can't block telemetry names; opt-out not tested"; rc=1; fi

if [ "$FMT" = appimage ]; then
  (cd / && sudo -u $U -H "$APP" --remove-sandbox-helper); echo "remove helper exit $?"
  # Which step fails, and whether the inherited runtime dir is what it trips on.
  (cd / && sudo -u $U -H env | grep -E '^(XDG|TMPDIR)'; sudo -u $U ls -ld "/run/user/$UIDN" /tmp)
  (cd / && sudo -u $U -H "$APP" --install-sandbox-helper); echo "helper exit $?"
  if [ ! -e /usr/local/lib/snapotter/bwrap ]; then (cd / && sudo -u $U -H env -u XDG_RUNTIME_DIR "$APP" --install-sandbox-helper); echo "helper without XDG_RUNTIME_DIR exit $?"; fi
  [ -e /usr/local/lib/snapotter/bwrap ] || { echo "FAIL no sandbox helper; stopping"; exit 1; }
fi

s "small disk"
sudo truncate -s 24G /mnt/small.img; sudo mkfs.ext4 -qm 0 /mnt/small.img
sudo -u $U mkdir -p "$LT/small"; sudo mount -o loop /mnt/small.img "$LT/small"; sudo chown $U "$LT/small"
sudo fallocate -l 19G "$LT/small/balloon"; df -h "$LT/small"
phases "RUN=$LT/small" "BALLOON=$LT/small/balloon" -- m-disk
sudo cp -r "$LT/small/evidence" "/tmp/ev-disk"; sudo fuser -km "$LT/small"; sleep 1; sudo umount "$LT/small"; sudo rm -f /mnt/small.img

cap_on opt-out
phases -- m-offline m-resume m-work m-idle
cap_off opt-out
phases -- m-local m-crash m-kept
PORT=$(sudo jq .port "$LT/$FMT/xdg-data/snapotter/shell.json")
python3 -m http.server "$PORT" --bind 127.0.0.1 -d /var/empty >/dev/null 2>&1 & BUSY=$!
sleep 1; phases -- m-port; kill $BUSY
phases WM=1 -- m-ui
phases -- m-ai
cut_net; phases -- m-offline-use; restore_net

s "remove, reinstall"
if [ "$FMT" = deb ]; then sudo apt-get remove -y snapotter 2>&1 | tail -2; else sudo rm -f "$APP"; fi
sudo du -sh "$LT/$FMT/xdg-data/snapotter"; install_app
phases -- m-kept

cut_net; cap_on analytics-on-offline
phases -- m-analytics-on m-idle
cap_off analytics-on-offline; restore_net
cut_net; phases WM=1 -- m-reset; restore_net
sudo mkdir -p "/tmp/ev/$FMT"; sudo cp -r "$LT/$FMT/evidence" "/tmp/ev/$FMT/main"; sudo cp -r /tmp/ev-disk "/tmp/ev/$FMT/disk"; sudo cp -r /tmp/ev-clicks "/tmp/ev/$FMT/clicks"
sudo cp "$LT/$FMT/xdg-data/snapotter/logs/shell.log" "/tmp/ev/$FMT/"; sudo chmod -R a+rX /tmp/ev
df -h /; exit $rc
