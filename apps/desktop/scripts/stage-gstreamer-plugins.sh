#!/usr/bin/env bash
# Stages the GStreamer plugins the AppImage may bundle: the ones built from
# gstreamer1.0 (core elements), gst-plugins-base1.0 and gst-plugins-good1.0.
# linuxdeploy's gstreamer plugin otherwise copies every plugin on the build
# host, which pulls in GPL and patent-encumbered ones (-bad, -ugly, libav,
# x264, x265, openh264, faad). build-linux.sh points GSTREAMER_PLUGINS_DIR
# here, and check-gstreamer-plugins.sh checks the finished AppImage.
#   stage-gstreamer-plugins.sh <out dir>
# Debian or Ubuntu only: it asks dpkg which source package built each plugin.
set -euo pipefail
out=${1:?usage: stage-gstreamer-plugins.sh <out dir>}
plugin_dir=/usr/lib/$(dpkg-architecture -qDEB_HOST_MULTIARCH)/gstreamer-1.0
allowed_sources=" gstreamer1.0 gst-plugins-base1.0 gst-plugins-good1.0 "

rm -rf "$out"
mkdir -p "$out"
# ${source:Package} can carry a version in parentheses when it differs from
# the binary package's, so keep only the first word.
while read -r pkg source _; do
  case $allowed_sources in *" $source "*) ;; *) continue ;; esac
  while IFS= read -r file; do
    case $file in "$plugin_dir"/*.so) cp -L "$file" "$out/" ;; esac
  done < <(dpkg -L "$pkg")
done < <(dpkg-query -W -f='${db:Status-Status} ${binary:Package} ${source:Package}\n' | awk '$1 == "installed" { print $2, $3 }')

count=$(find "$out" -name '*.so' | wc -l)
[ "$count" -gt 0 ] || { echo "stage-gstreamer-plugins: no base or good plugins under $plugin_dir" >&2; exit 1; }
for must in libgstcoreelements.so libgstplayback.so libgstautodetect.so; do
  [ -f "$out/$must" ] || { echo "stage-gstreamer-plugins: $must is missing (install gstreamer1.0-plugins-base and -good)" >&2; exit 1; }
done
echo "staged $count GStreamer plugins (core, base, good) in $out"
