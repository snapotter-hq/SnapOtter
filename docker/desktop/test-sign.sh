#!/bin/sh
# Signs a runtime with a throwaway key made here and deleted on exit, then
# verifies it. Only the public key survives, as <dir>/test-public-key.txt.
# Fleet tests and CI dry runs use this; release signing is the publish job's.
#   test-sign.sh <dir named after its runtime version>
set -eu
dir=$(cd "${1:?usage: test-sign.sh <dir>}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
keys=$(mktemp -d)
trap 'rm -rf "$keys"' EXIT
trap 'exit 1' INT TERM HUP
CI=true npx --yes @tauri-apps/cli@2.12.4 signer generate --ci --force --write-keys "$keys/test.key" > /dev/null
cp "$keys/test.key.pub" "$dir/test-public-key.txt"
TAURI_SIGNING_PRIVATE_KEY="$keys/test.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" sh "$here/sign-manifest.sh" "$dir"
node "$repo/scripts/desktop/verify-runtime.mjs" --base "$(dirname "$dir")" --runtime-version "$(basename "$dir")" --pubkey-file "$dir/test-public-key.txt"
