#!/usr/bin/env bash
# Adds the desktop .deb to the GPG-signed apt repository on R2
# (https://dl.snapotter.com/apt/, staging under staging/apt/). This is
# publishing (AGENTS.md): only desktop-release.yml's publish jobs run it,
# after the owner's approval, between r2-publish.sh's two steps, and
# desktop-pull.yml through pull-release.sh.
#   apt-repo.sh <dir> <version> <staging|production>
#   apt-repo.sh --remove <version> <staging|production>   (pull-release.sh)
# <dir> holds snapotter_<version>_amd64.deb.
#
# The repo is incremental. The existing Packages index is fetched from the
# bucket, the new version is added and all but the newest versions are
# dropped, so no old .deb is ever downloaded or rewritten. Order:
#   1. pool/...deb          downloaded back from the public URL and checked
#   2. by-hash/SHA256/<h>   Packages and Packages.gz under their own hashes
#   3. InRelease            the switch: apt reads it first, and
#      Acquire-By-Hash sends it to the files from step 2
#   4. Packages, Packages.gz, Release, Release.gpg under their plain names,
#      for clients that ignore by-hash
#   5. pool files of dropped versions are deleted
# Stopping anywhere leaves apt with one complete index, the old or the new.
# Old by-hash files stay: they are a few kilobytes, and a client that still
# holds an older InRelease asks for them.
#
# APT_GPG_PRIVATE_KEY (armored) and APT_GPG_PASSPHRASE come from the
# environment and reach gpg through stdin and a 0600 file, never argv. The
# key lives in a throwaway GNUPGHOME. R2_* and AWS work as in r2-publish.sh.
set -euo pipefail
usage="usage: apt-repo.sh <dir>|--remove <version> <staging|production>"
dir=${1:?$usage}
version=${2:?$usage}
target=${3:?$usage}
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=scripts/desktop/r2-lib.sh
. "$here/r2-lib.sh"
r2_init apt-repo "$target"
[ -n "${APT_GPG_PRIVATE_KEY:-}" ] || { echo "apt-repo: APT_GPG_PRIVATE_KEY is not set" >&2; exit 1; }
deb="$dir/snapotter_${version}_amd64.deb"
[ "$dir" = --remove ] || [ -f "$deb" ] || { echo "apt-repo: $deb is missing" >&2; exit 1; }

root=${prefix}apt
idx=dists/stable/main/binary-amd64

