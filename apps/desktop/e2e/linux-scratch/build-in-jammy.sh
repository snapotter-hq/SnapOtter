#!/usr/bin/env bash
# Release-shaped packages on a 24.04 runner, built inside ubuntu:22.04 (glibc 2.35).
set -euxo pipefail
if [ "${1:-}" != inside ]; then
  mkdir -p ~/.cargo ~/.rustup
  exec docker run --rm -v "$PWD:$PWD" -w "$PWD" -v "$HOME/.cargo:/root/.cargo" -v "$HOME/.rustup:/root/.rustup" \
    -v "$(dirname "$(dirname "$(readlink -f "$(command -v node)")")"):/opt/node:ro" -v "$PNPM_HOME:$PNPM_HOME:ro" -v "$HOME:$HOME" \
    -e "PATH=/root/.cargo/bin:$PNPM_HOME:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    -e APPIMAGE_EXTRACT_AND_RUN=1 -e FLEET -e CI=true ubuntu:22.04 bash "$0" inside
fi
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf gstreamer1.0-plugins-base gstreamer1.0-plugins-good meson ninja-build libcap-dev libselinux1-dev git xz-utils unzip desktop-file-utils xdg-utils pkg-config >/dev/null
git config --global --add safe.directory '*'
(cd apps/desktop/src-tauri && rustup toolchain install)
bash apps/desktop/scripts/build-bwrap-compatible.sh /tmp/bwrap
if [ -n "${FLEET:-}" ]; then
  # Two test builds, one patch version apart, for the update tests.
  export BWRAP_SOURCE=/tmp/bwrap; mkdir -p fleet-out
  bash apps/desktop/scripts/build-linux.sh --fleet; mv apps/desktop/dist-linux/*-fleet* fleet-out/
  sed -i 's/"version": "2.4.0"/"version": "2.4.1"/' apps/desktop/src-tauri/tauri.conf.json
  bash apps/desktop/scripts/build-linux.sh --fleet; mv apps/desktop/dist-linux/*2.4.1-fleet* fleet-out/
  ls -l fleet-out; exit
fi
SNAPOTTER_RELEASE_BUILD=1 BWRAP_SOURCE=/tmp/bwrap bash apps/desktop/scripts/build-linux.sh
