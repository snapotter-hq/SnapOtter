#!/usr/bin/env bash
# Signs the built SnapOtter.app inside out, puts it back into the .dmg that
# build-macos.sh made (keeping Tauri's Finder layout, or writing one when a CI build skipped it), signs the .dmg, and
# makes the updater's .app.tar.gz (spec 3.3).
#   macos-release-sign.sh <SnapOtter.app> <built .dmg> <out dir>
#
# APPLE_SIGNING_IDENTITY picks the certificate. Unset or "-" signs ad hoc, a
# dry run that proves the order and the entitlements but can't pass
# Gatekeeper. SIGNING_KEYCHAIN (macos-signing-keychain.sh) narrows the lookup.
# Notarization runs only with a real identity and all of APPLE_API_KEY_ID,
# APPLE_API_ISSUER and APPLE_API_KEY_P8 (base64 of the App Store Connect .p8);
# otherwise it is skipped with a log line. Nothing secret reaches argv: the .p8
# is written to a mode-600 file that is removed on exit.
#
# Order matters. A bundle's signature seals the code inside it, so every
# nested Mach-O and bundle is signed first, deepest path first, and the app
# last. vfkit calls Virtualization.framework and needs
# com.apple.security.virtualization; every binary gets the hardened runtime.
set -euo pipefail
APP_IN=$(cd "$(dirname "${1:?usage: macos-release-sign.sh <app> <dmg> <out dir>}")" && pwd)/$(basename "$1")
DMG_IN=${2:?usage: macos-release-sign.sh <app> <dmg> <out dir>}
OUT=${3:?usage: macos-release-sign.sh <app> <dmg> <out dir>}
HERE=$(cd "$(dirname "$0")/.." && pwd)
ENTITLEMENTS=$HERE/src-tauri/macos/Entitlements.plist
IDENTITY=${APPLE_SIGNING_IDENTITY:--}
[ -d "$APP_IN/Contents/MacOS" ] || { echo "not an app bundle: $APP_IN" >&2; exit 1; }
[ -f "$DMG_IN" ] || { echo "no dmg at $DMG_IN" >&2; exit 1; }

WORK=$(mktemp -d)
MNT=""
cleanup() {
  [ -n "$MNT" ] && hdiutil detach -force "$MNT" > /dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

sign_args=(--force --options runtime --sign "$IDENTITY")
if [ "$IDENTITY" = - ]; then
  echo "macos-release-sign: ad hoc signing (no APPLE_SIGNING_IDENTITY); the result won't pass Gatekeeper"
  sign_args+=(--timestamp=none)
else
  sign_args+=(--timestamp)
fi
[ -n "${SIGNING_KEYCHAIN:-}" ] && sign_args+=(--keychain "$SIGNING_KEYCHAIN")

notarize=0
if [ "$IDENTITY" != - ] && [ -n "${APPLE_API_KEY_ID:-}" ] && [ -n "${APPLE_API_ISSUER:-}" ] && [ -n "${APPLE_API_KEY_P8:-}" ]; then
  notarize=1
  (umask 077 && printf '%s' "$APPLE_API_KEY_P8" | base64 --decode > "$WORK/AuthKey.p8")
else
  echo "macos-release-sign: notarization skipped (needs a real identity plus APPLE_API_KEY_ID, APPLE_API_ISSUER and APPLE_API_KEY_P8)"
fi

notarize_file() {
  xcrun notarytool submit "$1" --key "$WORK/AuthKey.p8" --key-id "$APPLE_API_KEY_ID" \
    --issuer "$APPLE_API_ISSUER" --wait --timeout 45m
}

APP=$WORK/$(basename "$APP_IN")
ditto "$APP_IN" "$APP"
MAIN=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")
VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")

# Nested code, deepest first: Mach-O files (not the main executable, which the
# app's own signature covers) and nested bundles.
nested=$WORK/nested.txt
: > "$nested"
while IFS= read -r -d '' path; do
  [ "$path" = "$APP/Contents/MacOS/$MAIN" ] && continue
  case $path in
    *.app | *.framework | *.xpc | *.appex | *.bundle) [ -d "$path" ] && echo "$path" >> "$nested" ;;
    *) [ -f "$path" ] && [ ! -L "$path" ] && file -b "$path" | grep -q '^Mach-O' && echo "$path" >> "$nested" ;;
  esac
done < <(find "$APP/Contents" -mindepth 1 -print0)
awk -F/ '{ print NF "\t" $0 }' "$nested" | sort -t "$(printf '\t')" -k1,1nr -k2 | cut -f2- > "$WORK/order.txt"

echo "== signing inside out"
step=0
while IFS= read -r path; do
  step=$((step + 1))
  extra=()
  case $(basename "$path") in vfkit | gvproxy) extra=(--entitlements "$ENTITLEMENTS") ;; esac
  echo "$step. ${path#"$WORK"/}${extra[*]:+ (with entitlements)}"
  codesign "${sign_args[@]}" ${extra[@]+"${extra[@]}"} "$path"
