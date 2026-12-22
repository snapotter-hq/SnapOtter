#!/bin/sh
# Signs a desktop release in <dir> with the minisign key the shells and the
# runtime manifest trust (Tauri's signer, its .sig format):
#   1. the updater bundles (installer .exe, .AppImage, .deb, .app.tar.gz),
#      bound to <version> (--app-version), since the shells' updater runs
#      with requireSignedVersion,
#   2. staging/latest.json and production/latest.json, with the updater's
#      platforms and signatures. They differ only in their URLs, and signing
#      both here means production needs no second signing and ships the bytes
#      and signatures staging tested,
#   3. SHA256SUMS and both latest.json files.
# Each <file>.sig is base64 of a minisign signature; <file>.minisig is the
# decoded copy for `minisign -Vm <file> -P <key>`. Then every signature is
# checked against docker/desktop/release-keys.json, the keys the shells embed.
#   sign-release.sh <dir> <version> [<commit the build came from>]
# TAURI_SIGNING_PRIVATE_KEY (content or path) and
# TAURI_SIGNING_PRIVATE_KEY_PASSWORD come from the environment, TAURI_CLI
# names the lockfile's signer, and RELEASE_KEYS overrides the trusted keys
# file (tests use a throwaway pair).
set -eu
dir=${1:?usage: sign-release.sh <dir> <version> [<commit>]}
version=${2:?usage: sign-release.sh <dir> <version> [<commit>]}
commit=${3:-}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
keys=${RELEASE_KEYS:-$repo/docker/desktop/release-keys.json}
: "${TAURI_SIGNING_PRIVATE_KEY:?set TAURI_SIGNING_PRIVATE_KEY}"
: "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD?set TAURI_SIGNING_PRIVATE_KEY_PASSWORD (empty is fine)}"
[ -f "$keys" ] || { echo "no trusted keys at $keys" >&2; exit 1; }
if [ -f "$TAURI_SIGNING_PRIVATE_KEY" ]; then
  TAURI_SIGNING_PRIVATE_KEY_PATH=$TAURI_SIGNING_PRIVATE_KEY
  export TAURI_SIGNING_PRIVATE_KEY_PATH
  unset TAURI_SIGNING_PRIVATE_KEY
fi

# sign <file> [<app version to bind the signature to>]
sign() {
  rm -f "$1.sig" "$1.minisig"
  set -- "$1" ${2:+--app-version "$2"}
  if [ -n "${TAURI_CLI:-}" ]; then
    CI=true "$TAURI_CLI" signer sign "$@" > /dev/null
  else
    CI=true npx --yes @tauri-apps/cli@2.12.4 signer sign "$@" > /dev/null
  fi
  [ -s "$1.sig" ] || { echo "the signer wrote no signature for $1" >&2; exit 1; }
  base64 -d < "$1.sig" > "$1.minisig" 2> /dev/null || base64 -D < "$1.sig" > "$1.minisig"
}

files=$(node "$here/desktop-release.mjs" aliases --version "$version" | cut -d' ' -f1 | grep -v '\.dmg$')
for f in $files "SnapOtter_${version}_aarch64.app.tar.gz"; do
  sign "$dir/$f" "$version"
done
# One date for both, so they really differ only in their URLs.
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
for target in staging production; do
  node "$here/desktop-release.mjs" assemble --dir "$dir" --version "$version" --target "$target" \
    --pub-date "$now" ${commit:+--commit "$commit"} --latest "$dir/$target/latest.json" > /dev/null
  sign "$dir/$target/latest.json"
done
# The unsigned one the build assembled names no updater entries.
rm -f "$dir/latest.json"
sign "$dir/SHA256SUMS"

current=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).current)' "$keys")
next=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).next)' "$keys")
set --
for f in $files "SnapOtter_${version}_aarch64.app.tar.gz"; do
  set -- "$@" "$dir/$f"
done
node "$here/desktop-release.mjs" verify --pubkey "$current" --pubkey "$next" --app-version "$version" "$@"
node "$here/desktop-release.mjs" verify --pubkey "$current" --pubkey "$next" \
  "$dir/SHA256SUMS" "$dir/staging/latest.json" "$dir/production/latest.json"
echo "signed and verified the release in $dir"
