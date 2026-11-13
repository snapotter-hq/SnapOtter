#!/usr/bin/env bash
# Builds a desktop test image: the published 2.3.0 image with this tree's boot
# scripts and server sources copied over it (Plan 1's B10 recipe), plus a web
# build of this tree. The API runs its TypeScript through tsx, so copied
# sources are enough there, but the SPA is a Vite build: without a rebuild the
# image would keep serving 2.3.0's apps/web/dist. The web stage mirrors
# docker/Dockerfile's builder (same node digest and pnpm) on the build
# platform, and leaves analytics as the tree's committed baked.ts has it, which
# matches the API side. The final stage is COPY only, so the arm64 image
# builds on an amd64 host without emulation. The boot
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
dockerfile=$(cat << EOF
FROM --platform=\$BUILDPLATFORM node:22.23.4-bookworm@sha256:18a6d90fd60542269850c80ca03b29b1d9b14d6b221ac7ee8e35b0d33ef904bd AS web
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/tsconfig.json apps/web/vite.*.ts apps/web/index.html apps/web/postcss.config.js ./apps/web/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/image-engine/package.json packages/image-engine/tsconfig.json ./packages/image-engine/
COPY packages/media-engine/package.json packages/media-engine/tsconfig.json ./packages/media-engine/
COPY packages/doc-engine/package.json packages/doc-engine/tsconfig.json ./packages/doc-engine/
COPY packages/ai/package.json packages/ai/tsconfig.json ./packages/ai/
COPY patches/ ./patches/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store/v3 pnpm install --frozen-lockfile
COPY packages/shared/src ./packages/shared/src
COPY apps/web/src ./apps/web/src
COPY apps/web/public ./apps/web/public
RUN pnpm --filter @snapotter/web build

FROM scratch AS web-dist
COPY --from=web /app/apps/web/dist /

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
COPY --from=web-dist / /app/apps/web/dist
EOF
)
docker build -q --platform "linux/$arch" -t "$tag" -f - . > /dev/null <<< "$dockerfile"
[ "$(docker image inspect "$tag" --format '{{.Architecture}}')" = "$arch" ]
# The served SPA must be this build, file for file. COPY can't delete, so
# 2.3.0's old hashed chunks stay behind, but index.html no longer names them.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"; [ -z "${cid:-}" ] || docker rm "$cid" > /dev/null' EXIT
docker build -q --target web-dist --output "type=local,dest=$tmp/built" -f - . > /dev/null <<< "$dockerfile"
cid=$(docker create --platform "linux/$arch" "$tag")
docker cp "$cid:/app/apps/web/dist" "$tmp/served" > /dev/null
(cd "$tmp/built" && find . -type f) > "$tmp/files"
[ -s "$tmp/files" ] || { echo "the web build produced no files" >&2; exit 1; }
while IFS= read -r f; do
  cmp -s "$tmp/built/$f" "$tmp/served/$f" || { echo "FAIL $tag serves a different apps/web/dist/$f than this tree builds" >&2; exit 1; }
done < "$tmp/files"
echo "web dist ok: $(wc -l < "$tmp/files" | tr -d ' ') files match this tree's build"
echo "built $tag ($arch) from $base"
