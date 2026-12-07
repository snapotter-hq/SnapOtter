#!/usr/bin/env bash
# Installs the ImageMagick EXR coder and the libx265 runtime that the base
# images leave out. CI (through .github/actions/imagemagick-exr) and both Docker
# images call this, so the package names, the fallback order and the bounded
# install live in one place (#4191, #4777).
#
# Usage: install-image-codecs.sh <exr|x265|all>
#
# Run after the apt index has been refreshed: every probe reads that index, so
# apt-cache show returns nothing if the update never ran. Each install is
# bounded so a degraded mirror cannot hang the caller until its own ceiling
# (#4132, #4134). Missing EXR support fails the script; a missing libx265
# package is allowed to pass because h265 is optional (#4153).

set -euo pipefail

# apt-get needs root, but the Docker builds already are root and do not ship
# sudo. The CI runner user is unprivileged and has sudo.
install_package() {
  if [ "$(id -u)" -eq 0 ]; then
    timeout -k 30 300 apt-get install -y --no-install-recommends "$1"
  else
    sudo timeout -k 30 300 apt-get install -y --no-install-recommends "$1"
  fi
}

install_exr() {
  local candidate package="" formats
  # The package name follows the ImageMagick major the base image carries, so
  # both the 7 and 6 names are probed, newest first.
  for candidate in libmagickcore-6.q16-7-extra libmagickcore-6.q16-6-extra; do
    if apt-cache show "$candidate" >/dev/null 2>&1; then
      package="$candidate"
      break
    fi
  done
  if [ -z "$package" ]; then
    echo "No supported ImageMagick EXR coder package found" >&2
    exit 1
  fi
  install_package "$package"
  # Capture the list first. Piping convert into grep -q lets grep exit on the
  # match while convert is still writing, and pipefail then reports the
  # producer's SIGPIPE (141) as a probe failure (#5697).
  formats="$(convert -list format)"
  grep -Eq '^[[:space:]]*EXR([*[:space:]]|$)' <<<"$formats"
}

install_x265() {
  local candidate
  # Missing both packages is not an error: the images run without h265 when the
  # distro does not carry it, as before.
  for candidate in libx265-199 libx265-209; do
    if apt-cache show "$candidate" >/dev/null 2>&1; then
      install_package "$candidate"
      return 0
    fi
  done
}

case "${1:-}" in
  exr) install_exr ;;
  x265) install_x265 ;;
  all)
    install_exr
    install_x265
    ;;
  *)
    echo "usage: install-image-codecs.sh <exr|x265|all>" >&2
    exit 2
    ;;
esac
