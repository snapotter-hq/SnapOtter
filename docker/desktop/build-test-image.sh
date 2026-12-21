#!/usr/bin/env bash
# Builds a desktop test image for this tree: the published SnapOtter image
# pinned below, with this tree's compiled API and workspace packages, web
# build, runtime assets, helper scripts, boot scripts and sources layered
# over it (Plan 1's B10 recipe). The s6 run script starts node against
# dist/tracing.js, dist/instrument.js and dist/index.js, so the recipe builds
# those with the same builder as docker/Dockerfile instead of relying on the
# published image's old dist. The served SPA must also be this tree's Vite
# build, and the API resolves @snapotter/* through the production export
# condition, so the workspace manifests and production node_modules come from
# this tree's lockfile too. The builder stages run on the build platform and
# the final stage is COPY only, so the arm64 image builds on an amd64 host
# without emulation. The boot scripts get 0755 explicitly, because a checkout
# under umask 002 makes them group-writable and COPY keeps that. Fleet tests
# only: a release runtime always exports a published image by digest. The
# base pin must not be older than package.json's version, and the tree must
# not add a runtime dependency the published base lacks install metadata for.
# Analytics stays at the committed baked.ts from HEAD (off) unless the builder
# sets both SNAPOTTER_TEST_ANALYTICS_KEY and SNAPOTTER_TEST_ANALYTICS_HOST:
# then scripts/desktop/fleet-test-analytics.mjs generates a baked-on config for
# a test sink (usually a local HTTP PostHog stub) into a temp build context, and
# the web build, API dist and runtime source all take it from there. Release
# images and the desktop shell never read these variables.
#   build-test-image.sh <amd64|arm64> <tag>   (run from the tree root)
set -euo pipefail
arch=${1:?arch}
tag=${2:?tag}
# docker.io/snapotter/snapotter:2.4.0, linux/amd64 and linux/arm64 manifests.
case $arch in
  amd64) base_version=2.4.0; base=docker.io/snapotter/snapotter@sha256:d3666b8f8d4fca4e9b0cfd945ea361772f1fbee11d5d9dcc64b4f8891ce33585 ;;
  arm64) base_version=2.4.0; base=docker.io/snapotter/snapotter@sha256:16e1e9240c182830d6d4104dad31e52d025be5f7e52e07aa0a7cbdece69cf050 ;;
  *) echo "arch must be amd64 or arm64" >&2; exit 2 ;;
esac
if [ "${SNAPOTTER_RELEASE_BUILD:-}" = 1 ]; then
  echo "build-test-image.sh is for fleet tests only; release runtimes export a published image by digest" >&2
  exit 2
fi
tree_version=$(node -p 'require("./package.json").version')
set +e
node -e '
  const parse = (v) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(v);
    return match ? match.slice(1, 4).map(Number) : null;
  };
  const [base, tree] = process.argv.slice(1).map(parse);
  if (!base || !tree) process.exit(2);
  for (let i = 0; i < 3; i++) {
    if (base[i] !== tree[i]) process.exit(base[i] > tree[i] ? 0 : 1);
  }
  process.exit(0);
' "$base_version" "$tree_version"
version_rc=$?
set -e
case $version_rc in
  0) ;;
  1)
    echo "base image is $base_version, older than this tree's package.json version $tree_version; update the base pin" >&2
    exit 1
    ;;
  *)
    echo "cannot compare base image version '$base_version' with this tree's package.json version '$tree_version'" >&2
    exit 2
    ;;
