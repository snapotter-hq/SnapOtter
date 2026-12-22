#!/usr/bin/env bash
# Stops offering a bad desktop release. This changes what users get, so it is
# publishing (AGENTS.md): only desktop-pull.yml runs it, after the owner's
# approval.
#   pull-release.sh <bad version> <staging|production>
#   1. desktop/<bad>/PULLED  the number can never be published again
#   2. latest.json           back to the newest earlier release that was live,
#                            or gone when there is none
#   3. latest/<alias>        the same
#   4. the apt index         without the bad version (apt-repo.sh --remove)
# It can be run again if it stops halfway. The bad version's files stay under
# desktop/<bad>/, where nothing links to them.
#
# This only stops new installs and updates. The updater and apt both refuse to
# go down a version, so whoever already has the bad one is fixed by releasing
# a higher version.
# Environment: r2-lib.sh and, for the apt index, apt-repo.sh.
set -euo pipefail
usage="usage: pull-release.sh <bad version> <staging|production>"
bad=${1:?$usage}
target=${2:?$usage}
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=scripts/desktop/r2-lib.sh
. "$here/r2-lib.sh"
r2_init pull-release "$target"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

keys=$(list_keys "${prefix}desktop/")
grep -qF "${prefix}desktop/$bad/" <<< "$keys" \
  || { echo "pull-release: there is no ${prefix}desktop/$bad/ in the bucket" >&2; exit 1; }
node "$here/desktop-release.mjs" aliases --version "$bad" > "$work/aliases"
live=$(live_version "$work/live.json")
echo "pulled" > "$work/PULLED"
put "$work/PULLED" "${prefix}desktop/$bad/PULLED" "$(content_type PULLED)" no-cache

previous=$(node "$here/desktop-release.mjs" previous --version "$bad" <<< "$keys")
# A pull that stopped after step 2 finds latest.json already moved but the
# aliases not, so the aliases are restored whenever nothing newer is live.
if [ -n "$live" ] && [ "$live" != "$bad" ] && [ "$live" != "$previous" ]; then
  echo "== latest.json offers $live, not $bad; leaving it"
  previous=$live
elif [ -n "$previous" ]; then
  echo "== back to $previous"
  for name in latest.json.sig latest.json.minisig latest.json; do
    get "${prefix}desktop/$previous/$name" "$work/$name"
    put "$work/$name" "${prefix}$name" "$(content_type "$name")" "public, max-age=60"
  done
  node "$here/desktop-release.mjs" aliases --version "$previous" > "$work/previous-aliases"
  while read -r file alias; do
    get "${prefix}desktop/$previous/$file" "$work/$file"
    put "$work/$file" "${prefix}$alias" "$(content_type "$file")" "public, max-age=300"
  done < "$work/previous-aliases"
else
  echo "== no earlier release; offering nothing"
  for name in latest.json latest.json.sig latest.json.minisig; do remove "${prefix}$name"; done
  while read -r _ alias; do remove "${prefix}$alias"; done < "$work/aliases"
fi

bash "$here/apt-repo.sh" --remove "$bad" "$target"
node "$here/live-check.mjs" pulled --version "$bad" --target "$target" --previous "$previous"
echo "pulled $bad from $target; people who already installed it need a higher version"
