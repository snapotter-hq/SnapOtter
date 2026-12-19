#!/bin/sh
# Fetches the vfkit and gvproxy releases the macOS backend was tested with
# (spike A2), checks their sha256, keeps only the arm64 slice, and signs them
# ad hoc with the virtualization entitlement so they also run outside the app
# bundle (vmctl, Task 13). Tauri signs them again when it bundles the app.
# The pins match docker/desktop/vm/smoke-vm.sh on the runtime branch.
# When a pin changes, regenerate src-tauri/licenses/<bin>-THIRD-PARTY-NOTICES
# with scripts/go-notices.py.
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
OUT=$HERE/src-tauri/binaries
ENTITLEMENTS=$HERE/src-tauri/macos/Entitlements.plist
VFKIT_URL=https://github.com/crc-org/vfkit/releases/download/v0.6.4/vfkit
VFKIT_SHA256=0ed83fc8ca7aa708598835480dba1362406aa7cd1dab3b27464eb76327d9652d
GVPROXY_URL=https://github.com/containers/gvisor-tap-vsock/releases/download/v0.9.0/gvproxy-darwin
GVPROXY_SHA256=e2a6825ba789fe588828b418c09aaf16525dec6d8cb2d16c94e72535dd4606be

fetch() {
  url=$1 sha=$2 dest=$3
  tmp=$dest.download
  curl -fsSL --retry 3 -o "$tmp" "$url"
  printf '%s  %s\n' "$sha" "$tmp" | shasum -a 256 -c - > /dev/null
  lipo "$tmp" -thin arm64 -output "$dest"
  rm -f "$tmp"
  chmod 0755 "$dest"
  codesign --force --sign - --options runtime --entitlements "$ENTITLEMENTS" "$dest"
}

mkdir -p "$OUT"
fetch "$VFKIT_URL" "$VFKIT_SHA256" "$OUT/vfkit-aarch64-apple-darwin"
fetch "$GVPROXY_URL" "$GVPROXY_SHA256" "$OUT/gvproxy-aarch64-apple-darwin"
"$OUT/vfkit-aarch64-apple-darwin" --version
"$OUT/gvproxy-aarch64-apple-darwin" -version