esac
# The final stage's better-sqlite3 binary comes from the base image path for
# this lockfile version, so look it up before building.
sqlite_version=$(sed -n 's/^  better-sqlite3@\([^:]*\):$/\1/p' pnpm-lock.yaml | head -n 1)
[ -n "$sqlite_version" ] || { echo "cannot find better-sqlite3 in pnpm-lock.yaml" >&2; exit 1; }
tmp=$(mktemp -d)
cid=
trap 'rm -rf "$tmp"; [ -z "${cid:-}" ] || docker rm "$cid" > /dev/null' EXIT
analytics_dir="$tmp/test-analytics"
node scripts/desktop/fleet-test-analytics.mjs "$analytics_dir/baked.ts"
# COPY --chmod needs BuildKit.
export DOCKER_BUILDKIT=1
dockerfile=$(cat << EOF
FROM --platform=\$BUILDPLATFORM node:22.23.4-bookworm@sha256:18a6d90fd60542269850c80ca03b29b1d9b14d6b221ac7ee8e35b0d33ef904bd AS builder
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
COPY packages/cli/package.json packages/cli/tsconfig.json ./packages/cli/
COPY packages/enterprise/package.json packages/enterprise/tsconfig.json ./packages/enterprise/
COPY patches/ ./patches/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store/v3 pnpm install --frozen-lockfile
COPY packages/shared/src ./packages/shared/src
COPY --from=test-analytics baked.ts ./packages/shared/src/analytics/baked.ts
COPY apps/web/src ./apps/web/src
COPY apps/web/public ./apps/web/public
RUN pnpm --filter @snapotter/web build
COPY scripts/bundle-api.mjs ./scripts/
COPY packages/image-engine/src ./packages/image-engine/src
COPY packages/media-engine/src ./packages/media-engine/src
COPY packages/doc-engine/src ./packages/doc-engine/src
COPY packages/ai/src ./packages/ai/src
COPY packages/enterprise/src ./packages/enterprise/src
COPY apps/api/src ./apps/api/src
RUN pnpm --filter @snapotter/api... build

FROM scratch AS web-dist
COPY --from=builder /app/apps/web/dist /

FROM --platform=\$BUILDPLATFORM node:22.23.4-bookworm@sha256:18a6d90fd60542269850c80ca03b29b1d9b14d6b221ac7ee8e35b0d33ef904bd AS runtime-deps
ARG TARGETARCH
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/image-engine/package.json packages/image-engine/tsconfig.json ./packages/image-engine/
COPY packages/media-engine/package.json packages/media-engine/tsconfig.json ./packages/media-engine/
COPY packages/doc-engine/package.json packages/doc-engine/tsconfig.json ./packages/doc-engine/
COPY packages/ai/package.json packages/ai/tsconfig.json ./packages/ai/
COPY packages/cli/package.json packages/cli/tsconfig.json ./packages/cli/
COPY packages/enterprise/package.json packages/enterprise/tsconfig.json ./packages/enterprise/
COPY patches/ ./patches/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store/v3 \\
    case "\$TARGETARCH" in amd64) pnpm_cpu=x64 ;; arm64) pnpm_cpu=arm64 ;; *) echo "unsupported TARGETARCH=\$TARGETARCH" >&2; exit 1 ;; esac; \\
    npm pkg delete scripts.prepare && \\
    node -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync("package.json","utf8")); p.pnpm={...p.pnpm,supportedArchitectures:{os:["linux"],cpu:[process.argv[1]],libc:["glibc"]}}; fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\\n");' "\$pnpm_cpu" && \\
    pnpm install --frozen-lockfile --prod --ignore-scripts
RUN case "\$TARGETARCH" in amd64) native_cpu=x64 ;; arm64) native_cpu=arm64 ;; *) echo "unsupported TARGETARCH=\$TARGETARCH" >&2; exit 1 ;; esac; \\
    for pkg in "@img+sharp-linux-\$native_cpu" "@img+sharp-libvips-linux-\$native_cpu" "@neplex+vectorizer-linux-\$native_cpu-gnu"; do \\
      dir=\$(ls -d "node_modules/.pnpm/\$pkg"@*/ 2>/dev/null | head -n 1 || true); \\
      [ -n "\$dir" ] || { echo "missing target-arch native package \$pkg for \$TARGETARCH" >&2; exit 1; }; \\
      find "\$dir" -type f | grep -qE '\\.(node|so(\\.|\$))' || { echo "missing native binding in \$pkg for \$TARGETARCH" >&2; exit 1; }; \\
    done

