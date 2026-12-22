#!/usr/bin/env bash
# Builds a checkout of the desktop app as an older version with the fleet-test
# hooks, for the update gate. It can be pointed at a test feed and never
# leaves the machine that built it.
#   build-old.sh <checkout> <version> <out dir>
# Writes old.deb and old.AppImage, old.dmg, or old.exe. Changes the version in
# the checkout's tauri.conf.json, which is what the updater compares.
set -euo pipefail
repo=$(cd "$1" && pwd)
version=$2
mkdir -p "$3"
out=$(cd "$3" && pwd)
app=$repo/apps/desktop
node -e '
  const fs = require("fs");
  const [file, version] = process.argv.slice(1);
  const conf = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...conf, version }, null, 2) + "\n");
' "$app/src-tauri/tauri.conf.json" "$version"
unset SNAPOTTER_RELEASE_BUILD
case $(uname -s) in
  Linux)
    bash "$app/scripts/build-linux.sh" --fleet
    cp "$app/dist-linux/snapotter_$version-fleet_amd64.deb" "$out/old.deb"
    cp "$app/dist-linux/SnapOtter-$version-fleet.AppImage" "$out/old.AppImage"
    ;;
  Darwin)
    bash "$app/scripts/build-macos.sh" --fleet "$out"
    mv "$out/SnapOtter-$version-fleet.dmg" "$out/old.dmg"
    ;;
  MINGW* | MSYS*)
    # The launcher is a Docker export this runner can't make, and the updater
    # never opens it.
    launcher=$app/wsl-launcher/dist/launcher-rootfs.tar
    [ -f "$launcher" ] || { mkdir -p "$(dirname "$launcher")" && tar -cf "$launcher" -T /dev/null; }
    # Lets the test build's updater use the local http feed.
    echo '{"plugins":{"updater":{"dangerousInsecureTransportProtocol":true}}}' > "$out/http.json"
    (cd "$app" && pnpm --filter @snapotter/desktop build && pnpm tauri build --bundles nsis \
      --features fleet-test --config src-tauri/tauri.release.conf.json --config "$(cygpath -m "$out/http.json")")
    cp "$app"/src-tauri/target/release/bundle/nsis/*_"$version"_x64-setup.exe "$out/old.exe"
    ;;
  *) echo "build-old: no desktop app for $(uname -s)" >&2; exit 1 ;;
esac
ls -l "$out"
