#!/bin/sh
set -e

# Reseed /data/ai/venv from the image's baked /opt/venv (base packages only:
# numpy, Pillow, opencv). A raw venv copy is not relocatable -- console
# scripts and pyvenv.cfg keep the source path -- so rewrite_venv_paths (from
# entrypoint-lib.sh) patches those after the copy.
#
# Used from two places: entrypoint.sh calls this on first boot / when the
# base venv's stamp changed, and the "Reset AI Environment" admin route
# (apps/api/src/lib/feature-status.ts resetAiEnvironment()) calls this after
# wiping /data/ai/venv, so existing installs stuck with a stale/conflicting
# venv (uninstall alone only removes model weights, never the shared
# site-packages) have a real, working venv to reinstall bundles into
# afterward instead of an empty directory with no python3 binary.
# shellcheck source=docker/entrypoint-lib.sh
. /usr/local/bin/entrypoint-lib.sh

AI_VENV="/data/ai/venv"
AI_VENV_TMP="/data/ai/venv.bootstrapping"

if [ ! -d "/opt/venv" ]; then
  echo "reseed-ai-venv: no base venv at /opt/venv to seed from" >&2
  exit 1
fi

mkdir -p /data/ai/models /data/ai/pip-cache
reseed_venv_tree "/opt/venv" "$AI_VENV" "$AI_VENV_TMP"
echo "AI venv seeded at $AI_VENV"