FROM $base
# Merge this tree's production node_modules. The base keeps the target-arch
# better-sqlite3 build that COPY does not overwrite (runtime-deps skips
# install scripts); every other target-arch native package is checked in
# runtime-deps, and the final stage verifies the better-sqlite3 ELF machine.
COPY --from=runtime-deps /app /app
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chmod=0755 docker/entrypoint-lib.sh /usr/local/bin/entrypoint-lib.sh
COPY --chmod=0755 docker/embedded-lib.sh /usr/local/bin/embedded-lib.sh
COPY --chmod=0755 docker/embedded/postgres-bootstrap.sh /usr/local/bin/embedded-postgres-bootstrap.sh
COPY --chmod=0755 docker/reseed-ai-venv.sh /usr/local/bin/reseed-ai-venv.sh
COPY --chmod=0755 docker/snapotter-admin /usr/local/bin/snapotter-admin
COPY --chmod=0755 docker/snapotter-features /usr/local/bin/snapotter-features
COPY docker/feature-manifest.json /app/docker/feature-manifest.json
COPY docker/wait-for-postgres.mjs /app/docker/wait-for-postgres.mjs
COPY LICENSE /app/LICENSE
COPY docker/fontconfig/35-snapotter-aptos.conf /etc/fonts/conf.d/
COPY docker/s6/s6-rc.d /etc/s6-overlay/s6-rc.d
COPY --from=builder /app/apps/api/dist /app/apps/api/dist
COPY --from=builder /app/packages/shared/dist /app/packages/shared/dist
COPY --from=builder /app/packages/image-engine/dist /app/packages/image-engine/dist
COPY --from=builder /app/packages/media-engine/dist /app/packages/media-engine/dist
COPY --from=builder /app/packages/doc-engine/dist /app/packages/doc-engine/dist
COPY --from=builder /app/packages/ai/dist /app/packages/ai/dist
COPY --from=builder /app/packages/enterprise/dist /app/packages/enterprise/dist
COPY apps/api/src /app/apps/api/src
COPY apps/api/drizzle /app/apps/api/drizzle
COPY apps/api/static /app/apps/api/static
COPY packages/shared/src /app/packages/shared/src
COPY --from=test-analytics baked.ts /app/packages/shared/src/analytics/baked.ts
COPY packages/ai/src /app/packages/ai/src
COPY packages/ai/python /app/packages/ai/python
COPY packages/enterprise/src /app/packages/enterprise/src
COPY packages/image-engine/src /app/packages/image-engine/src
COPY packages/media-engine/src /app/packages/media-engine/src
COPY packages/doc-engine/src /app/packages/doc-engine/src
COPY --from=web-dist / /app/apps/web/dist
EOF
)
docker build -q --platform "linux/$arch" --build-context "test-analytics=$analytics_dir" -t "$tag" -f - . > /dev/null <<< "$dockerfile"
[ "$(docker image inspect "$tag" --format '{{.Architecture}}')" = "$arch" ]
# The served SPA must be this build, file for file. COPY can't delete, so the
# base's old hashed chunks stay behind, but index.html no longer names them.
docker build -q --platform "linux/$arch" --build-context "test-analytics=$analytics_dir" --target web-dist --output "type=local,dest=$tmp/built" -f - . > /dev/null <<< "$dockerfile"
cid=$(docker create --platform "linux/$arch" "$tag")
docker cp "$cid:/app/apps/web/dist" "$tmp/served" > /dev/null
(cd "$tmp/built" && find . -type f) > "$tmp/files"
[ -s "$tmp/files" ] || { echo "the web build produced no files" >&2; exit 1; }
while IFS= read -r f; do
  cmp -s "$tmp/built/$f" "$tmp/served/$f" || { echo "FAIL $tag serves a different apps/web/dist/$f than this tree builds" >&2; exit 1; }
done < "$tmp/files"
docker cp "$cid:/app/packages/shared/src/analytics/baked.ts" "$tmp/served-baked.ts" > /dev/null
cmp -s "$analytics_dir/baked.ts" "$tmp/served-baked.ts" || { echo "FAIL $tag bakes a different analytics config than this build requested" >&2; exit 1; }
docker cp "$cid:/app/packages/shared/dist/analytics/baked.js" "$tmp/served-baked.js" > /dev/null
if [ -n "${SNAPOTTER_TEST_ANALYTICS_HOST:-}" ]; then
  grep -Fq "$SNAPOTTER_TEST_ANALYTICS_HOST" "$tmp/served-baked.js" || { echo "FAIL $tag compiled dist/analytics/baked.js without the test analytics host" >&2; exit 1; }
else
  grep -Fq "enabled: false" "$tmp/served-baked.js" || { echo "FAIL $tag compiled dist/analytics/baked.js with analytics on" >&2; exit 1; }
fi
echo "web dist ok: $(wc -l < "$tmp/files" | tr -d ' ') files match this tree's build"
# The s6 run script imports these before dist/index.js, and the API reads the
# static fonts, AI Python files and feature manifest at runtime. Fail the
# recipe if a future change leaves one out instead of discovering it on boot.
for f in \
  /app/apps/api/dist/index.js /app/apps/api/dist/tracing.js /app/apps/api/dist/instrument.js \
  /app/packages/shared/dist/index.js /app/packages/image-engine/dist/index.js \
  /app/packages/media-engine/dist/index.js /app/packages/doc-engine/dist/index.js \
  /app/packages/ai/dist/index.js /app/packages/enterprise/dist/index.js \
  /app/apps/api/static/fonts/LiberationSans-Regular.ttf \
  /app/packages/ai/python/install_feature.py /app/docker/feature-manifest.json \
  /app/docker/wait-for-postgres.mjs \
  /usr/local/bin/entrypoint.sh /usr/local/bin/entrypoint-lib.sh \
  /usr/local/bin/embedded-lib.sh /usr/local/bin/embedded-postgres-bootstrap.sh \
  /usr/local/bin/snapotter-admin /usr/local/bin/snapotter-features \
  /usr/local/bin/reseed-ai-venv.sh /app/LICENSE \
  /etc/fonts/conf.d/35-snapotter-aptos.conf \
  /etc/s6-overlay/s6-rc.d/snapotter/run; do
  docker cp "$cid:$f" "$tmp/one" > /dev/null 2>&1 && [ -s "$tmp/one" ] || {
    echo "FAIL $tag is missing $f" >&2
    exit 1
  }
  rm -f "$tmp/one"