done < "$WORK/order.txt"
step=$((step + 1))
echo "$step. $(basename "$APP") (with entitlements)"
codesign "${sign_args[@]}" --entitlements "$ENTITLEMENTS" "$APP"

echo "== checks"
codesign --verify --deep --strict --verbose=2 "$APP"
for bin in vfkit gvproxy; do
  f=$APP/Contents/MacOS/$bin
  case $(codesign -d --entitlements - "$f" 2> /dev/null) in *com.apple.security.virtualization*) ;; *) echo "$bin lacks the virtualization entitlement" >&2; exit 1 ;; esac
  case $(codesign -dv "$f" 2>&1) in *flags=*runtime*) ;; *) echo "$bin lacks the hardened runtime" >&2; exit 1 ;; esac
done
# -dvv, not -dv: the Authority and Timestamp lines only print at the second v.
SIG=$(codesign -dvv "$APP" 2>&1)
case $SIG in *flags=*runtime*) ;; *) echo "the app lacks the hardened runtime" >&2; exit 1 ;; esac
if [ "$IDENTITY" != - ]; then
  case $SIG in *"Authority=Developer ID Application"*) ;; *) echo "the app isn't signed with a Developer ID Application certificate" >&2; exit 1 ;; esac
  case $SIG in *"Timestamp="*) ;; *) echo "the app's signature has no secure timestamp" >&2; exit 1 ;; esac
fi

if [ "$notarize" = 1 ]; then
  echo "== notarizing the app"
  ditto -c -k --keepParent "$APP" "$WORK/app.zip"
  notarize_file "$WORK/app.zip"
  xcrun stapler staple "$APP"
  xcrun stapler validate "$APP"
fi

echo "== putting the signed app back into the dmg"
hdiutil convert "$DMG_IN" -format UDRW -o "$WORK/rw.dmg" > /dev/null
# Room for the new signatures and the staple ticket.
sectors=$(hdiutil resize -limits "$WORK/rw.dmg" | awk 'NR==1 { print $2 }')
hdiutil resize -sectors $((sectors + 131072)) "$WORK/rw.dmg" > /dev/null
MNT=$WORK/mnt
mkdir "$MNT"
hdiutil attach -nobrowse -noautoopen -mountpoint "$MNT" "$WORK/rw.dmg" > /dev/null
[ -d "$MNT/$(basename "$APP")" ] || { echo "the dmg has no $(basename "$APP")" >&2; exit 1; }
rm -rf "${MNT:?}/$(basename "$APP")"
ditto "$APP" "$MNT/$(basename "$APP")"
# A CI build skips Tauri's Finder scripting, so the dmg may have no layout.
# The pinned ds_store/mac_alias install keeps this free of Finder and of any
# Automation grant; an existing .DS_Store is kept.
python3 -m venv "$WORK/layout-venv"
"$WORK/layout-venv/bin/pip" install --quiet --require-hashes -r "$HERE/scripts/dmg-layout-requirements.txt"
"$WORK/layout-venv/bin/python" "$HERE/scripts/write-dmg-layout.py" "$MNT" "$(basename "$APP")"
[ -f "$MNT/.DS_Store" ] || { echo "the dmg has no Finder layout" >&2; exit 1; }
hdiutil detach "$MNT" > /dev/null
MNT=""
mkdir -p "$OUT"
DMG=$OUT/SnapOtter-$VERSION.dmg
rm -f "$DMG"
hdiutil convert "$WORK/rw.dmg" -format UDZO -imagekey zlib-level=9 -o "$DMG" > /dev/null
dmg_args=(--force --sign "$IDENTITY")
[ "$IDENTITY" = - ] && dmg_args+=(--timestamp=none) || dmg_args+=(--timestamp)
[ -n "${SIGNING_KEYCHAIN:-}" ] && dmg_args+=(--keychain "$SIGNING_KEYCHAIN")
codesign "${dmg_args[@]}" "$DMG"
codesign --verify --strict --verbose=2 "$DMG"

if [ "$notarize" = 1 ]; then
  echo "== notarizing the dmg"
  notarize_file "$DMG"
  xcrun stapler staple "$DMG"
  xcrun stapler validate "$DMG"
  case $(spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG" 2>&1) in
    *"source=Notarized Developer ID"*) ;;
    *) echo "Gatekeeper doesn't accept the dmg as notarized" >&2; exit 1 ;;
  esac
  case $(spctl --assess --type execute --verbose=2 "$APP" 2>&1) in
    *"source=Notarized Developer ID"*) ;;
    *) echo "Gatekeeper doesn't accept the app as notarized" >&2; exit 1 ;;
  esac
fi

# The updater's bundle: the signed (and stapled, when notarized) app at the
# root of a gzipped tar, as tauri-plugin-updater unpacks it.
UPDATER=$OUT/SnapOtter_${VERSION}_aarch64.app.tar.gz
COPYFILE_DISABLE=1 tar -C "$WORK" -czf "$UPDATER" "$(basename "$APP")"

echo "== signed $DMG and $UPDATER (identity: $IDENTITY, notarized: $([ "$notarize" = 1 ] && echo yes || echo no))"
shasum -a 256 "$DMG" "$UPDATER"
