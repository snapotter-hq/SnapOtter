#!/usr/bin/env bash
# Publishes a signed desktop release to the R2 bucket behind dl.snapotter.com.
# This is publishing (AGENTS.md): only desktop-release.yml's publish jobs run
# it, after the owner's approval, in two steps with apt-repo.sh between them.
#
#   r2-publish.sh files <dir> <version> <staging|production>
#       desktop/<ver>/...  SHA256SUMS first, which claims the version, then
#       every file, then all of them downloaded back from the public URL and
#       checked. Nothing links to them yet.
#   r2-publish.sh live <dir> <version> <staging|production>
#       latest/<alias>, then latest.json last, both checked from the public
#       URL, then all but the newest versions are deleted.
#
# Every step can be run again with the same files, so a run that stopped
# halfway is finished by re-running its failed jobs. Production never replaces
# a version with other bytes, never goes back to a lower one or a pulled one,
# and takes only the files staging serves. Staging writes the same tree under
# staging/ and may replace a version.
# <dir> is what sign-release.sh leaves. Environment: see r2-lib.sh.
set -euo pipefail
usage="usage: r2-publish.sh files|live <dir> <version> <staging|production>"
stage=${1:?$usage}
dir=${2:?$usage}
version=${3:?$usage}
target=${4:?$usage}
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=scripts/desktop/r2-lib.sh
. "$here/r2-lib.sh"
r2_init r2-publish "$target"
vdir=${prefix}desktop/$version
latest=$dir/$target/latest.json
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

updater="SnapOtter_${version}_aarch64.app.tar.gz"
aliases=$(node "$here/desktop-release.mjs" aliases --version "$version")
files=()
while read -r file _; do files+=("$file"); done <<< "$aliases"
files+=("$updater")
for f in "${files[@]/#/$dir/}" "$dir/SHA256SUMS" "$latest"; do
  [ -f "$f" ] || { echo "r2-publish: $f is missing" >&2; exit 1; }
  case $f in *.dmg) continue ;; esac
  for ext in sig minisig; do
    [ -s "$f.$ext" ] || { echo "r2-publish: $f.$ext is missing (sign-release.sh)" >&2; exit 1; }
  done
done

# Staging is where a version is tried out, so only production has a history to
# protect.
may_publish() {
  local keys live
  [ "$target" = production ] || return 0
  keys=$(list_keys "${prefix}desktop/")
  live=$(live_version "$work/live.json")
  node "$here/desktop-release.mjs" can-publish --version "$version" --live "$live" <<< "$keys"
}

publish_files() {
  local keys f ext
  may_publish
  keys=$(list_keys "$vdir/")
  if [ "$target" = production ]; then
    if [ -n "$keys" ]; then
      grep -qxF "$vdir/SHA256SUMS" <<< "$keys" && get "$vdir/SHA256SUMS" "$work/claimed"
      if ! cmp -s "$work/claimed" "$dir/SHA256SUMS"; then
        echo "r2-publish: $version is already used for other files; release a new version instead of replacing it" >&2
        exit 1
      fi
      echo "r2-publish: finishing $vdir, which a previous run started with these same files"
    fi
    echo "== staging serves these files"
    node "$here/live-check.mjs" files --dir "$dir" --version "$version" --target staging
  elif grep -qxF "$vdir/PULLED" <<< "$keys"; then
    remove "$vdir/PULLED"
  fi

  echo "== $vdir"
  put "$dir/SHA256SUMS" "$vdir/SHA256SUMS" "$(content_type SHA256SUMS)" "$R2_IMMUTABLE"
  for f in "${files[@]}" SHA256SUMS; do
    [ "$f" = SHA256SUMS ] || put "$dir/$f" "$vdir/$f" "$(content_type "$f")" "$R2_IMMUTABLE"
    case $f in *.dmg) continue ;; esac
    for ext in sig minisig; do
      put "$dir/$f.$ext" "$vdir/$f.$ext" "$(content_type "$ext")" "$R2_IMMUTABLE"
    done
  done
  echo "== the public URLs serve these files"
  node "$here/live-check.mjs" files --dir "$dir" --version "$version" --target "$target"
}

put_latest() { # key prefix, cache-control; the signatures go first
  local ext
  for ext in sig minisig; do put "$latest.$ext" "$1latest.json.$ext" "$(content_type "$ext")" "$2"; done
  put "$latest" "$1latest.json" application/json "$2"
}

go_live() {
  local file alias old keys
  may_publish
  echo "== ${prefix}latest/"
  # From the local files: a bucket-to-bucket copy of a large object is a
  # multipart copy, which drops the content type and the cache header.
  while read -r file alias; do
    put "$dir/$file" "${prefix}$alias" "$(content_type "$file")" "public, max-age=300"
  done <<< "$aliases"
  node "$here/live-check.mjs" aliases --dir "$dir" --version "$version" --target "$target"

  echo "== ${prefix}latest.json"
  # Again right before the switch: the uploads took a while and the version
  # may have been pulled meanwhile.
  may_publish
  # The archived copy is what pull-release.sh goes back to.
  put_latest "$vdir/" "public, max-age=60"
  put_latest "$prefix" "public, max-age=60"
  node "$here/live-check.mjs" latest --dir "$dir" --version "$version" --target "$target"

  echo "== prune (keep $KEEP)"
  keys=$(list_keys "${prefix}desktop/")
  for old in $(node "$here/desktop-release.mjs" prune --version "$version" --keep "$KEEP" <<< "$keys"); do
    "$AWS" s3 rm "${endpoint[@]}" --only-show-errors --recursive "$bucket/${prefix}desktop/$old/"
    echo "pruned ${prefix}desktop/$old"
  done
  echo "published $version to $target"
}

case $stage in
  files) publish_files ;;
  live) go_live ;;
  *) echo "$usage" >&2; exit 1 ;;
esac
