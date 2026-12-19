#!/usr/bin/env bash
# Runs fleet-build.sh on a fleet host from a real git checkout of this
# worktree's HEAD. build-runtime.sh asks git whether the overlay is clean, so
# a copied tree won't do: this ships the commit as a git bundle, clones it on
# the host, builds there and deletes the checkout. The out root keeps the
# artifacts. Hold the host's test slot around it. Uploads nothing.
#   fleet-build-remote.sh <ssh-host> <absolute out-root on the host> <revision>
# SKIP_REPEAT_EXPORT=1 is passed on to fleet-build.sh.
set -euo pipefail
host=${1:?ssh host}
root=${2:?out root on the host}
revision=${3:?revision}
skip_repeat=${SKIP_REPEAT_EXPORT:-0}
# Paths go into a remote command line, so keep them to characters that need
# no quoting there.
[[ $root =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "out root must be an absolute path of [A-Za-z0-9._/-]" >&2; exit 2; }
[[ $revision =~ ^[1-9][0-9]*$ ]] || { echo "revision must be a positive integer" >&2; exit 2; }
[[ $skip_repeat =~ ^[01]$ ]] || { echo "SKIP_REPEAT_EXPORT must be 0 or 1" >&2; exit 2; }
repo=$(git rev-parse --show-toplevel)
sha=$(git -C "$repo" rev-parse HEAD)
# The host builds the commit, so local edits would go untested and unnoticed.
dirty=$(git -C "$repo" status --porcelain --untracked-files=no)
[ -z "$dirty" ] || { printf 'commit or drop these first:\n%s\n' "$dirty" >&2; exit 1; }
job=$(dirname "$root")/fleet-src-$sha
tmp=$(mktemp -d)
# Best effort: if scp or the build's ssh fails, don't leave the checkout on
# the host. The remote script removes it itself when it gets to run.
cleanup() {
  status=$?
  rm -rf "$tmp"
  # shellcheck disable=SC2029
  if [ "$status" != 0 ]; then ssh "$host" "rm -rf $job" > /dev/null 2>&1 || true; fi
  return "$status"
}
trap cleanup EXIT
git -C "$repo" bundle create -q "$tmp/src.bundle" HEAD
# shellcheck disable=SC2029
ssh "$host" "rm -rf $job && mkdir -p $job"
scp -q "$tmp/src.bundle" "$host:$job/src.bundle"
echo "building $sha on $host into $root"
# set +e before the last exit: Ubuntu's .bash_logout turns a login shell's
# exit 0 into 1 under set -e.
ssh -o ServerAliveInterval=60 "$host" bash -l -s -- "$job" "$sha" "$root" "$revision" "$skip_repeat" << 'EOF'
set -euo pipefail
job=$1 sha=$2 root=$3 revision=$4 skip_repeat=$5
trap 'rm -rf "$job"' EXIT
# The host's umask is 002; a checkout under it would ship group-writable files.
umask 022
git clone -q --no-checkout "$job/src.bundle" "$job/src"
git -C "$job/src" -c advice.detachedHead=false checkout -q --detach "$sha"
status=0
# bash reads this script from stdin, and the build's `docker run -i` would
# swallow the rest of it, so the build gets /dev/null instead.
SKIP_REPEAT_EXPORT=$skip_repeat bash "$job/src/docker/desktop/fleet-build.sh" "$root" "$revision" "$sha" < /dev/null || status=$?
set +e
exit "$status"
EOF
