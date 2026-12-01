#!/usr/bin/env bash
# Fails when an AppImage bundles a GStreamer plugin outside the staged set
# (stage-gstreamer-plugins.sh), or any of the GPL and patent-encumbered ones
# by name. The second list is a backstop in case a staged set is ever wrong.
#   check-gstreamer-plugins.sh <AppImage> <staged plugin dir>
set -euo pipefail
appimage=$(realpath "${1:?usage: check-gstreamer-plugins.sh <AppImage> <staged dir>}")
staged=$(realpath "${2:?usage: check-gstreamer-plugins.sh <AppImage> <staged dir>}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The static type2 runtime extracts without FUSE.
(cd "$work" && "$appimage" --appimage-extract 'usr/lib/gstreamer-1.0/*' > /dev/null)
bundled=$work/squashfs-root/usr/lib/gstreamer-1.0
[ -d "$bundled" ] || { echo "check-gstreamer-plugins: the AppImage has no usr/lib/gstreamer-1.0" >&2; exit 1; }

bad=0
count=0
for plugin in "$bundled"/*.so; do
  [ -e "$plugin" ] || continue
  name=$(basename "$plugin")
  count=$((count + 1))
  case $name in
    *libav* | *x264* | *x265* | *openh264* | *faad* | *fdkaac* | *bad* | *ugly* | *mpeg2dec* | *a52dec* | *dvdread* | *sid*)
      echo "check-gstreamer-plugins: $name is GPL or patent-encumbered" >&2
      bad=1
      continue
      ;;
  esac
  [ -f "$staged/$name" ] || { echo "check-gstreamer-plugins: $name isn't from gstreamer, -base or -good" >&2; bad=1; }
done
[ "$count" -gt 0 ] || { echo "check-gstreamer-plugins: the AppImage bundles no GStreamer plugins" >&2; exit 1; }
[ "$bad" = 0 ] || exit 1
echo "AppImage GStreamer plugins: $count, all from gstreamer, -base or -good"
