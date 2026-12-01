#!/usr/bin/env bash
# Uploads a desktop release to the R2 bucket behind dl.snapotter.com through
# R2's S3 API. This is publishing (AGENTS.md): only desktop-release.yml's
# publish job runs it, after the owner's approval.
#   r2-publish.sh <dir> <version> <staging|production> <versions to keep>
# Order, so a reader never sees a link to a file that isn't there yet:
#   1. desktop/<ver>/...  every file, immutable (production refuses to replace a version)
#   2. latest/<alias>     copies of the installers
#   3. latest.json        last, with its signatures just before it
#   4. prune              all but the newest <keep> versions
# Staging writes the same tree under staging/.
# R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET come from
# the environment; the keys reach the aws CLI as AWS_* variables, never argv.
# AWS names the CLI to run (tests pass a stub).
set -euo pipefail
dir=${1:?usage: r2-publish.sh <dir> <version> <target> <keep>}
version=${2:?usage: r2-publish.sh <dir> <version> <target> <keep>}
target=${3:?usage: r2-publish.sh <dir> <version> <target> <keep>}
keep=${4:?usage: r2-publish.sh <dir> <version> <target> <keep>}
here=$(cd "$(dirname "$0")" && pwd)
AWS=${AWS:-aws}
for v in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  [ -n "${!v:-}" ] || { echo "r2-publish: $v is not set" >&2; exit 1; }
done
case $target in
  production) prefix="" ;;
  staging) prefix="staging/" ;;
  *) echo "r2-publish: target must be staging or production" >&2; exit 1 ;;
esac
export AWS_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY
export AWS_DEFAULT_REGION=auto
# R2 rejects the CRC checksums newer aws CLIs send by default.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
endpoint=(--endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com")
bucket=s3://$R2_BUCKET
vdir=${prefix}desktop/$version

files=()
while read -r file _; do files+=("$file"); done < <(node "$here/desktop-release.mjs" aliases --version "$version")
files+=("SnapOtter_${version}_aarch64.app.tar.gz" SHA256SUMS latest.json)
signed=()
for f in "${files[@]}"; do
  [ -f "$dir/$f" ] || { echo "r2-publish: $dir/$f is missing" >&2; exit 1; }
  for ext in sig minisig; do [ -f "$dir/$f.$ext" ] && signed+=("$f.$ext"); done
done
if [ "$target" = production ]; then
  for f in "${files[@]}"; do
    case $f in *.dmg) continue ;; esac
    [ -s "$dir/$f.sig" ] || { echo "r2-publish: production needs $f.sig (sign-release.sh)" >&2; exit 1; }
  done
fi

content_type() {
  case $1 in
    *.exe) echo application/vnd.microsoft.portable-executable ;;
    *.dmg) echo application/x-apple-diskimage ;;
    *.AppImage) echo application/vnd.appimage ;;
    *.deb) echo application/vnd.debian.binary-package ;;
    *.tar.gz) echo application/gzip ;;
    *.json) echo application/json ;;
    *) echo "text/plain; charset=utf-8" ;;
  esac
}
put() {
  "$AWS" s3 cp "${endpoint[@]}" --only-show-errors --content-type "$(content_type "$1")" \
    --cache-control "$3" "$dir/$1" "$bucket/$2"
}

existing=$("$AWS" s3api list-objects-v2 "${endpoint[@]}" --bucket "$R2_BUCKET" --prefix "$vdir/" \
  --max-keys 1 --query KeyCount --output text)
if [ "$existing" != 0 ] && [ "$existing" != None ]; then
  if [ "$target" = production ]; then
    echo "r2-publish: $vdir is already published; release a new version instead of replacing it" >&2
    exit 1
  fi
  echo "r2-publish: replacing staging $vdir"
fi

echo "== $vdir"
immutable="public, max-age=31536000, immutable"
for f in "${files[@]}" ${signed[@]+"${signed[@]}"}; do
  put "$f" "$vdir/$f" "$immutable"
  echo "uploaded $vdir/$f"
done

echo "== ${prefix}latest/"
while read -r file alias; do
  "$AWS" s3 cp "${endpoint[@]}" --only-show-errors --metadata-directive REPLACE \
    --content-type "$(content_type "$file")" --cache-control "public, max-age=300" \
    "$bucket/$vdir/$file" "$bucket/${prefix}$alias"
  echo "copied ${prefix}$alias"
done < <(node "$here/desktop-release.mjs" aliases --version "$version")

echo "== ${prefix}latest.json"
for ext in sig minisig; do
  [ -f "$dir/latest.json.$ext" ] && put "latest.json.$ext" "${prefix}latest.json.$ext" "public, max-age=60"
done
put latest.json "${prefix}latest.json" "public, max-age=60"
echo "uploaded ${prefix}latest.json"

echo "== prune (keep $keep)"
stored=$("$AWS" s3api list-objects-v2 "${endpoint[@]}" --bucket "$R2_BUCKET" --prefix "${prefix}desktop/" \
  --delimiter / --query 'CommonPrefixes[].Prefix' --output text | tr '\t' '\n' | sed -n "s|^${prefix}desktop/\([^/]*\)/$|\1|p")
for old in $(printf '%s\n' "$stored" | node "$here/desktop-release.mjs" prune --version "$version" --keep "$keep"); do
  "$AWS" s3 rm "${endpoint[@]}" --only-show-errors --recursive "$bucket/${prefix}desktop/$old/"
  echo "pruned ${prefix}desktop/$old"
done
echo "published $version to ${target} (https://dl.snapotter.com/${prefix}latest.json)"
