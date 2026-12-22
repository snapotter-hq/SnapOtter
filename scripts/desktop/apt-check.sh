#!/usr/bin/env bash
# Asks a real apt client, with its own empty state and no root, for what the
# published repository offers.
#   apt-check.sh <staging|production> [<expected version>]
# Downloads the .deb and fails unless apt picks the expected version. With no
# version it only says whether a repository exists. Ubuntu and Debian only.
set -euo pipefail
target=${1:?usage: apt-check.sh <staging|production> [<version>]}
version=${2:-}
here=$(cd "$(dirname "$0")" && pwd)
base=$(node "$here/desktop-release.mjs" base-url --target "$target")/apt
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
code=$(curl -sS --retry 5 --retry-all-errors -o "$work/snapotter.asc" -w '%{http_code}' "$base/snapotter.asc")
if [ -z "$version" ]; then
  echo "no version to check in $base (HTTP $code)"
  exit 0
fi
[ "$code" = 200 ] || { echo "apt-check: $base/snapotter.asc: HTTP $code" >&2; exit 1; }

mkdir -p "$work"/etc/{apt.conf.d,preferences.d,sources.list.d} "$work"/state/lists/partial "$work"/cache/archives/partial
touch "$work/state/status"
echo "deb [arch=amd64 signed-by=$work/snapotter.asc] $base stable main" > "$work/etc/sources.list"
apt=(apt-get -qq
  -o "Dir::Etc=$work/etc" -o "Dir::State=$work/state" -o "Dir::State::status=$work/state/status"
  -o "Dir::Cache=$work/cache" -o APT::Architecture=amd64 -o APT::Architectures::=amd64
  -o APT::Sandbox::User= -o APT::Update::Error-Mode=any -o Acquire::Retries=5)
"${apt[@]}" update
cd "$work"
"${apt[@]}" download snapotter
got=$(dpkg-deb -f snapotter_*.deb Version)
[ "$got" = "$version" ] || { echo "apt-check: $base offers $got, not $version" >&2; exit 1; }
echo "ok $base: apt installs $got"
