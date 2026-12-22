#!/usr/bin/env bash
# Builds the macOS .dmg and checks what Gatekeeper and Virtualization.framework
# will check. Ad hoc signed unless RELEASE=1 (which needs APPLE_SIGNING_IDENTITY;
# notarization is Task O2's macos-release-sign.sh). --fleet adds Plan 3's
# fleet-test feature for the acceptance runs; a release build refuses it.
#   build-macos.sh [--fleet] [out dir]
# SNAPOTTER_DESKTOP_SYMBOLS=1 also leaves the debug symbols in apps/desktop/symbols/.
# Laying out the DMG window drives Finder over AppleScript, which needs the
# calling terminal's Automation grant for Finder; without it the bundler fails
# with "AppleEvent timed out (-1712)". CI=true skips the layout; macos-release-sign.sh writes it afterwards (write-dmg-layout.py).
# macOS ships bash 3.2, so this avoids empty-array expansions under set -u.
# Checks match on captured output: piping codesign into grep -q under
# pipefail fails whenever grep exits before codesign finishes writing.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
FLEET=0
if [ "${1:-}" = --fleet ]; then
  FLEET=1
  shift
fi
OUT=${1:-$HERE/dist-macos}
TARGET_DIR=${CARGO_TARGET_DIR:-$HERE/src-tauri/target}
cd "$HERE"
[ "$(uname -m)" = arm64 ] || { echo "build on Apple Silicon" >&2; exit 1; }
# A stale vmctl from a direct cargo build must not be picked up by the bundler.
# The vmctl-cli feature is never enabled below, so only the three expected
# binaries exist for a fresh build (checked after bundling too).
rm -f "$TARGET_DIR/aarch64-apple-darwin/release/vmctl" "$TARGET_DIR/aarch64-apple-darwin/release/vmctl.d"
sh scripts/fetch-macos-sidecars.sh
if [ "${SNAPOTTER_DESKTOP_SYMBOLS:-}" = 1 ]; then
  # rustc writes the dSYM, then strips the binary as Cargo.toml says.
  export CARGO_PROFILE_RELEASE_DEBUG=line-tables-only CARGO_PROFILE_RELEASE_SPLIT_DEBUGINFO=packed
fi
STAMP=$(mktemp)
if [ "${RELEASE:-0}" = 1 ]; then
  [ "$FLEET" = 0 ] || { echo "a release build can't carry fleet-test" >&2; exit 1; }
  [ -n "${APPLE_SIGNING_IDENTITY:-}" ] || { echo "RELEASE=1 needs APPLE_SIGNING_IDENTITY" >&2; exit 1; }
  SNAPOTTER_RELEASE_BUILD=1 pnpm tauri build --target aarch64-apple-darwin --bundles app,dmg --config src-tauri/tauri.release.conf.json
else
  unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_API_KEY APPLE_API_ISSUER
  if [ "$FLEET" = 1 ]; then
    # A fleet build may point the updater at a local http fixture; tied to the
    # fleet-test feature, never to a release build.
    printf '%s\n' '{"plugins":{"updater":{"dangerousInsecureTransportProtocol":true}}}' > "$STAMP"
    pnpm tauri build --target aarch64-apple-darwin --bundles app,dmg --features fleet-test --config src-tauri/tauri.release.conf.json --config "$STAMP"
  else
    pnpm tauri build --target aarch64-apple-darwin --bundles app,dmg --config src-tauri/tauri.release.conf.json
  fi
fi
BUNDLE=$TARGET_DIR/aarch64-apple-darwin/release/bundle
DMG=$(find "$BUNDLE/dmg" -maxdepth 1 -name '*.dmg' -newer "$STAMP" | head -n 1)
APP=$(find "$BUNDLE/macos" -maxdepth 1 -name '*.app' -newer "$STAMP" | head -n 1)
rm -f "$STAMP"
[ -n "$DMG" ] && [ -n "$APP" ] || { echo "no fresh .dmg or .app under $BUNDLE" >&2; exit 1; }