done
for pair in \
  "apps/api/static/fonts/LiberationSans-Regular.ttf:/app/apps/api/static/fonts/LiberationSans-Regular.ttf" \
  "docker/feature-manifest.json:/app/docker/feature-manifest.json" \
  "docker/wait-for-postgres.mjs:/app/docker/wait-for-postgres.mjs" \
  "packages/ai/python/install_feature.py:/app/packages/ai/python/install_feature.py" \
  "docker/entrypoint.sh:/usr/local/bin/entrypoint.sh" \
  "docker/entrypoint-lib.sh:/usr/local/bin/entrypoint-lib.sh" \
  "docker/embedded-lib.sh:/usr/local/bin/embedded-lib.sh" \
  "docker/embedded/postgres-bootstrap.sh:/usr/local/bin/embedded-postgres-bootstrap.sh" \
  "docker/snapotter-admin:/usr/local/bin/snapotter-admin" \
  "docker/snapotter-features:/usr/local/bin/snapotter-features" \
  "docker/reseed-ai-venv.sh:/usr/local/bin/reseed-ai-venv.sh" \
  "LICENSE:/app/LICENSE" \
  "docker/fontconfig/35-snapotter-aptos.conf:/etc/fonts/conf.d/35-snapotter-aptos.conf"; do
  src=${pair%%:*}
  dst=${pair#*:}
  docker cp "$cid:$dst" "$tmp/tree-file" > /dev/null 2>&1 || {
    echo "FAIL $tag is missing $dst" >&2
    exit 1
  }
  cmp -s "$src" "$tmp/tree-file" || {
    echo "FAIL $tag has a different $dst than this tree" >&2
    exit 1
  }
done
s6_root=docker/s6/s6-rc.d
s6_files=$(find "$s6_root" -type f | sort)
[ -n "$s6_files" ] || { echo "FAIL $tag found no s6 service files under $s6_root" >&2; exit 1; }
while IFS= read -r service_file; do
  rel=${service_file#"$s6_root"/}
  dst="/etc/s6-overlay/s6-rc.d/$rel"
  docker cp "$cid:$dst" "$tmp/tree-file" > /dev/null 2>&1 || {
    echo "FAIL $tag is missing $dst" >&2
    exit 1
  }
  cmp -s "$service_file" "$tmp/tree-file" || {
    echo "FAIL $tag has a different $dst than this tree" >&2
    exit 1
  }
done <<< "$s6_files"
docker cp "$cid:/app/packages/shared/package.json" "$tmp/shared-package.json" > /dev/null
grep -q '"snapotter-prod"' "$tmp/shared-package.json" || {
  echo "FAIL $tag has no snapotter-prod export condition in packages/shared/package.json" >&2
  exit 1
}
# better-sqlite3 is installed without postinstall scripts, so its binary is
# the base image's target-arch build. Check the path for this lockfile version
# and the ELF machine, which works for arm64 without running it.
native="$tmp/better_sqlite3.node"
docker cp "$cid:/app/node_modules/.pnpm/better-sqlite3@$sqlite_version/node_modules/better-sqlite3/build/Release/better_sqlite3.node" "$native" > /dev/null 2>&1 || {
  echo "FAIL $tag is missing the target-arch better-sqlite3 native binary" >&2
  exit 1
}
[ "$(od -An -tx1 -N4 "$native" | tr -d ' \n')" = "7f454c46" ] || {
  echo "FAIL $tag better-sqlite3 native binary is not an ELF file" >&2
  exit 1
}
case $arch in amd64) want_machine=3e ;; arm64) want_machine=b7 ;; esac
[ "$(od -An -tx1 -j18 -N2 "$native" | tr -d ' \n')" = "${want_machine}00" ] || {
  echo "FAIL $tag better-sqlite3 native binary is not a linux/$arch ELF binary" >&2
  exit 1
}
echo "native ok: better-sqlite3 binary matches $arch"
echo "api dist ok: built entrypoints and workspace dist are in the image"
echo "built $tag ($arch) from $base"
