#!/usr/bin/env bash
# updates.sh <appimage|deb> <fleet-out>: fleet builds 2.4.0 to 2.4.1, throwaway keys, throwaway VM.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../../.." && pwd); E2E="$REPO/apps/desktop/e2e/linux"
FMT=$1 F=$(realpath "$2") rc=0; ls -l "$F"
one() { find "$F" -name "*$1*$2" | head -1; }
export RV=2.4.0-r1 FLEET_OUT=$HOME/lt/keys RUN=$HOME/lt/$FMT SNAPOTTER_TEST_RUNTIME_BASE=https://dl.snapotter.com/runtime
mkdir -p "$FLEET_OUT/$RV"
jq -r 'if (.current|type)=="string" then .current else .current.publicKey // .current.key end' "$REPO/docker/desktop/release-keys.json" >"$FLEET_OUT/$RV/test-public-key.txt"
if [ "$FMT" = appimage ]; then
  echo 'polkit.addRule(function(a,s){ if (a.id=="org.freedesktop.policykit.exec") return polkit.Result.YES; });' | sudo tee /etc/polkit-1/rules.d/00-lt.rules >/dev/null
  chmod +x "$F"/*.AppImage; A=$(one 2.4.0 .AppImage); B=$(one 2.4.1 .AppImage)
  "$A" --install-sandbox-helper || exit 1
  UPDATE_APP=$B bash "$E2E/run-acceptance.sh" appimage "$A" first updater; exit $?
fi
A=$(one 2.4.0 .deb); B=$(one 2.4.1 .deb)
sudo apt-get install -y "$A" 2>&1 | tail -2
bash "$E2E/run-acceptance.sh" deb /usr/bin/snapotter first || rc=1
{ sed '/^async function main/,$d' "$E2E/updater.mjs" | sed 's|^const INSTALLED = .*|const INSTALLED = "/usr/bin/snapotter";|'; cat "$HERE/deb-update.main.mjs"; } >"$E2E/lt-deb.gen.mjs"
export OPENED=$HOME/lt/opened; mkdir -p ~/lt/bin
printf '#!/bin/sh\nprintf "%%s\\n" "$1" >"%s"\n' "$OPENED" >~/lt/bin/xdg-open; chmod +x ~/lt/bin/xdg-open; export PATH="$HOME/lt/bin:$PATH"
phase() { # <name>
  rm -f "$OPENED" "$RUN/display"
  Xvfb -displayfd 3 -screen 0 1600x1000x24 -nolisten tcp 3>"$RUN/display" >/dev/null 2>&1 & X=$!
  for _ in $(seq 50); do [ -s "$RUN/display" ] && break; sleep 0.1; done
  mkdir -p "$RUN/update"
  (unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY
   export DEB_PHASE=$1 REPO DISPLAY=":$(tr -d '[:space:]' <"$RUN/display")" UPDATE_APP=$B XDG_DATA_HOME="$RUN/xdg-data" XDG_CONFIG_HOME="$RUN/xdg-config" XDG_CACHE_HOME="$RUN/xdg-cache" XDG_RUNTIME_DIR="$RUN/xdg-runtime"
   export DATA_ROOT="$RUN/xdg-data/snapotter" EVIDENCE="$RUN/evidence" SNAPOTTER_TEST_RUNTIME_VERSION=$RV SNAPOTTER_TEST_SESSION_FILE="$RUN/session.json" SNAPOTTER_TEST_PUBKEY="$(cat "$FLEET_OUT/$RV/test-public-key.txt")"
   dbus-run-session -- node "$E2E/lt-deb.gen.mjs") || rc=1
  kill $X; tail -30 "$RUN/xdg-data/snapotter/logs/shell.log"
}
echo "##### dpkg -i"; DEB_NEW=$B phase dpkg
echo "##### apt from a local repository built by apt-repo.sh"
sudo apt-get install -y --allow-downgrades "$A" 2>&1 | tail -1
R=$HOME/lt/repo; mkdir -p "$R" ~/lt/debs; cp "$A" ~/lt/debs/snapotter_2.4.0_amd64.deb; cp "$B" ~/lt/debs/snapotter_2.4.1_amd64.deb
cat >~/lt/bin/fake-aws <<'X'
#!/usr/bin/env bash
# Stands in for the aws CLI over a local folder. Never touches the network.
R=$HOME/lt/repo; pos=(); prefix=
while [ $# -gt 0 ]; do case $1 in
  --prefix) prefix=$2; shift 2 ;;
  --endpoint-url|--content-type|--cache-control|--bucket|--max-keys|--query|--output) shift 2 ;;
  --*) shift ;; *) pos+=("$1"); shift ;; esac; done
p() { case $1 in s3://*) echo "$R/${1#s3://*/}" ;; *) echo "$1" ;; esac; }
case "${pos[0]} ${pos[1]}" in
  "s3api list-objects-v2") ls "$R/$prefix"* >/dev/null 2>&1 && echo 1 || echo 0 ;;
  "s3 cp") a=$(p "${pos[2]}") b=$(p "${pos[3]}"); mkdir -p "$(dirname "$b")"; cp "$a" "$b" ;;
  "s3 rm") rm "$(p "${pos[2]}")" ;;
  *) echo "fake-aws: ${pos[*]}" >&2; exit 1 ;; esac
X
chmod +x ~/lt/bin/fake-aws
export GNUPGHOME=$HOME/lt/gpg; mkdir -m 700 "$GNUPGHOME"
gpg --batch --quiet --passphrase '' --quick-gen-key 'Throwaway <throwaway@example.invalid>' rsa3072 sign never
export AWS=$HOME/lt/bin/fake-aws R2_ACCOUNT_ID=none R2_ACCESS_KEY_ID=none R2_SECRET_ACCESS_KEY=none R2_BUCKET=local
APT_GPG_PRIVATE_KEY=$(gpg --batch --armor --export-secret-keys); export APT_GPG_PRIVATE_KEY
for v in 2.4.0 2.4.1; do bash "$REPO/scripts/desktop/apt-repo.sh" ~/lt/debs $v production 3 || rc=1; done
unset APT_GPG_PRIVATE_KEY GNUPGHOME
python3 -I -m http.server 18600 --bind 127.0.0.1 -d "$R" >/dev/null 2>&1 & W=$!; sleep 1
curl -fsS http://127.0.0.1:18600/apt/snapotter.asc | sudo tee /etc/apt/keyrings/snapotter.asc >/dev/null
echo 'deb [arch=amd64 signed-by=/etc/apt/keyrings/snapotter.asc] http://127.0.0.1:18600/apt stable main' | sudo tee /etc/apt/sources.list.d/snapotter.list
sudo apt-get update 2>&1 | grep -E '18600|W:|E:'; apt-cache policy snapotter
phase apt; kill $W
echo "##### left over"; pgrep -af 'postgres|redis-server|bwrap' || echo none
exit $rc
