#!/usr/bin/env bash
# Browser binaries come from Playwright's CDN (usually a cache hit); only
# install-deps talks to apt. Splitting them keeps a degraded apt mirror
# (#876) from wasting the browser download. Mirror degradation is
# per-connection and apt resumes partial downloads, so several bounded
# attempts re-roll the connection while keeping the bytes already fetched.
set -euo pipefail

read -r -a browsers <<< "$BROWSERS"

pnpm playwright install "${browsers[@]}"

if [ "$(uname -s)" != "Linux" ]; then
  exit 0
fi

# The self-hosted fleet runners (#4965) have the browsers' system libraries
# preinstalled and no passwordless sudo for install-deps.
if [ "${RUNNER_ENVIRONMENT:-}" = "self-hosted" ]; then
  exit 0
fi

# The Ubuntu runner image configures packages.microsoft.com, which
# intermittently answers 403 and makes `apt-get update` fail before
# playwright's package list resolves (#6001). The browser libraries live in
# the Ubuntu archive, so drop that source for this step.
_apt_sources="${APT_SOURCES_DIR:-/etc/apt}"
for _source in "$_apt_sources/sources.list" "$_apt_sources"/sources.list.d/*; do
  if [ -f "$_source" ] && grep -q "packages.microsoft.com" "$_source" 2>/dev/null; then
    sudo rm -f "$_source"
  fi
done

attempts="${ATTEMPTS:-3}"
for i in $(seq 1 "$attempts"); do
  if timeout -k 30 "${DEPS_TIMEOUT:-300}" pnpm playwright install-deps "${browsers[@]}"; then
    exit 0
  fi
  echo "::warning::playwright install-deps stalled or failed (attempt ${i}/${attempts})"
  # timeout kills the pnpm tree, but the sudo apt-get underneath can survive
  # as an orphan and hold the dpkg lock into the retry.
  sudo pkill -9 -x apt-get 2>/dev/null || true
  sudo pkill -9 -x dpkg 2>/dev/null || true
  sleep 2
  sudo dpkg --configure -a || true
done
exit 1
