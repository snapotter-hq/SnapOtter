#!/usr/bin/env bash
# Boots the linux-amd64 artifact as the Windows and Linux backends see it: no
# image metadata (docker import keeps none), a read-only root, fresh tmpfs on
# /run and /tmp, and image-env sourced before entrypoint.sh. Docker stands in
# for WSL and bwrap here; Plans 3 and 5 boot it under the real backends.
#   smoke-import-boot.sh <dir named after its runtime version> <repo-root>
set -uo pipefail
dir=$(cd "${1:?dir}" && pwd)
repo=${2:?repo root}
rv=$(basename "$dir")
file=$dir/snapotter-runtime-$rv-linux-amd64.tar.zst
IMG=snapotter-desktop-import:$rv
NAME=so-desktop-import
VOL=so-desktop-import-data
PORT=18352
FAILED=0
check() {
  if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; FAILED=1; fi
}
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@"; }
cleanup() {
  docker rm -f "$NAME" > /dev/null 2>&1
  docker volume rm "$VOL" > /dev/null 2>&1
  docker image rm "$IMG" > /dev/null 2>&1
}
wait_ready() {
  for _ in $(seq 1 150); do
    [ "$(code "http://127.0.0.1:$PORT/api/v1/readyz")" = 200 ] && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2> /dev/null)" = true ] || return 1
    sleep 2
  done
  return 1
}
cleanup
trap cleanup EXIT
zstd -dc --long=27 "$file" | docker import - "$IMG" > /dev/null || exit 1
check "the import carries no image env" "$(docker image inspect "$IMG" --format '{{json .Config.Env}}' | sed 's/^\[\]$/null/')" null
docker run -d --name "$NAME" -p "127.0.0.1:$PORT:1349" -v "$VOL:/data" \
  --read-only --tmpfs /run:rw,exec,size=64m --tmpfs /tmp:rw,exec,size=2g \
  -e AUTH_ENABLED=false -e SNAPOTTER_TELEMETRY=0 -e EMBEDDED_POSTGRES_TIMEOUT_S=120 \
  "$IMG" /bin/sh -c '. /etc/snapotter/image-env && exec entrypoint.sh' > /dev/null || exit 1
wait_ready
check "the first boot reaches readyz" "$(code "http://127.0.0.1:$PORT/api/v1/readyz")" 200
check "the runtime knows its version" "$(docker exec "$NAME" cat /etc/snapotter/runtime-version)" "$rv"
bash "$repo/docker/desktop/runtime-tool-smoke.sh" "http://127.0.0.1:$PORT" "$repo" || FAILED=1
diff_out=$(docker diff "$NAME")
check "nothing was written to the read-only root" "$(printf '%s' "$diff_out" | grep -c .)" 0
[ -z "$diff_out" ] || printf '%s\n' "$diff_out" | head -n 40
docker restart "$NAME" > /dev/null
wait_ready
check "the second boot reaches readyz" "$(code "http://127.0.0.1:$PORT/api/v1/readyz")" 200
check "the second boot reused the database" "$(docker logs "$NAME" 2>&1 | grep -c 'existing data dir OK')" 1
[ "$FAILED" = 0 ] || docker logs "$NAME" 2>&1 | tail -n 60
exit "$FAILED"
