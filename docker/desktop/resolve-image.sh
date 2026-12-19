#!/usr/bin/env bash
# Prints the digests desktop-runtime.yml builds from, as GITHUB_OUTPUT lines.
# Reads the registry only; publishes nothing.
#   resolve-image.sh <image-version> <revision>
set -euo pipefail
version=${1:?image version}
revision=${2:?revision}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "image version must be MAJOR.MINOR.PATCH" >&2; exit 2; }
[[ $revision =~ ^[1-9][0-9]*$ ]] || { echo "revision must be a positive integer" >&2; exit 2; }
raw=$(mktemp)
trap 'rm -f "$raw"' EXIT
docker buildx imagetools inspect "docker.io/snapotter/snapotter:${version}" --raw > "$raw"
echo "runtime_version=${version}-r${revision}"
echo "index_digest=sha256:$(sha256sum "$raw" | cut -d ' ' -f 1)"
for arch in amd64 arm64; do
  digest=$(jq -r --arg a "$arch" \
    '[.manifests[] | select(.platform.os == "linux" and .platform.architecture == $a)]
     | if length == 1 then .[0].digest else error("expected one linux/\($a) manifest") end' "$raw")
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "bad $arch digest: $digest" >&2; exit 1; }
  echo "${arch}_digest=${digest}"
done
