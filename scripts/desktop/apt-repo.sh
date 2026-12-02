#!/usr/bin/env bash
# Adds the desktop .deb to the GPG-signed apt repository on R2
# (https://dl.snapotter.com/apt/, staging under staging/apt/). This is
# publishing (AGENTS.md): only desktop-release.yml's publish job runs it,
# after the owner's approval, right after r2-publish.sh.
#   apt-repo.sh <dir> <version> <staging|production> <versions to keep>
# <dir> holds snapotter_<version>_amd64.deb.
#
# The repo is incremental. The existing Packages index is fetched from the
# bucket, the new version is added and all but the newest <keep> versions are
# dropped, so no old .deb is ever downloaded or rewritten. Order, so a client
# never sees an index that points at a file that isn't there yet:
#   1. pool/...deb            immutable; production refuses to replace one
#   2. Packages, Packages.gz, Release, Release.gpg, snapotter.asc
#   3. InRelease              last, it is what apt reads first
#   4. pool files of pruned versions
# Between steps 2 and 3 a client that already holds the old InRelease can see
# a hash mismatch and retries on its next `apt update`.
#
# APT_GPG_PRIVATE_KEY (armored) and APT_GPG_PASSPHRASE come from the
# environment and reach gpg through stdin and a 0600 file, never argv. The
# key lives in a throwaway GNUPGHOME. R2_* and AWS work as in r2-publish.sh.
set -euo pipefail
dir=${1:?usage: apt-repo.sh <dir> <version> <target> <keep>}
version=${2:?usage: apt-repo.sh <dir> <version> <target> <keep>}
target=${3:?usage: apt-repo.sh <dir> <version> <target> <keep>}
keep=${4:?usage: apt-repo.sh <dir> <version> <target> <keep>}
AWS=${AWS:-aws}
for v in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET APT_GPG_PRIVATE_KEY; do
  [ -n "${!v:-}" ] || { echo "apt-repo: $v is not set" >&2; exit 1; }
done
case $target in
  production) prefix="" ;;
  staging) prefix="staging/" ;;
  *) echo "apt-repo: target must be staging or production" >&2; exit 1 ;;
esac
case $keep in ''|*[!0-9]*|0) echo "apt-repo: keep must be a whole number of at least 1" >&2; exit 1 ;; esac
deb="$dir/snapotter_${version}_amd64.deb"
[ -f "$deb" ] || { echo "apt-repo: $deb is missing" >&2; exit 1; }

export AWS_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY
export AWS_DEFAULT_REGION=auto
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
endpoint=(--endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com")
bucket=s3://$R2_BUCKET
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
exists() { # 0 when the key is in the bucket
  local n
  n=$("$AWS" s3api list-objects-v2 "${endpoint[@]}" --bucket "$R2_BUCKET" --prefix "$1" \
    --max-keys 1 --query KeyCount --output text)
  [ "$n" != 0 ] && [ "$n" != None ]
}
put() { # file key content-type cache-control
  "$AWS" s3 cp "${endpoint[@]}" --only-show-errors --content-type "$3" --cache-control "$4" "$1" "$bucket/$2"
  echo "uploaded $2"
}

# One stanza per version in $work/stanzas/<version>, from the old index plus
# the new .deb.
mkdir -p "$work/stanzas" "$work/repo/$idx" "$work/repo/pool"
if exists "$root/$idx/Packages"; then
  "$AWS" s3 cp "${endpoint[@]}" --only-show-errors "$bucket/$root/$idx/Packages" "$work/old-Packages"
  awk -v out="$work/stanzas" 'BEGIN { RS = ""; ORS = "\n" }
    { v = ""; n = split($0, l, "\n")
      for (i = 1; i <= n; i++) if (l[i] ~ /^Version: /) v = substr(l[i], 10)
      if (v == "") next
      f = out "/" v; print $0 > f; close(f) }' "$work/old-Packages"
fi
pool="pool/main/s/snapotter/snapotter_${version}_amd64.deb"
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

# Newest <keep> stay, the rest are pruned from the index and then the pool.
versions=()
while read -r v; do versions+=("$v"); done < <(ls "$work/stanzas" | sort -V)
count=${#versions[@]}
drop=$((count > keep ? count - keep : 0))
: > "$work/pruned"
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

immutable="public, max-age=31536000, immutable"
short="public, max-age=60"
text="text/plain; charset=utf-8"
echo "== $root/pool"
if [ "$target" = staging ] || ! exists "$root/$pool"; then
  put "$deb" "$root/$pool" application/vnd.debian.binary-package "$immutable"
else
  echo "$root/$pool is already stored with the same bytes"
fi
echo "== $root/$idx"
put "$work/repo/$idx/Packages" "$root/$idx/Packages" "$text" "$short"
put "$work/repo/$idx/Packages.gz" "$root/$idx/Packages.gz" application/gzip "$short"
put "$rel" "$root/dists/stable/Release" "$text" "$short"
put "$work/repo/dists/stable/Release.gpg" "$root/dists/stable/Release.gpg" application/pgp-signature "$short"
put "$work/repo/snapotter.asc" "$root/snapotter.asc" application/pgp-keys "$short"
echo "== $root/dists/stable/InRelease"
put "$work/repo/dists/stable/InRelease" "$root/dists/stable/InRelease" "$text" "$short"
while read -r old; do
  [ -n "$old" ] || continue
  "$AWS" s3 rm "${endpoint[@]}" --only-show-errors "$bucket/$root/$old"
  echo "pruned $root/$old"
done < "$work/pruned"
echo "published $version to the ${target} apt repo (https://dl.snapotter.com/$root/)"
