#!/usr/bin/env bash
# ROOT ONLY. The acceptance steps that need root, kept apart from
# run-acceptance.sh so whoever holds the sudo password runs them. This script
# never calls sudo or prompts: it refuses to run unless it already is root,
# and apt runs non-interactively. Run it as one of:
#   ssh -t ubuntu_gpu 'sudo bash <this> <step> [args]'      (sudo asks on the tty)
#   ssh ubuntu_gpu 'sudo -S -p "" bash <this> <step> [args]' (password on stdin)
# Never put the password in argv.
#
# steps:
#   apt-deps          webkit2gtk-driver (matching libwebkit2gtk-4.1-0), Xvfb, xdotool, x11-utils, ImageMagick
#   install-deb FILE  installs the .deb, then reports its bwrap and AppArmor profile
#   remove-deb        removes the package (user data stays), then reports what's left
#   status            package, helper and loaded profiles
set -euo pipefail
PACKAGE=snap-otter
export DEBIAN_FRONTEND=noninteractive

if [ "$(id -u)" != 0 ]; then
  echo "root-steps.sh: run as root (see the header); nothing was done" >&2
  exit 1
fi

profile_loaded() { grep -c "^$1 " /sys/kernel/security/apparmor/profiles || true; }
yes_no() { if [ -e "$1" ]; then echo yes; else echo no; fi; }

case "${1:?step: apt-deps | install-deb FILE | remove-deb | status}" in
  apt-deps)
    webkit=$(dpkg-query -W -f '${Version}' libwebkit2gtk-4.1-0)
    apt-get install -y --no-install-recommends "webkit2gtk-driver=$webkit" xvfb xdotool x11-utils imagemagick dbus-daemon
    echo "webkit2gtk-driver: $(dpkg-query -W -f '${Version}' webkit2gtk-driver) (libwebkit2gtk-4.1-0 $webkit)"
    ;;
  install-deb)
    deb=$(realpath "${2:?the .deb file}")
    apt-get install -y "$deb"
    echo "package: $(dpkg-query -W -f '${Package} ${Version} ${Status}' "$PACKAGE")"
    echo "bwrap: $(stat -c '%U:%G %a' /usr/lib/snapotter/bwrap)"
    echo "profile snapotter-bwrap loaded: $(profile_loaded snapotter-bwrap)"
    ;;
  remove-deb)
    apt-get remove -y "$PACKAGE"
    echo "binary left: $(yes_no /usr/bin/snapotter)"
    echo "bwrap left: $(yes_no /usr/lib/snapotter/bwrap)"
    echo "profile file left: $(yes_no /etc/apparmor.d/snapotter-bwrap)"
    echo "profile snapotter-bwrap loaded: $(profile_loaded snapotter-bwrap)"
    ;;
  status)
    echo "deb: $(dpkg-query -W -f '${Status} ${Version}' "$PACKAGE" 2>/dev/null || echo absent)"
    echo "helper bwrap: $([ -e /usr/local/lib/snapotter/bwrap ] && echo present || echo absent)"
    grep snapotter /sys/kernel/security/apparmor/profiles || echo "no snapotter profiles"
    ;;
  *)
    echo "unknown step $1" >&2
    exit 2
    ;;
esac
