#!/usr/bin/env bash
# The fleet test build on ubuntu_gpu: test images from this tree, both runtime
# platforms with their checks, a repeat export of the amd64 tar, the read-only
# import boot, a manifest, and a throwaway-key signature. Uploads nothing.
# SNAPOTTER_TEST_ANALYTICS_KEY and SNAPOTTER_TEST_ANALYTICS_HOST pass through
# to build-test-image.sh when set; leave both unset for baked-off analytics.
#   fleet-build.sh <absolute out-root> <revision> <source git sha>
# Runs from a git checkout at <source git sha> with nothing changed:
# build-runtime.sh asks git whether the overlay is clean, and the manifest
# names the commit. fleet-build-remote.sh sets that checkout up from this Mac.
# Needs <out-root>/0.0.0-r<revision>/kernel/{Image,initrd.img} from
# build-kernel.sh on an arm64 Docker host. SKIP_REPEAT_EXPORT=1 skips the
# repeat export (about ten more minutes and 20 GB of scratch).
set -euo pipefail
root=${1:?out root}
revision=${2:?revision}
source_sha=${3:?source sha}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
rv=0.0.0-r$revision
case $root in
  /*) ;;
  *) echo "out root must be an absolute path" >&2; exit 2 ;;
esac
head=$(git -C "$repo" rev-parse HEAD)
[ "$head" = "$source_sha" ] || { echo "$repo is at $head, not $source_sha" >&2; exit 1; }
# Untracked files count too: they would land in the test images' build context.
dirty=$(git -C "$repo" status --porcelain)
[ -z "$dirty" ] || { printf '%s has changes the commit does not:\n%s\n' "$repo" "$dirty" >&2; exit 1; }
# Fail now rather than after the test images and the amd64 export.
for f in Image initrd.img; do
  [ -f "$root/$rv/kernel/$f" ] || { echo "missing $root/$rv/kernel/$f: copy build-kernel.sh's output there first" >&2; exit 1; }
done
cd "$repo"
bash docker/desktop/build-test-image.sh amd64 snapotter-desktop-test:amd64
bash docker/desktop/build-test-image.sh arm64 snapotter-desktop-test:arm64
for platform in linux-amd64 macos-arm64; do
  SNAPOTTER_NO_PULL=1 bash docker/desktop/build-runtime.sh "$platform" "snapotter-desktop-test:${platform#*-}" "$rv" "$root"
  bash docker/desktop/check-runtime.sh "$platform" "$root/$rv"
done
tar_file=$(node scripts/desktop/runtime-manifest.mjs name --runtime-version "$rv" --platform linux-amd64 --role rootfs-tar)
if [ "${SKIP_REPEAT_EXPORT:-}" != 1 ]; then
  # A second export of the same image must give the same bytes, or the
  # release workflow could never rebuild what it signed.
  # Per sha, so two builds at once never share or delete each other's copy.
  again=$(dirname "$root")/repeat-export-$source_sha
  rm -rf "$again"
  trap 'rm -rf "$again"' EXIT
  SNAPOTTER_NO_PULL=1 bash docker/desktop/build-runtime.sh linux-amd64 snapotter-desktop-test:amd64 "$rv" "$again"
  first=$(sha256sum "$root/$rv/$tar_file" | cut -d ' ' -f 1)
  second=$(sha256sum "$again/$rv/$tar_file" | cut -d ' ' -f 1)
  rm -rf "$again"
  trap - EXIT
  if [ "$first" != "$second" ]; then
    echo "FAIL two exports of one image differ: $first and $second" >&2
    exit 1
  fi
  echo "PASS two exports of one image give the same tar (sha256 $first)"
fi
bash docker/desktop/smoke-import-boot.sh "$root/$rv" "$repo"
node scripts/desktop/runtime-manifest.mjs build --dir "$root/$rv" --image-version 0.0.0 \
  --revision "$revision" --image local/snapotter-desktop-test \
  --index-digest "$(docker image inspect -f '{{.Id}}' snapotter-desktop-test:amd64)" \
  --min-shell-version 0.0.0 --source-revision "$source_sha"
node scripts/desktop/runtime-manifest.mjs check --dir "$root/$rv" --require-all-platforms
sh docker/desktop/test-sign.sh "$root/$rv"
ls -l "$root/$rv"
echo "fleet build done: $root/$rv"
