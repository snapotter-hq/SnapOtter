# syntax=docker/dockerfile:1
# ============================================
# SnapOtter - Unified Production Dockerfile
# Single image: GPU auto-detected on amd64, CPU on arm64
# ============================================

# ============================================
# Stage 0: Static FFmpeg/FFprobe binaries
# ============================================
# Multi-arch (amd64 + arm64) static builds for video/audio processing.
FROM mwader/static-ffmpeg:8.1.2@sha256:33f770f812cbfc3de96c547157fc9faf8bd95a36481753439ffa761045167585 AS ffmpeg

# ============================================
# Stage 0b: Static pdfcpu binary (pure Go, no CGO)
# ============================================
# CGO_ENABLED=0 produces a fully static binary; no cross-compiler needed.
FROM --platform=$BUILDPLATFORM golang:1.27.3-bookworm@sha256:dc0963f32053e4bc451d24d87e3892d42d01021b61f093e98eb95c0352bb84b0 AS pdfcpu-builder
ARG TARGETOS=linux
ARG TARGETARCH
WORKDIR /build
COPY docker/go-tools/pdfcpu/go.mod docker/go-tools/pdfcpu/go.sum ./
RUN go mod download all && go mod verify && \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -mod=readonly -o /tmp/pdfcpu github.com/pdfcpu/pdfcpu/cmd/pdfcpu