echo "== checks"
for f in "$APP"/Contents/MacOS/*; do
  [ -e "$f" ] || continue
  case $(basename "$f") in
    snapotter-desktop | vfkit | gvproxy) ;;
    *)
      echo "unexpected binary in the app bundle: $(basename "$f")" >&2
      exit 1
      ;;
  esac
done
for bin in snapotter-desktop vfkit gvproxy; do
  [ -f "$APP/Contents/MacOS/$bin" ] || { echo "$bin is missing from the app bundle" >&2; exit 1; }
done
[ ! -e "$APP/Contents/MacOS/vmctl" ] || { echo "the fleet-test vmctl CLI must not be bundled" >&2; exit 1; }
codesign --verify --deep --strict "$APP"
for bin in vfkit gvproxy; do
  f=$APP/Contents/MacOS/$bin
  [ "$(lipo -archs "$f")" = arm64 ] || { echo "$bin isn't arm64-only" >&2; exit 1; }
  case $(codesign -d --entitlements - "$f" 2> /dev/null) in *com.apple.security.virtualization*) ;; *) echo "$bin lacks the virtualization entitlement" >&2; exit 1 ;; esac
  case $(codesign -dv "$f" 2>&1) in *flags=*runtime*) ;; *) echo "$bin lacks the hardened runtime" >&2; exit 1 ;; esac
done
for bin in vfkit gvproxy; do
  ls "$APP/Contents/Resources/licenses/$bin-LICENSE" > /dev/null
  # The Go modules' notices (yaml.v3 NOTICE, mongo-driver THIRD-PARTY-NOTICES),
  # from scripts/go-notices.py.
  [ -s "$APP/Contents/Resources/licenses/$bin-THIRD-PARTY-NOTICES" ] || { echo "$bin's third-party notices are missing" >&2; exit 1; }
done
MAIN=$APP/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
if [ "${SNAPOTTER_DESKTOP_SYMBOLS:-}" = 1 ]; then
  bash scripts/symbols.sh collect "$TARGET_DIR/aarch64-apple-darwin/release/snapotter-desktop"
  bash scripts/symbols.sh check "$MAIN"
fi
if [ "$FLEET" = 1 ]; then
  # /usr/bin/grep: the interactive grep here may skip binary files.
  LC_ALL=C /usr/bin/grep -aq snapotter-fleet-test-build "$MAIN" || { echo "a --fleet build lacks the fleet-test marker" >&2; exit 1; }
else
  bash scripts/check-release-binary.sh "$MAIN"
fi
MIN=$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist")
VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")
SIG=$(codesign -dv "$APP" 2>&1)
if [ "${RELEASE:-0}" = 1 ]; then
  case $SIG in *"Authority=Developer ID Application"*) ;; *) echo "not signed with Developer ID" >&2; exit 1 ;; esac
else
  case $SIG in *Signature=adhoc*) ;; *) echo "a test build should be ad hoc" >&2; exit 1 ;; esac
fi
MNT=$(mktemp -d)
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" > /dev/null
detach() { hdiutil detach "$MNT" > /dev/null; rmdir "$MNT"; }
if [ ! -s "$MNT/.background/dmg-background.tiff" ] || [ ! -d "$MNT/$(basename "$APP")" ]; then
  echo "the DMG lacks the backdrop or the app" >&2
  detach
  exit 1
fi
# With CI=true Tauri passes --skip-jenkins, so Finder never writes the window
# layout and the backdrop file sits unused; macos-release-sign.sh adds it.
# Elsewhere the layout must be there.
if [ "${CI:-}" != true ] && [ ! -f "$MNT/.DS_Store" ]; then
  echo "the DMG has no Finder layout, so its backdrop won't show" >&2
  detach
  exit 1
fi
if [ ! -L "$MNT/Applications" ]; then
  echo "the DMG has no Applications link" >&2
  detach
  exit 1
fi
detach

mkdir -p "$OUT"
NAME=SnapOtter-$VERSION.dmg
[ "$FLEET" = 1 ] && NAME=SnapOtter-$VERSION-fleet.dmg
cp "$DMG" "$OUT/$NAME"
echo "== built $OUT/$NAME"
echo "minimum macOS $MIN, $(stat -f %z "$OUT/$NAME") bytes, sha256 $(shasum -a 256 "$OUT/$NAME" | cut -d' ' -f1)"
