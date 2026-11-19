#!/bin/sh
# Signs <dir>/runtime-manifest.json with Tauri's signer, writing
# runtime-manifest.json.sig in the updater's format. The key comes from
# TAURI_SIGNING_PRIVATE_KEY (a path or the key file's content) and its
# password from TAURI_SIGNING_PRIVATE_KEY_PASSWORD, which may be empty for a
# throwaway test key, and TAURI_CLI optionally names the signer to run.
# Nothing the signer prints is kept.
#   sign-manifest.sh <dir>
set -eu
dir=${1:?usage: sign-manifest.sh <dir>}
: "${TAURI_SIGNING_PRIVATE_KEY:?set TAURI_SIGNING_PRIVATE_KEY}"
: "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD?set TAURI_SIGNING_PRIVATE_KEY_PASSWORD (empty is fine)}"
[ -f "$dir/runtime-manifest.json" ] || { echo "no runtime-manifest.json in $dir" >&2; exit 1; }
# The signer reads TAURI_SIGNING_PRIVATE_KEY as key content only; a path has
# to go through TAURI_SIGNING_PRIVATE_KEY_PATH.
if [ -f "$TAURI_SIGNING_PRIVATE_KEY" ]; then
  TAURI_SIGNING_PRIVATE_KEY_PATH=$TAURI_SIGNING_PRIVATE_KEY
  export TAURI_SIGNING_PRIVATE_KEY_PATH
  unset TAURI_SIGNING_PRIVATE_KEY
else
  unset TAURI_SIGNING_PRIVATE_KEY_PATH
fi
rm -f "$dir/runtime-manifest.json.sig"
# TAURI_CLI is the signer the release job installed from
# docker/desktop/signer's lockfile, integrity-checked, because it handles the
# release key. Throwaway test keys can take npx's unchecked fetch.
if [ -n "${TAURI_CLI:-}" ]; then
  CI=true "$TAURI_CLI" signer sign "$dir/runtime-manifest.json" > /dev/null
else
  CI=true npx --yes @tauri-apps/cli@2.12.4 signer sign "$dir/runtime-manifest.json" > /dev/null
fi
[ -s "$dir/runtime-manifest.json.sig" ] || { echo "the signer wrote no signature" >&2; exit 1; }
echo "signed $dir/runtime-manifest.json"