work=$(mktemp -d)
export GNUPGHOME=$work/gnupg
cleanup() {
  gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
mkdir -m 700 "$GNUPGHOME"
printf '%s' "${APT_GPG_PASSPHRASE:-}" > "$work/pass"
chmod 600 "$work/pass"
gpgq=(gpg --batch --yes --pinentry-mode loopback --passphrase-file "$work/pass")
printf '%s\n' "$APT_GPG_PRIVATE_KEY" | "${gpgq[@]}" --quiet --import
fpr=$(gpg --batch --with-colons --list-secret-keys | awk -F: '$1 == "fpr" { print $10; exit }')
[ -n "$fpr" ] || { echo "apt-repo: no secret key in APT_GPG_PRIVATE_KEY" >&2; exit 1; }

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
# The apt tree is public at the same path it has in the bucket.
public=$(node "$here/desktop-release.mjs" base-url --target "$target")/apt
served_sha() { # path under apt/
  curl -fsS --retry 5 --retry-all-errors --retry-delay 3 -H 'Cache-Control: no-cache' \
    -o "$work/served" "$public/$1" && sha256 "$work/served"
}

# One stanza per version in $work/stanzas/<version>, from the old index plus
# the new .deb.
pool="pool/main/s/snapotter/snapotter_${version}_amd64.deb"
mkdir -p "$work/stanzas" "$work/repo/$idx"
if has_key "$root/dists/stable/InRelease"; then
  # Through InRelease, so a run that stopped before step 4 isn't lost.
  get "$root/dists/stable/InRelease" "$work/old-InRelease"
  old=$(awk '$3 == "main/binary-amd64/Packages" { print $1; exit }' "$work/old-InRelease")
  get "$root/$idx/by-hash/SHA256/$old" "$work/old-Packages"
  awk -v out="$work/stanzas" 'BEGIN { RS = ""; ORS = "\n" }
    { v = ""; n = split($0, l, "\n")
      for (i = 1; i <= n; i++) if (l[i] ~ /^Version: /) v = substr(l[i], 10)
      if (v == "") next
      f = out "/" v; print $0 > f; close(f) }' "$work/old-Packages"
fi
if [ "$dir" = --remove ]; then
  if [ ! -f "$work/old-InRelease" ]; then
    echo "apt-repo: there is no ${target} apt repo"
    exit 0
  fi
  # Even when the index no longer has it: an earlier --remove may have
  # stopped before the plain-name files and the pool.
  rm -f "$work/stanzas/$version"
else
  sum=$(sha256 "$deb")
  if [ -f "$work/stanzas/$version" ]; then
    old=$(sed -n 's/^SHA256: //p' "$work/stanzas/$version")
    if [ "$target" = production ] && [ "$old" != "$sum" ]; then
      echo "apt-repo: $version is already in the repo with different bytes; release a new version instead of replacing it" >&2
      exit 1
    fi
  fi
  pkg=$(dpkg-deb -f "$deb" Package)
  [ "$pkg" = snapotter ] || { echo "apt-repo: $deb is package '$pkg', not snapotter" >&2; exit 1; }
  [ "$(dpkg-deb -f "$deb" Version)" = "$version" ] || { echo "apt-repo: $deb does not carry version $version" >&2; exit 1; }
  {
    dpkg-deb -f "$deb"
    echo "Filename: $pool"
    echo "Size: $(wc -c < "$deb" | tr -d ' ')"
    echo "SHA256: $sum"
  } > "$work/stanzas/$version"
fi

# The newest $KEEP stay, the rest are pruned from the index and then the pool.
versions=()
while read -r v; do versions+=("$v"); done < <(ls "$work/stanzas" | sort -V)
count=${#versions[@]}
drop=$((count > KEEP ? count - KEEP : 0))
: > "$work/pruned"
[ "$dir" != --remove ] || echo "$pool" >> "$work/pruned"
for ((i = 0; i < drop; i++)); do
  sed -n 's/^Filename: //p' "$work/stanzas/${versions[i]}" >> "$work/pruned"
  rm "$work/stanzas/${versions[i]}"
done
: > "$work/repo/$idx/Packages"
for v in $(ls "$work/stanzas" | sort -V); do
  cat "$work/stanzas/$v" >> "$work/repo/$idx/Packages"
  echo >> "$work/repo/$idx/Packages"
done
gzip -9n -c "$work/repo/$idx/Packages" > "$work/repo/$idx/Packages.gz"

rel="$work/repo/dists/stable/Release"
{
  echo "Origin: SnapOtter"
  echo "Label: SnapOtter Desktop"
  echo "Suite: stable"
  echo "Codename: stable"
  echo "Date: $(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S UTC')"
  echo "Architectures: amd64"
  echo "Components: main"
  echo "Acquire-By-Hash: yes"
  echo "Description: SnapOtter desktop app"
  echo "SHA256:"
  for f in main/binary-amd64/Packages main/binary-amd64/Packages.gz; do
    printf ' %s %16d %s\n' "$(sha256 "$work/repo/dists/stable/$f")" "$(wc -c < "$work/repo/dists/stable/$f" | tr -d ' ')" "$f"
  done
} > "$rel"
"${gpgq[@]}" --quiet --default-key "$fpr" --clearsign --output "$work/repo/dists/stable/InRelease" "$rel"
"${gpgq[@]}" --quiet --default-key "$fpr" --armor --detach-sign --output "$work/repo/dists/stable/Release.gpg" "$rel"
gpg --batch --armor --export "$fpr" > "$work/repo/snapotter.asc"
# Fail here, before anything is uploaded, if the signature doesn't verify.
gpg --batch --quiet --verify "$work/repo/dists/stable/InRelease" 2>/dev/null \
  || { echo "apt-repo: the InRelease signature does not verify" >&2; exit 1; }

short="public, max-age=60"
text="text/plain; charset=utf-8"
if [ "$dir" != --remove ]; then
  echo "== $root/pool"
  # Uploaded even if the key exists: no index names it unless it holds these
  # same bytes (checked above), and a run that stopped may have left another.
  put "$deb" "$root/$pool" application/vnd.debian.binary-package "$R2_IMMUTABLE"
  [ "$(served_sha "$pool")" = "$sum" ] \
    || { echo "apt-repo: $public/$pool does not serve this .deb" >&2; exit 1; }
fi
echo "== $root/$idx/by-hash"
for f in Packages Packages.gz; do
  hash=$(sha256 "$work/repo/$idx/$f")
  put "$work/repo/$idx/$f" "$root/$idx/by-hash/SHA256/$hash" "$text" "$R2_IMMUTABLE"
  [ "$(served_sha "$idx/by-hash/SHA256/$hash")" = "$hash" ] \
    || { echo "apt-repo: $public/$idx/by-hash/SHA256/$hash does not serve $f" >&2; exit 1; }
done
put "$work/repo/snapotter.asc" "$root/snapotter.asc" application/pgp-keys "$short"
echo "== $root/dists/stable/InRelease"
put "$work/repo/dists/stable/InRelease" "$root/dists/stable/InRelease" "$text" "$short"
put "$work/repo/$idx/Packages" "$root/$idx/Packages" "$text" "$short"
put "$work/repo/$idx/Packages.gz" "$root/$idx/Packages.gz" application/gzip "$short"
put "$rel" "$root/dists/stable/Release" "$text" "$short"
put "$work/repo/dists/stable/Release.gpg" "$root/dists/stable/Release.gpg" application/pgp-signature "$short"
while read -r old; do
  [ -n "$old" ] || continue
  remove "$root/$old"
done < "$work/pruned"
echo "updated the ${target} apt repo ($public/)"