# ============================================
# Stage 0c: Redis 8 server + CLI for embedded mode
# ============================================
# Built from source because no prebuilt Redis 8 works here. jemalloc bakes in a
# maximum page size and aborts on any kernel with larger pages, so the 4 KiB
# packages.redis.io build killed redis-server AND redis-cli on 16 KiB hosts
# (Asahi Linux, some Apple-silicon VMs) and 64 KiB hosts (aarch64 RHEL), hanging
# the container in the redis-ready probe (#734). The official images are no help
# either: redis:8-bookworm is frozen on 8.4.0, and redis:8-trixie needed glibc
# 2.38 back when the arm64 runtime was Debian 12 (2.36). Page flags follow
# Debian's jemalloc rules, the same ones docker-library/redis copies: 4 KiB on
# x86, which is always 4 KiB paged, and 64 KiB elsewhere so one arm64 binary
# covers 4/16/64 KiB kernels.
# Tarball pinned and checksum-verified against the upstream release asset.
# Deliberately no --platform=$BUILDPLATFORM, unlike the frontend builder above:
# these binaries ship inside the runtime image, so they must be built for
# TARGETPLATFORM. Pinning this to the build platform would put a foreign-arch
# redis-server in the image, which fails the same way #734 did.
FROM node:22.23.4-bookworm@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS redis-builder
ARG REDIS_VERSION=8.10.1
# The local deb carries Ubuntu's redis epoch so Trivy compares 8.10.1 above the
# 7.0.15 fixes in the 24.04 tracker. Without it every already-patched CVE would
# look unfixed and fail the release gate. Revision is ours, not Debian's.
ARG REDIS_DEB_EPOCH=5
ARG REDIS_DEB_REVISION=1
RUN set -eux; \
    for i in 1 2 3; do apt-get -o Acquire::Retries=3 update && break || sleep $((i * 15)); done; \
    apt-get install -y --no-install-recommends ca-certificates gcc g++ libc6-dev make; \
    rm -rf /var/lib/apt/lists/*; \
    curl --fail --location --silent --show-error --retry 3 \
      --proto '=https' --tlsv1.2 \
      "https://github.com/redis/redis/releases/download/${REDIS_VERSION}/redis-full.tar.gz" \
      -o redis.tar.gz; \
    echo "e5cae2686231290bf55ae5cc4da01e646c3424233cae7618ebf3a64250ef1583 *redis.tar.gz" \
      | sha256sum -c -; \
    mkdir -p /usr/src/redis; \
    tar -xzf redis.tar.gz -C /usr/src/redis --strip-components=1; \
    case "$(dpkg --print-architecture)" in \
      amd64 | i386) jemallocPage=12 ;; \
      *) jemallocPage=16 ;; \
    esac; \
    # deps/Makefile appends JEMALLOC_CONFIGURE_OPTS to the bundled jemalloc's
    # configure line. Pass it through the environment: a make-level definition
    # would clobber the --host the same variable carries for cross-builds.
    export JEMALLOC_CONFIGURE_OPTS="--with-lg-page=${jemallocPage} --with-lg-hugepage=21"; \
    # Split so -j reaches the compile. Only `build` carries make's `+` prefix,
    # so passing -j to `deploy` alone silently drops to -j1.
    make -C /usr/src/redis -j "$(nproc)" build redis; \
    make -C /usr/src/redis deploy redis; \
    # configure exits 0 on an option it does not recognise, then falls back to
    # probing the build host and answers 12 under emulation. So assert what it
    # actually compiled, not what we asked for: without this the build stays
    # green while shipping the 4 KiB Redis that caused #734.
    grep -qx "#define LG_PAGE ${jemallocPage}" \
      /usr/src/redis/deps/jemalloc/include/jemalloc/internal/jemalloc_internal_defs.h; \
    # deploy.sh downgrades a failed core build to a warning on stdout, so the
    # binaries existing is not implied by make succeeding.
    test -x /usr/local/bin/redis-server; \
    test -x /usr/local/bin/redis-cli

# Package the verified binaries into a local deb. A bare COPY left Trivy with
# no package database to read, so the embedded Redis had no CVE findings
# (#5878). The package name and Source match Ubuntu's so the tracker lookup
# lands on the redis source package; no maintainer scripts run redis-server.
RUN set -eux; \
    redisDebArch="$(dpkg --print-architecture)"; \
    install -d /tmp/redis-deb/DEBIAN /tmp/redis-deb/usr/local/bin; \
    cp /usr/local/bin/redis-server /usr/local/bin/redis-cli /tmp/redis-deb/usr/local/bin/; \
    ln -s redis-server /tmp/redis-deb/usr/local/bin/redis-check-aof; \
    ln -s redis-server /tmp/redis-deb/usr/local/bin/redis-check-rdb; \
    printf '%s\n' \
      "Package: redis-server" \
      "Source: redis" \
      "Version: ${REDIS_DEB_EPOCH}:${REDIS_VERSION}-${REDIS_DEB_REVISION}" \
      "Architecture: ${redisDebArch}" \
      "Maintainer: SnapOtter <snapotter.hq@gmail.com>" \
      "Section: database" \
      "Priority: optional" \
      "Description: Embedded Redis server built from the upstream release" \
      " Redis from the source build the image has shipped since #734. The" \
      " package exists so dpkg, syft and Trivy can see the version." \
      > /tmp/redis-deb/DEBIAN/control; \
    dpkg-deb --build --root-owner-group /tmp/redis-deb /tmp/redis.deb; \
    dpkg-deb --info /tmp/redis.deb

# ============================================
# Stage 1: Build the frontend (Vite + React)
# ============================================
# Run on the native build platform to avoid QEMU crashes with esbuild on
# Apple Silicon.  The output (HTML/CSS/JS) is architecture-agnostic so it
# is safe to build on arm64 and copy into the amd64 production layer.
FROM --platform=$BUILDPLATFORM node:22.23.4-bookworm@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS builder

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

# Copy workspace config first (for layer caching)
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json tsconfig.base.json ./

# Copy all package.json files for dependency install
COPY apps/web/package.json apps/web/tsconfig.json apps/web/vite.*.ts apps/web/index.html ./apps/web/
COPY apps/web/postcss.config.js ./apps/web/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/image-engine/package.json packages/image-engine/tsconfig.json ./packages/image-engine/
COPY packages/media-engine/package.json packages/media-engine/tsconfig.json ./packages/media-engine/
COPY packages/doc-engine/package.json packages/doc-engine/tsconfig.json ./packages/doc-engine/
COPY packages/ai/package.json packages/ai/tsconfig.json ./packages/ai/
COPY packages/cli/package.json packages/cli/tsconfig.json ./packages/cli/
COPY packages/enterprise/package.json packages/enterprise/tsconfig.json ./packages/enterprise/

# pnpm patchedDependencies (package.json) needs the patch files present before
# install, or `pnpm install` aborts with ENOENT on the patch.
COPY patches/ ./patches/

# Install ALL dependencies (dev + prod needed for building)
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store/v3 \
    pnpm install --frozen-lockfile

# Copy only frontend-relevant source (API/Python changes don't bust this cache)
COPY packages/shared/src ./packages/shared/src
COPY apps/web/src ./apps/web/src
COPY apps/web/public ./apps/web/public

# Bake analytics config into the shared package before building the frontend.
# The published image ships with analytics ON; self-builders can override:
#   docker compose build --build-arg SNAPOTTER_ANALYTICS=off
# The real Sentry DSN + PostHog browser config are supplied as build args (public values,
# sourced from CI secrets in the official build); a build without them stays
# silent, so building from source never phones home.
ARG SNAPOTTER_ANALYTICS=on
ARG SNAPOTTER_POSTHOG_PROJECT_ID=
ARG SNAPOTTER_SENTRY_DSN=
ARG SNAPOTTER_SENTRY_DSN_WEB=
COPY scripts/bake-analytics.mjs ./scripts/
RUN SNAPOTTER_POSTHOG_PROJECT_ID="${SNAPOTTER_POSTHOG_PROJECT_ID}" \
    SNAPOTTER_SENTRY_DSN="${SNAPOTTER_SENTRY_DSN}" \
    SNAPOTTER_SENTRY_DSN_WEB="${SNAPOTTER_SENTRY_DSN_WEB}" \
    node scripts/bake-analytics.mjs ${SNAPOTTER_ANALYTICS}

# Build the web frontend first so API/engine changes keep the Vite build cached.
# When a SENTRY_AUTH_TOKEN build secret is supplied (the published image build
# does), the Sentry Vite plugin uploads source maps for SENTRY_RELEASE; without
# it the plugin is a no-op and no maps are emitted.
ARG SENTRY_RELEASE=
RUN --mount=type=cache,id=turbo-cache,target=/app/.turbo \
    --mount=type=secret,id=sentry_auth_token,required=false \
    SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token 2>/dev/null || true)" \
    SENTRY_RELEASE="${SENTRY_RELEASE}" \
    VITE_SENTRY_RELEASE="${SENTRY_RELEASE}" \
    pnpm --filter @snapotter/web build

# Compile workspace packages and bundle @snapotter/api with esbuild so
# production runs compact pre-bundled JS under Node instead of tsx (#2707, #4805).
COPY scripts/bundle-api.mjs ./scripts/
COPY packages/image-engine/src ./packages/image-engine/src
COPY packages/media-engine/src ./packages/media-engine/src
COPY packages/doc-engine/src ./packages/doc-engine/src
COPY packages/ai/src ./packages/ai/src
COPY packages/enterprise/src ./packages/enterprise/src
COPY apps/api/src ./apps/api/src
RUN --mount=type=cache,id=turbo-cache,target=/app/.turbo \
    pnpm --filter @snapotter/api... build

# ============================================
# Stage 2: Build caire (content-aware resize)
# ============================================
# Run the Go toolchain on the native build platform to avoid QEMU crashes
# on Apple Silicon when cross-compiling for linux/amd64.
# caire imports gioui.org/app which requires CGO on Linux, so we use a
# proper C cross-compiler instead of CGO_ENABLED=0.
FROM --platform=$BUILDPLATFORM golang:1.27.3-bookworm@sha256:dc0963f32053e4bc451d24d87e3892d42d01021b61f093e98eb95c0352bb84b0 AS caire-builder

ARG TARGETOS=linux
ARG TARGETARCH

# Install graphics libs and (for cross-arch builds) the appropriate C cross-compiler.
# Debian multi-arch lets us install target-arch headers alongside the native toolchain.
RUN set -e; \
    NATIVE=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); \
    if [ "$TARGETARCH" = "$NATIVE" ]; then \
        apt-get update && apt-get install -y --no-install-recommends \
            libwayland-dev libx11-dev libx11-xcb-dev libxkbcommon-x11-dev \
            libgles2-mesa-dev libegl1-mesa-dev libffi-dev libxcursor-dev \
            libxrandr-dev libxinerama-dev libxi-dev libxxf86vm-dev \
            libvulkan-dev libxfixes-dev pkg-config \
        && rm -rf /var/lib/apt/lists/*; \
    elif [ "$TARGETARCH" = "amd64" ]; then \
        dpkg --add-architecture amd64 && \
        apt-get update && apt-get install -y --no-install-recommends \
            crossbuild-essential-amd64 \
            libwayland-dev:amd64 libx11-dev:amd64 libx11-xcb-dev:amd64 \
            libxkbcommon-x11-dev:amd64 libgles2-mesa-dev:amd64 libegl1-mesa-dev:amd64 \
            libffi-dev:amd64 libxcursor-dev:amd64 libxrandr-dev:amd64 \
            libxinerama-dev:amd64 libxi-dev:amd64 libxxf86vm-dev:amd64 \
            libvulkan-dev:amd64 libxfixes-dev:amd64 pkg-config \
        && rm -rf /var/lib/apt/lists/*; \
    elif [ "$TARGETARCH" = "arm64" ]; then \
        dpkg --add-architecture arm64 && \
        apt-get update && apt-get install -y --no-install-recommends \
            crossbuild-essential-arm64 \
            libwayland-dev:arm64 libx11-dev:arm64 libx11-xcb-dev:arm64 \
            libxkbcommon-x11-dev:arm64 libgles2-mesa-dev:arm64 libegl1-mesa-dev:arm64 \
            libffi-dev:arm64 libxcursor-dev:arm64 libxrandr-dev:arm64 \
            libxinerama-dev:arm64 libxi-dev:arm64 libxxf86vm-dev:arm64 \
            libvulkan-dev:arm64 libxfixes-dev:arm64 pkg-config \
        && rm -rf /var/lib/apt/lists/*; \
    fi

# Build caire from a repository-checksummed module graph. The explicit x/image
# requirement lets us patch vulnerable transitive versions without unpinning caire.
WORKDIR /build
COPY docker/go-tools/caire/go.mod docker/go-tools/caire/go.sum ./
RUN go mod download all && go mod verify

RUN set -e; \
    NATIVE=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); \
    if [ "$TARGETARCH" = "$NATIVE" ]; then \
        go build -trimpath -mod=readonly -o /tmp/caire github.com/esimov/caire/cmd/caire; \
    elif [ "$TARGETARCH" = "amd64" ]; then \
        CC=x86_64-linux-gnu-gcc \
        PKG_CONFIG_LIBDIR=/usr/lib/x86_64-linux-gnu/pkgconfig:/usr/share/pkgconfig \
        CGO_ENABLED=1 GOOS=$TARGETOS GOARCH=$TARGETARCH \
            go build -trimpath -mod=readonly -o /tmp/caire github.com/esimov/caire/cmd/caire; \
    elif [ "$TARGETARCH" = "arm64" ]; then \
        CC=aarch64-linux-gnu-gcc \
        PKG_CONFIG_LIBDIR=/usr/lib/aarch64-linux-gnu/pkgconfig:/usr/share/pkgconfig \
        CGO_ENABLED=1 GOOS=$TARGETOS GOARCH=$TARGETARCH \
            go build -trimpath -mod=readonly -o /tmp/caire github.com/esimov/caire/cmd/caire; \
    fi

# ============================================
# Stage 2b: Build libheif (HEIC/HEIF tools)
# ============================================
# Distro packages ship libheif 1.15-1.17 which cannot decode iPhone HEIC
# files with multiple auxiliary images (depth maps, HDR gain maps).
# Build libheif >= 1.19 from source for the fix (GitHub #183).
# Base images match production to avoid shared-library ABI mismatches.
FROM ubuntu:24.04@sha256:786a8b558f7be160c6c8c4a54f9a57274f3b4fb1491cf65146521ae77ff1dc54 AS libheif-base-arm64
FROM ubuntu:24.04@sha256:786a8b558f7be160c6c8c4a54f9a57274f3b4fb1491cf65146521ae77ff1dc54 AS libheif-base-amd64

ARG TARGETARCH
FROM libheif-base-${TARGETARCH} AS libheif-builder

ARG LIBHEIF_VERSION=1.23.4
ARG LIBDE265_VERSION=1.1.3

RUN apt-get update && apt-get install -y --no-install-recommends \
    cmake pkg-config gcc g++ make curl ca-certificates \
    libx265-dev libjpeg-dev libpng-dev \
    && rm -rf /var/lib/apt/lists/*

# libde265 is the HEVC decoder libheif hands every .heic and .heif upload to, so
# attacker-controlled bitstreams reach it directly through heif-dec (decodeHeic in
# apps/api/src/lib/heic-converter.ts). Debian 12's 1.0.11 is marked vulnerable
# to twelve unfixed advisories, mostly heap overflows, and the 1.0.15 line that
# trixie and Ubuntu 24.04 (the runtime base on both arches) package is still
# marked vulnerable to most of them in Debian's tracker. Upstream cleared them in
# the 1.1.x line, so build that from source into the same prefix as libheif and
# let LD_LIBRARY_PATH shadow the distro copy. Built BEFORE libheif so libheif
# links this one rather than the distro headers.
RUN curl --fail --location --silent --show-error --retry 3 \
      --proto '=https' --tlsv1.2 \
      --output /tmp/libde265.tar.gz \
      "https://github.com/strukturag/libde265/releases/download/v${LIBDE265_VERSION}/libde265-${LIBDE265_VERSION}.tar.gz" \
    && printf '%s  %s\n' \
      "554228bd17788c99a7e63b37ab5634722190e6e2bf60c1dcb01cef328e133905" \
      /tmp/libde265.tar.gz | sha256sum --check --strict - \
    && tar -xzf /tmp/libde265.tar.gz \
    && cmake -B build-de265 -S "libde265-${LIBDE265_VERSION}" \
      -DCMAKE_INSTALL_PREFIX=/opt/libheif \
      -DBUILD_SHARED_LIBS=ON \
      -DENABLE_SDL=OFF \
    && cmake --build build-de265 -j$(nproc) \
    && cmake --install build-de265

RUN curl --fail --location --silent --show-error --retry 3 \
      --proto '=https' --tlsv1.2 \
      --output /tmp/libheif.tar.gz \
      "https://github.com/strukturag/libheif/releases/download/v${LIBHEIF_VERSION}/libheif-${LIBHEIF_VERSION}.tar.gz" \
    && printf '%s  %s\n' \
      "d0c02b4b0e978f34a1974b6f3eea7975a537bf7a9195ffeea38e7242ff316fdd" \
      /tmp/libheif.tar.gz | sha256sum --check --strict - \
    && tar -xzf /tmp/libheif.tar.gz \
    && PKG_CONFIG_PATH=/opt/libheif/lib/pkgconfig \
       cmake -B build -S "libheif-${LIBHEIF_VERSION}" \
      -DCMAKE_INSTALL_PREFIX=/opt/libheif \
      -DCMAKE_PREFIX_PATH=/opt/libheif \
      -DWITH_EXAMPLES=ON \
      -DWITH_GDK_PIXBUF=OFF \
      -DWITH_AOM_DECODER=OFF \
      -DWITH_AOM_ENCODER=OFF \
      -DWITH_DAV1D=OFF \
    && cmake --build build -j$(nproc) \
    && cmake --install build \
    && test -e /opt/libheif/lib/libde265.so \
    && readelf -d /opt/libheif/lib/libheif.so | grep -q 'NEEDED.*libde265' \
    && LD_LIBRARY_PATH=/opt/libheif/lib /opt/libheif/bin/heif-dec --version

# ============================================
# Stage 2c: Build LibRaw (camera RAW decoder)
# ============================================
# Debian 12 ships LibRaw 0.20.2, which the Debian tracker marks vulnerable to
# five unfixed advisories with no backport planned: CVE-2026-20884,
# CVE-2026-24450 and CVE-2026-24660 (arbitrary code execution, CVSS 9.8) plus
# CVE-2026-20889 and CVE-2026-21413. Trixie's 0.21.4 is still marked vulnerable,
# so a base bump would not clear them, and Ubuntu 24.04 (the runtime base on
# both arches) packages the 0.21 line too; upstream fixed the set in 0.22.1.
# dcraw_emu is the first-choice decoder for user-supplied camera RAW uploads
# (decodeRaw in apps/api/src/lib/format-decoders.ts), which puts attacker bytes
# straight into LibRaw, so both architectures build the fixed line from source
# and the distro package is left out of the runtime entirely.
# Base images match production to avoid shared-library ABI mismatches.
ARG TARGETARCH
FROM libheif-base-${TARGETARCH} AS libraw-builder

ARG LIBRAW_VERSION=0.22.2

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc g++ make curl ca-certificates pkg-config \
    libjpeg-dev liblcms2-dev zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

RUN curl --fail --location --silent --show-error --retry 3 \
      --proto '=https' --tlsv1.2 \
      --output /tmp/libraw.tar.gz \
      "https://www.libraw.org/data/LibRaw-${LIBRAW_VERSION}.tar.gz" \
    && printf '%s  %s\n' \
      "de86b035655accff8d4010f1a221fdf50d353cb7b1422ba26f14a0db92612cfa" \
      /tmp/libraw.tar.gz | sha256sum --check --strict - \
    && tar -xzf /tmp/libraw.tar.gz -C /tmp \
    && cd "/tmp/LibRaw-${LIBRAW_VERSION}" \
    && ./configure --prefix=/opt/libraw --disable-static \
      --enable-openmp --enable-jpeg --enable-lcms \
    && make -j"$(nproc)" \
    && make install

# ============================================
# Stage 3: Platform-specific base images
# Pin tags to a stable upstream series; release digests provide artifact provenance.
# ============================================
FROM ubuntu:24.04@sha256:786a8b558f7be160c6c8c4a54f9a57274f3b4fb1491cf65146521ae77ff1dc54 AS base-linux-arm64
# CUDA base must match the GPU AI bundles' torch/onnxruntime wheels (cu128) and
# the libcublas-12-8 install below. CUDA 12.8 is the first toolkit whose cuBLAS
# and cuFFT ship Blackwell (sm_100/sm_120) kernels, and PyTorch's 2.7.0+cu128
# wheels carry sm_120 SASS. This also sets NVIDIA_REQUIRE_CUDA, the driver gate
# nvidia-container-toolkit enforces at container start: the 12.8 GA toolkit
# ships with driver R570.26 and Blackwell needs R570+ regardless, while a 12.9
# base raises the floor to R575 and fails to start on common 570.x production
# drivers. Keep this at 12.8.x; dependabot blocks 12.9+.
FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04@sha256:ac55d124da4882b497f732d8dfd9a702d5447a5f29d08d56da6f64f0a1eb34bc AS base-linux-amd64

# Node.js donor: provides Node binaries for both Ubuntu runtime images without
# relying on NodeSource apt repos or Ubuntu mirrors (which are flaky on CI).
FROM node:22.23.4-bookworm@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS node-bins

# ============================================
# Stage 4: Production runtime
# ============================================
ARG TARGETOS
ARG TARGETARCH
FROM base-${TARGETOS}-${TARGETARCH} AS production

ARG TARGETARCH
ARG PANDOC_VERSION=3.10
ARG OCR_RUNTIME_TRUST_ID=
ARG OCR_RUNTIME_TRUST_PEM_B64=
ARG SNAPOTTER_OFFICIAL_CONTAINER=0

# Official builds opt into the exact ABI target. Public release-verification
# metadata is validated and written to the image trust store below rather than
# exposed as image environment metadata. Runtime environment overrides remain
# supported for self-hosters who intentionally supply a different trust key.
ENV SNAPOTTER_OFFICIAL_CONTAINER=${SNAPOTTER_OFFICIAL_CONTAINER}

# Pin corepack's cache during image build. It is removed after dependency and
# browser installation so pnpm is not part of the production runtime surface.
ENV COREPACK_HOME=/usr/local/share/corepack

# Install Node.js by copying it from the official node image. Both arches run on
# a base with no Node (CUDA Ubuntu on amd64, plain Ubuntu on arm64), and this
# avoids flaky Ubuntu/NodeSource apt mirrors that frequently fail on CI.
COPY --from=node-bins /usr/local/bin/node /usr/local/bin/
COPY --from=node-bins /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack && \
    ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate && \
    chmod -R a+rX /usr/local/share/corepack

# Fontconfig alias that maps Aptos to Carlito (#4879). It sits in conf.d before
# fontconfig is installed so the apt layer's fc-match guard below can check it.
COPY docker/fontconfig/35-snapotter-aptos.conf /etc/fonts/conf.d/

# Shared with CI and the test image: the EXR coder and libx265 probes, fallback
# order and bounded installs live in one script (#4191).
COPY scripts/install-image-codecs.sh /usr/local/bin/install-image-codecs.sh

# System dependencies (all platforms)
# Split into runtime deps and build deps to minimize final image size.
# Retry apt-get update with backoff — Ubuntu mirrors can be flaky on CI runners
# `apt-get upgrade` pulls security patches for base-image packages (e.g.
# libgnutls30t64, libgcrypt20, liblzma5) that the pinned base digest ships at an
# outdated patch level -- closes the Trivy OS-package CVEs on every rebuild.
RUN for i in 1 2 3; do apt-get -o Acquire::Retries=3 update && break || sleep $((i * 15)); done && \
    apt-get upgrade -y && \
    apt-get install -y --no-install-recommends \
    tini \
    imagemagick \
    libjxl-tools \
    libopenexr-dev \
    potrace \
    ghostscript \
    libopenjp2-tools \
    curl \
    gosu \
    xz-utils \
    libde265-0 \
    libimage-exiftool-perl \
    python3 python3-pip python3-venv python3-dev \
    tesseract-ocr tesseract-ocr-eng tesseract-ocr-deu tesseract-ocr-fra tesseract-ocr-spa \
    tesseract-ocr-chi-sim tesseract-ocr-jpn \
    # Document engine: qpdf + LibreOffice headless + WeasyPrint runtime deps
    # calibre deferred (5.2 GB ruling; pandoc covers epub/markdown families)
    qpdf \
    libpango-1.0-0 libpangocairo-1.0-0 libcairo2 libgdk-pixbuf-2.0-0 \
    fonts-dejavu-core \
    # PDF editor fonts (SIL OFL 1.1): Latin/Greek/Cyrillic, RTL and Indic
    # scripts in fonts-noto-core, CJK collections in fonts-noto-cjk.
    fonts-noto-core fonts-noto-cjk \
    # Metric clones of Calibri and Cambria (both SIL OFL 1.1). Without them
    # Office's default fonts fall back to DejaVu, which is wider, so converted
    # text reflows and slides overflow their bottom edge (#4834).
    fonts-crosextra-carlito fonts-crosextra-caladea \
    libreoffice-calc libreoffice-impress libreoffice-writer \
    gcc g++ \
    libgl1 libglib2.0-0 libgles2 \
    libegl1 libwayland-egl1 libwayland-client0 libwayland-cursor0 \
    libxkbcommon-x11-0 libxkbcommon0 libxcursor1 \
    && rm -f /usr/share/tesseract-ocr/5/tessdata/osd.traineddata \
    && test ! -e /usr/share/tesseract-ocr/5/tessdata/osd.traineddata \
    && fc-match Calibri | grep -q Carlito \
    && fc-match Cambria | grep -q Caladea \
    && fc-match Aptos | grep -q Carlito \
    && fc-match "Aptos Display" | grep -q Carlito \
    && test -f /usr/share/fonts/truetype/noto/NotoSans-Regular.ttf \
    && test -f /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc \
    && install-image-codecs.sh all \
    && if ! dpkg -s libcublas-12-8 >/dev/null 2>&1 \
          && apt-cache show libcublas-12-8 >/dev/null 2>&1; then \
         apt-get install -y --no-install-recommends libcublas-12-8; \
       fi \
    && case "$TARGETARCH" in \
         amd64) PANDOC_ARCH=amd64; PANDOC_SHA256=d502599878eb29af3ae5f0cb5d559134df96534125d452c7a0674a5bad2c5ecf ;; \
         arm64) PANDOC_ARCH=arm64; PANDOC_SHA256=b651c8bfd5a0a2f6650d6c0830131747ef67a1d9c0475b1399626611419e2205 ;; \
         *) echo "unsupported TARGETARCH=$TARGETARCH" >&2; exit 1 ;; \
       esac \
    && curl --fail --location --silent --show-error --retry 3 \
       --proto '=https' --tlsv1.2 \
       --output /tmp/pandoc.deb \
       "https://github.com/jgm/pandoc/releases/download/${PANDOC_VERSION}/pandoc-${PANDOC_VERSION}-1-${PANDOC_ARCH}.deb" \
    && printf '%s  %s\n' "${PANDOC_SHA256}" /tmp/pandoc.deb \
       | sha256sum --check --strict - \
    && apt-get install -y --no-install-recommends /tmp/pandoc.deb \
    && rm -f /tmp/pandoc.deb \
    && pandoc --version \
    && rm -rf /var/lib/apt/lists/*

# Embedded-mode database: PostgreSQL 17 (PGDG), pinned to the same major the
# Compose stack runs (postgres:17) so embedded and external deployments behave
# identically and data hands off cleanly. Distro repos lag. Shipped in every
# image (single tag); unused in external/Compose mode, ~tens of MB against the
# multi-GB base. It enters the Trivy CVE surface and rides the existing
# apt-get upgrade patching. Redis is handled below, from the redis-builder stage.
RUN install -d /usr/share/postgresql-common/pgdg \
    && curl --fail --location --silent --show-error --retry 3 \
         --proto '=https' --tlsv1.2 \
         https://www.postgresql.org/media/keys/ACCC4CF8.asc \
         -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
    && printf '%s  %s\n' \
         "0144068502a1eddd2a0280ede10ef607d1ec592ce819940991203941564e8e76" \
         /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
         | sha256sum --check --strict - \
    && . /etc/os-release \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" \
         > /etc/apt/sources.list.d/pgdg.list \
    && for i in 1 2 3; do apt-get -o Acquire::Retries=3 update && break || sleep $((i * 15)); done \
    && apt-get install -y --no-install-recommends postgresql-17 postgresql-client-17 \
    && rm -f /etc/ssl/private/ssl-cert-snakeoil.key /etc/ssl/certs/ssl-cert-snakeoil.pem \
    && rm -rf /var/lib/apt/lists/*

# Redis 8 for embedded mode, same major as the Compose stack (redis:8). Built
# without BUILD_TLS (the server binds 127.0.0.1 with no TLS port), which leaves
# it linking only libc and libm, so it does not depend on what Postgres happens
# to drag in. Nothing here executes redis-server: PR #519 removed the one step
# that did, because a cross-build emulates it and jemalloc is what falls over.
#
# The redis-builder stage packs the same verified binaries into a local deb,
# and this stage installs it instead of copying them. The deb is the whole
# point of #5878: dpkg now owns /usr/local/bin/redis-server and redis-cli, so
# syft reads them from the package database and Trivy matches them against
# Ubuntu's redis advisories. A bare binary has no data source in Trivy, so the
# previous COPY left Redis out of the CVE report entirely. The version carries
# Ubuntu's epoch, so the pin sorts above the distro's patched 7.0.15 builds and
# only real findings survive.
#
# The release workflow asserts the SBOM names this package at the pin, so a
# syft or packaging change cannot drop it silently (#5834). The archive SBOM
# has no Redis entry because the archive ships no Redis. Dependabot only bumps
# FROM digests, never REDIS_VERSION, so the scheduled Embedded Redis Freshness
# workflow stays the drift alarm (#961); a bump changes the ARG, the checksum
# literal above, and the deb version together.
COPY --from=redis-builder /tmp/redis.deb /tmp/redis.deb
RUN dpkg -i /tmp/redis.deb && rm -f /tmp/redis.deb

# s6-overlay supervises the embedded service tree (postgres + redis + app).
# Pinned and checksum-verified against repository-controlled literal hashes.
# The values were independently matched against the upstream release assets.
ARG S6_OVERLAY_VERSION=3.2.0.2
RUN set -e; \
    case "$TARGETARCH" in \
      amd64) S6_ARCH=x86_64; S6_ARCH_SHA256=59289456ab1761e277bd456a95e737c06b03ede99158beb24f12b165a904f478 ;; \
      arm64) S6_ARCH=aarch64; S6_ARCH_SHA256=8b22a2eaca4bf0b27a43d36e65c89d2701738f628d1abd0cea5569619f66f785 ;; \
      *) echo "unsupported TARGETARCH=$TARGETARCH" >&2; exit 1 ;; \
    esac; \
    cd /tmp; \
    base="https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}"; \
    curl --fail --location --silent --show-error --retry 3 \
      --proto '=https' --tlsv1.2 --output s6-overlay-noarch.tar.xz \
      "${base}/s6-overlay-noarch.tar.xz"; \
    printf '%s  %s\n' \
      "6dbcde158a3e78b9bb141d7bcb5ccb421e563523babbe2c64470e76f4fd02dae" \
      s6-overlay-noarch.tar.xz | sha256sum --check --strict -; \
    curl --fail --location --silent --show-error --retry 3 \
      --proto '=https' --tlsv1.2 --output "s6-overlay-${S6_ARCH}.tar.xz" \
      "${base}/s6-overlay-${S6_ARCH}.tar.xz"; \
    printf '%s  %s\n' "${S6_ARCH_SHA256}" "s6-overlay-${S6_ARCH}.tar.xz" \
      | sha256sum --check --strict -; \
    tar -C / -Jxpf s6-overlay-noarch.tar.xz; \
    tar -C / -Jxpf "s6-overlay-${S6_ARCH}.tar.xz"; \
    rm -f /tmp/s6-overlay-*

# Allow ImageMagick to use Ghostscript delegate for EPS (read for decode,
# write for the convert tool's EPS output). PS/PDF/XPS stay read-only.
RUN POLICY_FILE=$(find /etc/ImageMagick* -name policy.xml 2>/dev/null | head -1) && \
    if [ -n "$POLICY_FILE" ]; then \
      sed -i 's/<policy domain="coder" rights="none" pattern="EPS"/<policy domain="coder" rights="read|write" pattern="EPS"/' "$POLICY_FILE" && \
      sed -i 's/<policy domain="coder" rights="none" pattern="PS"/<policy domain="coder" rights="read" pattern="PS"/' "$POLICY_FILE" && \
      sed -i 's/<policy domain="coder" rights="none" pattern="PDF"/<policy domain="coder" rights="read" pattern="PDF"/' "$POLICY_FILE" && \
      sed -i 's/<policy domain="coder" rights="none" pattern="XPS"/<policy domain="coder" rights="read" pattern="XPS"/' "$POLICY_FILE"; \
    fi

# Caire binary (content-aware seam carving)
COPY --from=caire-builder /tmp/caire /usr/local/bin/caire

# FFmpeg + FFprobe static binaries (video/audio engine)
COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg /ffprobe /usr/local/bin/ffprobe

# pdfcpu static binary (PDF layout: crop, n-up, booklet, stamps)
COPY --from=pdfcpu-builder /tmp/pdfcpu /usr/local/bin/pdfcpu

# libheif tools (heif-convert, heif-dec, heif-enc) built from source.
# LD_LIBRARY_PATH ensures our source-built libs take precedence over distro libheif1.
COPY --from=libheif-builder /opt/libheif/bin/ /usr/local/bin/
COPY --from=libheif-builder /opt/libheif/lib/ /usr/local/lib/

# LibRaw's dcraw_emu, built from source (see the libraw-builder stage). No
# distro libraw is installed, so this is the only RAW decoder in the image.
COPY --from=libraw-builder /opt/libraw/bin/dcraw_emu /usr/local/bin/
COPY --from=libraw-builder /opt/libraw/lib/ /usr/local/lib/
ENV LD_LIBRARY_PATH=/usr/local/lib

# Assert the RAW decoder resolves to the source build and its runtime deps are
# satisfied. Without this a missing shared library would only surface when a
# user uploaded a RAW file, as a silent fall-through to the embedded preview.
RUN ldconfig \
    && [ "$(command -v dcraw_emu)" = "/usr/local/bin/dcraw_emu" ] \
    && ldd /usr/local/bin/dcraw_emu | grep -Eq 'libraw\.so\.[0-9]+ => /usr/local/lib/' \
    && dcraw_emu 2>&1 | grep -q 'dcraw emulator'

# Python venv - Base packages (rarely change, cached aggressively)
# Uses pre-built manylinux wheels where available; gcc/g++ above covers the rest.
RUN --mount=type=cache,target=/root/.cache/pip \
    python3 -m venv /opt/venv && \
    SITE_PACKAGES=$(/opt/venv/bin/python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])') && \
    /opt/venv/bin/pip install --upgrade "pip==26.1.2" && \
    /opt/venv/bin/pip install --upgrade "wheel==0.47.0" "setuptools==83.0.0" "jaraco.context==6.1.0" && \
    /opt/venv/bin/pip install \
        Pillow==13.0.0 \
        numpy==1.26.4 \
        opencv-python-headless==4.10.0.84 \
        "huggingface-hub[hf_xet,hf_transfer]==0.36.2" \
        pikepdf==10.8.0 \
        PyMuPDF==1.27.2.3 \
        pyHanko==0.38.2 \
        pyhanko-certvalidator==0.33.1 \
        weasyprint==70.0 \
        pdf2docx==0.5.13 \
        markdown==3.10.2 \
        msoffcrypto-tool==6.1.0 && \
    # Trivy scans setuptools' vendored dist-info metadata, so replace the
    # vulnerable vendored copies with the fixed packages pinned above.
    rm -rf "$SITE_PACKAGES/setuptools/_vendor/wheel" \
        "$SITE_PACKAGES"/setuptools/_vendor/wheel-*.dist-info \
        "$SITE_PACKAGES/setuptools/_vendor/jaraco/context.py" \
        "$SITE_PACKAGES/setuptools/_vendor/jaraco/context" \
        "$SITE_PACKAGES"/setuptools/_vendor/jaraco.context-*.dist-info \
        "$SITE_PACKAGES"/setuptools/_vendor/jaraco_context-*.dist-info && \
    cp -a "$SITE_PACKAGES/wheel" "$SITE_PACKAGES/setuptools/_vendor/wheel" && \
    cp -a "$SITE_PACKAGES"/wheel-0.47.0.dist-info "$SITE_PACKAGES/setuptools/_vendor/" && \
    cp -a "$SITE_PACKAGES/jaraco/context" "$SITE_PACKAGES/setuptools/_vendor/jaraco/context" && \
    cp -a "$SITE_PACKAGES"/jaraco_context-6.1.0.dist-info "$SITE_PACKAGES/setuptools/_vendor/"

# Stamp the venv so the entrypoint can detect base-package upgrades.
# If the frozen package list changes, the hash changes, and containers
# with a stale /data/ai/venv will get a fresh copy on next start, which
# resets /data/ai/installed.json and asks the user to reinstall every AI
# bundle. Bundle a pin bump with another venv change when possible (#1019). The
# interpreter's major.minor is hashed too: identical pins on a new Python
# (arm64 went from 3.11 to 3.12) freeze the same, and a copy built for the old
# interpreter would otherwise be kept even though it can no longer run.
RUN { /opt/venv/bin/python -c 'import sys; print("python=%d.%d" % sys.version_info[:2])' \
      && /opt/venv/bin/pip freeze; } | sha256sum | cut -d' ' -f1 > /opt/venv/.venv-version

# On-demand AI feature installer and manifest
COPY docker/feature-manifest.json /app/docker/feature-manifest.json
COPY packages/ai/python/install_feature.py /app/packages/ai/python/install_feature.py

# Pin public OCR release trust independently from the bundle host. Source
# builds without trust metadata stay unconfigured; official builds fail closed
# unless both values are present, canonical, and identify an Ed25519 key.
COPY docker/write-ocr-runtime-trust.mjs /tmp/write-ocr-runtime-trust.mjs
RUN node /tmp/write-ocr-runtime-trust.mjs \
      /app/docker/ocr-runtime-trust.json \
      "${OCR_RUNTIME_TRUST_ID}" \
      "${OCR_RUNTIME_TRUST_PEM_B64}" \
      "${SNAPOTTER_OFFICIAL_CONTAINER}" \
    && rm -f /tmp/write-ocr-runtime-trust.mjs

WORKDIR /app

# The immutable OCR artifact builder runs inside this final image and copies
# the exact repository license into each signed runtime generation.
COPY LICENSE ./LICENSE

# Copy workspace config
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json tsconfig.base.json ./

# Copy ALL package manifests
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/image-engine/package.json packages/image-engine/tsconfig.json ./packages/image-engine/
COPY packages/media-engine/package.json packages/media-engine/tsconfig.json ./packages/media-engine/
COPY packages/doc-engine/package.json packages/doc-engine/tsconfig.json ./packages/doc-engine/
COPY packages/ai/package.json packages/ai/tsconfig.json ./packages/ai/
COPY packages/cli/package.json packages/cli/tsconfig.json ./packages/cli/
# packages/enterprise is required for ALL commercial features (license validation,
# SAML/SCIM/MFA gates, S3 storage, OTel tracing gate, GDPR/audit/SIEM routes).
# Without it, apps/api's `@snapotter/enterprise: workspace:*` link dangles and every
# `import("@snapotter/enterprise")` throws (silently caught) -> enterprise.active=false
# regardless of license. Manifest copied before install so pnpm wires the workspace link.
COPY packages/enterprise/package.json packages/enterprise/tsconfig.json ./packages/enterprise/

# pnpm patchedDependencies (package.json) needs the patch files present before
# install, or `pnpm install` aborts with ENOENT on the patch.
COPY patches/ ./patches/

# Install production dependencies (tsx is now in prod deps)
# Skip the root prepare script (husky is a devDep, not available in prod)
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store/v3 \
    npm pkg delete scripts.prepare && \
    pnpm install --frozen-lockfile --prod

# Install Playwright Chromium for HTML-to-Image tool.
# PLAYWRIGHT_BROWSERS_PATH puts browsers in a shared location so the
# non-root snapotter user can find and execute them at runtime.
# Use the workspace's pinned Playwright (not `npx playwright`, which fetches a
# NEWER version and installs a chromium build the runtime playwright cannot
# resolve) so the installed browser matches chromium.executablePath().
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers
RUN pnpm --filter @snapotter/api exec playwright install chromium --with-deps && \
    chmod -R a+rX /opt/playwright-browsers && \
    rm -rf /tmp/*

# Remove build-time package managers and native build headers from the runtime
# image after all dependency/browser installs are complete.
#
# xvfb and wget are not build tooling, they are dead weight that carries CVEs.
# xvfb arrives because `playwright install --with-deps` installs its "tools"
# group unconditionally, and nothing here ever starts a display server: the one
# browser launch is headless, LibreOffice always runs --headless, and nothing
# sets DISPLAY. wget comes from the node base image and has no installed reverse
# dependency; outbound HTTP is Node's undici and Python's urllib. openssh-client
# arrives via git, which only Recommends it, so it drops without taking git.
# Between them that removes 12 packages and their entire CVE contribution.
RUN apt-get purge -y --auto-remove \
        xvfb \
        wget \
        openssh-client \
        autotools-dev \
        dpkg-dev \
        gcc \
        g++ \
        python3-dev \
        libopenexr-dev \
        libcurl4-openssl-dev \
        libdb-dev \
        libdb5.3-dev \
        libevent-dev \
        libffi-dev \
        libgcc-12-dev \
        libgmp-dev \
        liblzma-dev \
        libmaxminddb-dev \
        libwebp-dev \
        libyaml-dev \
        libc6-dev \
        linux-libc-dev \
        libpq-dev \
        libssl-dev \
        zlib1g-dev \
        uuid-dev \
        libcrypt-dev \
        libnsl-dev \
        libtirpc-dev \
        rpcsvc-proto \
    && (corepack disable pnpm || true) \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/share/corepack /root/.cache/node/corepack /root/.cache/pip \
    && rm -f /usr/local/bin/corepack /usr/local/bin/npm /usr/local/bin/npx \
        /usr/local/bin/pnpm /usr/local/bin/pnpx \
    && rm -rf /var/lib/apt/lists/* /tmp/* \
    # --auto-remove can take a shared library the source-built dcraw_emu needs
    # (libgomp1, liblcms2-2) with it. Re-assert the decoder still runs.
    && dcraw_emu 2>&1 | grep -q 'dcraw emulator'

# Copy compiled API and workspace packages from builder (production runs node
# --conditions=snapotter-prod against dist/, avoiding tsx/esbuild at runtime, #2707).
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/image-engine/dist ./packages/image-engine/dist
COPY --from=builder /app/packages/media-engine/dist ./packages/media-engine/dist
COPY --from=builder /app/packages/doc-engine/dist ./packages/doc-engine/dist
COPY --from=builder /app/packages/ai/dist ./packages/ai/dist
COPY --from=builder /app/packages/enterprise/dist ./packages/enterprise/dist

# Copy source code for API and workspace packages (used by verify-ocr-runtime.sh).
COPY apps/api/src ./apps/api/src
# Offline recovery CLI (see apps/api/src/scripts/admin-recovery.ts). pnpm is not in
# the runtime image, so this wraps the direct tsx invocation.
COPY docker/snapotter-admin /usr/local/bin/snapotter-admin
RUN chmod +x /usr/local/bin/snapotter-admin
# Unattended AI bundle preload CLI (see apps/api/src/scripts/preload-features.ts).
COPY docker/snapotter-features /usr/local/bin/snapotter-features
RUN chmod +x /usr/local/bin/snapotter-features
COPY apps/api/drizzle ./apps/api/drizzle
COPY apps/api/static ./apps/api/static

# Copy workspace packages source (referenced by API at runtime)
COPY packages/shared/src ./packages/shared/src
# The builder stage ran scripts/bake-analytics.mjs to bake the analytics config
# (driven by SNAPOTTER_ANALYTICS). The line above re-copies the committed baked.ts
# from the build context, which would clobber that bake and leave the API runtime
# with analytics permanently off -- so SNAPOTTER_ANALYTICS had no effect on the API
# (and, since the SPA reads /api/v1/config/analytics, no effect anywhere). Pull the
# baked version from the builder so the build arg actually controls runtime analytics.
COPY --from=builder /app/packages/shared/src/analytics/baked.ts ./packages/shared/src/analytics/baked.ts
COPY packages/image-engine/src ./packages/image-engine/src
COPY packages/media-engine/src ./packages/media-engine/src
COPY packages/doc-engine/src ./packages/doc-engine/src
COPY packages/ai/src ./packages/ai/src
COPY packages/ai/python ./packages/ai/python
COPY packages/enterprise/src ./packages/enterprise/src

# Copy built frontend from builder stage
COPY --from=builder /app/apps/web/dist ./apps/web/dist

# Create required directories
RUN mkdir -p /data /data/files /data/ai/models /data/ai/pip-cache /tmp/workspace

# Environment defaults
ENV PORT=1349 \
    NODE_ENV=production \
    NODE_USE_ENV_PROXY=1 \
    STORAGE_MODE=local \
    WORKSPACE_PATH=/tmp/workspace \
    FILES_STORAGE_PATH=/data/files \
    PYTHON_VENV_PATH=/data/ai/venv \
    DOCS_PYTHON_VENV_PATH=/opt/venv \
    MODELS_PATH=/data/ai/models \
    DATA_DIR=/data \
    U2NET_HOME=/data/ai/models/rembg \
    DEFAULT_THEME=light \
    DEFAULT_LOCALE=en \
    DEFAULT_TOOL_VIEW=sidebar \
    DISABLED_TOOLS= \
    DISABLE_AI_TOOLS=false \
    FILE_MAX_AGE_HOURS=72 \
    CLEANUP_INTERVAL_MINUTES=60 \
    MAX_UPLOAD_SIZE_MB=0 \
    MAX_BATCH_SIZE=0 \
    CONCURRENT_JOBS=0 \
    MAX_MEGAPIXELS=0 \
    MAX_WORKSPACE_SIZE_GB=0 \
    # Unlike its neighbors, this one is never 0/unlimited: it's the only
    # knob here that guards against an external attacker rather than just
    # limiting the owner's own usage, so the one-liner (no compose file to
    # harden it) needs a real, if generous, ceiling out of the box.
    RATE_LIMIT_PER_MIN=1000 \
    MAX_USERS=0 \
    MAX_WORKER_THREADS=0 \
    PROCESSING_TIMEOUT_S=0 \
    MAX_PIPELINE_STEPS=20 \
    MAX_CANVAS_PIXELS=0 \
    MAX_SVG_SIZE_MB=50 \
    MAX_LOGO_SIZE_KB=2048 \
    MAX_SPLIT_GRID=100 \
    MAX_PDF_PAGES=0 \
    SESSION_DURATION_HOURS=168 \
    ANONYMOUS_ROLE=admin \
    LOGIN_ATTEMPT_LIMIT=30 \
    LOG_LEVEL=info \
    LOG_DIR=/data/logs \
    TRUST_PROXY=loopback,linklocal,uniquelocal \
    OIDC_ENABLED=false \
    EXTERNAL_URL=

# Sentry release for the API runtime, matching the source maps the web build
# uploaded. Empty for non-image builds, where the API falls back to APP_VERSION.
ARG SENTRY_RELEASE=
ENV SENTRY_RELEASE=${SENTRY_RELEASE}

# COOKIE_SECRET is intentionally not baked in: the app auto-generates and persists one
# on first boot if unset (see apps/api/src/index.ts). Override via runtime env to pin it.

# NVIDIA Container Toolkit env vars (harmless on non-GPU systems)
ENV NVIDIA_VISIBLE_DEVICES=all \
    NVIDIA_DRIVER_CAPABILITIES=compute,utility

# s6-overlay (embedded mode): propagate the runtime-exported environment (the
# 127.0.0.1 URLs, resolved _FILE secrets, auth defaults) into supervised
# services, and never time out waiting for first-boot readiness (initdb can take
# minutes; the readiness probes in embedded-lib.sh bound their own wait instead).
# Stop the container when a service fails to come up rather than s6's default of
# continuing silently, so a database that cannot start says so (#962).
ENV S6_KEEP_ENV=1 \
    S6_CMD_WAIT_FOR_SERVICES_MAXTIME=0 \
    S6_BEHAVIOUR_IF_STAGE2_FAILS=2

# Suppress noisy ML library output in docker logs
ENV PYTHONWARNINGS=default \
    TF_CPP_MIN_LOG_LEVEL=3

# Create non-root user for runtime
# Home is /data/.home (created + chowned by the entrypoint at runtime). Runtime
# also exports HOME; this passwd entry is the writable fallback for any code that
# resolves ~ via getpwuid when HOME is unset (the old /app home was read-only).
RUN groupadd -r snapotter && useradd -r -g snapotter -d /data/.home -s /sbin/nologin snapotter
# /app and /opt/venv are read-only at runtime -> owned by snapotter.
# /data and /tmp/workspace are written at runtime: make them group-0 (root group)
# owned and group-writable with the setgid bit so the app can still write when the
# container is launched under an arbitrary/foreign UID (Kubernetes runAsUser,
# OpenShift, TrueNAS), which always lands in the root (GID 0) supplementary group.
# The root entrypoint re-chowns these to snapotter for the default gosu path.
RUN chown -R snapotter:snapotter /app /opt/venv && \
    chmod -R a+rX /opt/venv && \
    chown -R snapotter:0 /data /tmp/workspace && \
    chmod -R g+rwX /data /tmp/workspace && \
    find /data /tmp/workspace -type d -exec chmod g+s {} +

# Entrypoint fixes volume permissions then drops to snapotter via gosu.
# entrypoint-lib.sh holds the writability helpers it sources at startup.
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/entrypoint-lib.sh /usr/local/bin/entrypoint-lib.sh
COPY docker/embedded-lib.sh /usr/local/bin/embedded-lib.sh
COPY docker/embedded/postgres-bootstrap.sh /usr/local/bin/embedded-postgres-bootstrap.sh
COPY docker/reseed-ai-venv.sh /usr/local/bin/reseed-ai-venv.sh
COPY docker/wait-for-postgres.mjs /app/docker/wait-for-postgres.mjs
# s6-overlay reads its service tree from /etc/s6-overlay/s6-rc.d (embedded mode)
COPY docker/s6/s6-rc.d /etc/s6-overlay/s6-rc.d
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/embedded-postgres-bootstrap.sh \
    /usr/local/bin/reseed-ai-venv.sh \
    && chmod +x /etc/s6-overlay/s6-rc.d/postgres/run /etc/s6-overlay/s6-rc.d/redis/run \
                /etc/s6-overlay/s6-rc.d/snapotter/run /etc/s6-overlay/s6-rc.d/snapotter/finish \
                /etc/s6-overlay/s6-rc.d/postgres-init/up /etc/s6-overlay/s6-rc.d/postgres-ready/up \
                /etc/s6-overlay/s6-rc.d/redis-ready/up

WORKDIR /app/apps/api

EXPOSE 1349

# An AI worker (SNAPOTTER_ROLE=ai-worker or a remote_server.py command, #6352)
# serves remote_server.py instead of the API. The entrypoint records the mode and
# bound port in AI_WORKER_STATE_FILE so the probe follows the command's --port
# flag; without a record (a non-root container that could not write /run) it
# falls back to the environment variables.
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
    CMD . /usr/local/bin/embedded-lib.sh && \
        curl -sf --max-time 5 "$(ai_worker_healthcheck_url)" || exit 1

# entrypoint.sh runs as PID 1 and re-execs the right init: `tini` for external
# mode (zombie reaping + signal forwarding for the gosu-dropped app, same end
# state as before), or s6-overlay's /init as PID 1 for embedded mode (which
# s6-overlay-suexec requires).
ENTRYPOINT ["entrypoint.sh"]
CMD ["node", "--conditions=snapotter-prod", "--enable-source-maps", "--import", "./dist/tracing.js", "--import", "./dist/instrument.js", "dist/index.js"]
