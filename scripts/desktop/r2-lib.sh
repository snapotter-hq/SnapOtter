# shellcheck shell=bash
# Shared by r2-publish.sh, apt-repo.sh and pull-release.sh: the bucket, its
# credentials and the few calls they make. Source it, then call r2_init.
#
# R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET come from
# the environment; the keys reach the aws CLI as AWS_* variables, never argv.
# AWS names the CLI to run. rehearse-publish.mjs sets R2_ENDPOINT and
# SNAPOTTER_DL_BASE to run all of this against a local bucket.
AWS=${AWS:-aws}
# Versions kept in the bucket and in the apt index.
KEEP=3
R2_IMMUTABLE="public, max-age=31536000, immutable"

r2_init() { # script name, target
  local v
  for v in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
    [ -n "${!v:-}" ] || { echo "$1: $v is not set" >&2; exit 1; }
  done
  case $2 in
    production) prefix="" ;;
    # Staging may replace a version, so nothing there may be cached.
    staging) prefix="staging/" R2_IMMUTABLE="no-cache" ;;
    *) echo "$1: target must be staging or production" >&2; exit 1 ;;
  esac
  export AWS_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY
  export AWS_DEFAULT_REGION=auto
  # R2 rejects the CRC checksums newer aws CLIs send by default.
  export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
  endpoint=(--endpoint-url "${R2_ENDPOINT:-https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com}")
  bucket=s3://$R2_BUCKET
}

list_keys() { # prefix; one key per line, nothing when there are none
  local out
  out=$("$AWS" s3api list-objects-v2 "${endpoint[@]}" --bucket "$R2_BUCKET" --prefix "$1" \
    --query 'Contents[].[Key]' --output text) || return 1
  [ "$out" = None ] || printf '%s\n' "$out"
}

# Compared in full because a prefix also matches latest.json.sig. The listing
# is its own statement so that a failed call stops the script instead of
# reading as "no such key".
has_key() {
  local keys
  keys=$(list_keys "$1") || exit 1
  grep -qxF -- "$1" <<< "$keys"
}

put() { # file key content-type cache-control
  "$AWS" s3 cp "${endpoint[@]}" --only-show-errors --content-type "$3" --cache-control "$4" "$1" "$bucket/$2"
  echo "uploaded $2"
}

get() { # key file
  "$AWS" s3 cp "${endpoint[@]}" --only-show-errors "$bucket/$1" "$2"
}

remove() { # key
  "$AWS" s3 rm "${endpoint[@]}" --only-show-errors "$bucket/$1"
  echo "removed $1"
}

content_type() {
  case $1 in
    *.exe) echo application/vnd.microsoft.portable-executable ;;
    *.dmg) echo application/x-apple-diskimage ;;
    *.AppImage) echo application/vnd.appimage ;;
    *.deb) echo application/vnd.debian.binary-package ;;
    *.tar.gz) echo application/gzip ;;
    *.json) echo application/json ;;
    *) echo "text/plain; charset=utf-8" ;;
  esac
}

# The version latest.json points at, read from the bucket and not through the
# CDN. Empty when nothing is offered.
live_version() { # scratch file
  if has_key "${prefix}latest.json"; then
    get "${prefix}latest.json" "$1"
    node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$1"
  fi
}
