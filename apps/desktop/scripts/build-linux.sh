#!/usr/bin/env bash
# Builds the Linux .deb and AppImage into apps/desktop/dist-linux/.
#   build-linux.sh           release-shaped, no test hooks
#   build-linux.sh --fleet   with the fleet-test feature (plan §1.5)
# SNAPOTTER_DESKTOP_SYMBOLS=1 also leaves the debug symbols in apps/desktop/symbols/.
# Run on Ubuntu 22.04 (glibc 2.35) with the Tauri Linux build deps; set
# BWRAP_SOURCE to the bwrap from build-bwrap-compatible.sh.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/../.." && pwd)
features=()
config=()
suffix=""
fleet_config=""
if [ "${1:-}" = "--fleet" ]; then
  features=(--features fleet-test)
  suffix="-fleet"
  # A fleet build may point the updater at a local http fixture; tied to the
  # fleet-test feature, never to a release build.
  fleet_config=$(mktemp)
  printf '%s\n' '{"plugins":{"updater":{"dangerousInsecureTransportProtocol":true}}}' > "$fleet_config"
  config=(--config "$fleet_config")
fi
"$here/scripts/stage-bwrap.sh"
# Only GStreamer core, -base and -good plugins go into the AppImage, whatever
# else the build host has installed (release blocker: no -bad, -ugly, libav,
# x264, x265, openh264 or faad).
gst_plugins=$(mktemp -d)
trap 'rm -rf "$gst_plugins" "$gst_plugins.symbols.json" ${fleet_config:+"$fleet_config"}' EXIT
"$here/scripts/stage-gstreamer-plugins.sh" "$gst_plugins"
export GSTREAMER_PLUGINS_DIR=$gst_plugins
(cd "$repo" && pnpm --filter @snapotter/desktop build)
target=${CARGO_TARGET_DIR:-$here/src-tauri/target}
if [ "${SNAPOTTER_DESKTOP_SYMBOLS:-}" = 1 ]; then
  # Cargo would strip the line tables, so symbols.sh takes them out and strips
  # the binary itself, before Tauri bundles it. The crash handler walks frame
  # pointers, which x86_64 code leaves out unless asked.
  export CARGO_PROFILE_RELEASE_DEBUG=line-tables-only CARGO_PROFILE_RELEASE_STRIP=none
  flags=${CARGO_ENCODED_RUSTFLAGS:+$CARGO_ENCODED_RUSTFLAGS$'\x1f'}
  export CARGO_ENCODED_RUSTFLAGS="$flags-Cforce-frame-pointers=yes"
  symbols_config="$gst_plugins.symbols.json"
  node -e 'console.log(JSON.stringify({build:{beforeBundleCommand:`bash "${process.argv[1]}" split "${process.argv[2]}"`}}))' \
    "$here/scripts/symbols.sh" "$target/release/snapotter" > "$symbols_config"
  config+=(--config "$symbols_config")
fi
(cd "$here" && pnpm tauri build --bundles deb,appimage --config src-tauri/tauri.release.conf.json "${features[@]}" ${config[@]+"${config[@]}"})
version=$(node -p "require('$here/src-tauri/tauri.conf.json').version")
deb=$(ls -t "$target"/release/bundle/deb/*_"$version"_amd64.deb | head -n 1)
appimage=$(ls -t "$target"/release/bundle/appimage/*_"$version"_amd64.AppImage | head -n 1)
# The static type2 runtime needs only fusermount3 (A4). If the bundler ever
# falls back to the classic runtime, users would need libfuse2: fail instead.
if [ "$(readelf -lW "$appimage" | grep -c INTERP || true)" != 0 ]; then
  echo "build-linux: the AppImage embeds a dynamically linked runtime" >&2
  exit 1
fi
"$here/scripts/check-gstreamer-plugins.sh" "$appimage" "$gst_plugins"
out="$here/dist-linux"
mkdir -p "$out"
deb_out="$out/snapotter_${version}${suffix}_amd64.deb"
app_out="$out/SnapOtter-${version}${suffix}.AppImage"
cp "$deb" "$deb_out"
# apt-repo.sh and the docs name the package snapotter (#6617).
pkg=$(dpkg-deb -f "$deb_out" Package)
[ "$pkg" = snapotter ] || { echo "build-linux: the .deb is package '$pkg', not snapotter" >&2; exit 1; }
cp "$appimage" "$app_out"
chmod 0755 "$app_out"
if [ "${SNAPOTTER_DESKTOP_SYMBOLS:-}" = 1 ]; then
  unpacked=$(mktemp -d)
  dpkg-deb -x "$deb_out" "$unpacked"
  "$here/scripts/symbols.sh" check "$unpacked/usr/bin/snapotter"
  rm -rf "$unpacked"
fi
if [ -z "$suffix" ]; then
  "$here/scripts/check-release-binary.sh" "$deb_out"
  "$here/scripts/check-release-binary.sh" "$app_out"
  "$here/scripts/check-linux-glibc.sh" "$deb_out" "$app_out"
fi
(cd "$out" && sha256sum "$(basename "$deb_out")" "$(basename "$app_out")" > "SHA256SUMS${suffix}")
ls -l "$out"
