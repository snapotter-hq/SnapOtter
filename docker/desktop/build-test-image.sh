#!/usr/bin/env bash
# Builds a desktop test image: the published 2.3.0 image with this tree's boot
# scripts and server sources copied over it (Plan 1's B10 recipe). COPY only,
# so the arm64 image builds on an amd64 host without emulation. The boot
# scripts get 0755 explicitly, because a checkout under umask 002 makes them
# group-writable and COPY keeps that. Fleet tests only: a release
# runtime always exports a published image by digest. Valid while the tree
# adds no runtime dependency since 2.3.0 (Task L8 checks before running it).
#   build-test-image.sh <amd64|arm64> <tag>   (run from the tree root)
set -euo pipefail
arch=${1:?arch}
tag=${2:?tag}
case $arch in
  amd64) base=docker.io/snapotter/snapotter@sha256:9f1d1d582d115d3e9c0cd81039367e0b3c9aa1f22a85238a48a61c06ebc6f25c ;;
  arm64) base=docker.io/snapotter/snapotter@sha256:67806e61a78818504bcce08971a8788ec2910d1f583feb798c5ad9172ff3d830 ;;
  *) echo "arch must be amd64 or arm64" >&2; exit 2 ;;
esac
# COPY --chmod needs BuildKit.
export DOCKER_BUILDKIT=1
docker build -q --platform "linux/$arch" -t "$tag" -f - . > /dev/null << EOF
FROM $base
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chmod=0755 docker/entrypoint-lib.sh /usr/local/bin/entrypoint-lib.sh
COPY --chmod=0755 docker/embedded-lib.sh /usr/local/bin/embedded-lib.sh
COPY --chmod=0755 docker/embedded/postgres-bootstrap.sh /usr/local/bin/embedded-postgres-bootstrap.sh
COPY --chmod=0755 docker/snapotter-admin /usr/local/bin/snapotter-admin
COPY docker/s6/s6-rc.d /etc/s6-overlay/s6-rc.d
COPY apps/api/src /app/apps/api/src
COPY apps/api/drizzle /app/apps/api/drizzle
COPY packages/shared/src /app/packages/shared/src
COPY packages/ai/src /app/packages/ai/src
COPY packages/enterprise/src /app/packages/enterprise/src
COPY packages/image-engine/src /app/packages/image-engine/src
COPY packages/media-engine/src /app/packages/media-engine/src
COPY packages/doc-engine/src /app/packages/doc-engine/src
EOF
[ "$(docker image inspect "$tag" --format '{{.Architecture}}')" = "$arch" ]
echo "built $tag ($arch) from $base"
