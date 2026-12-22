#!/usr/bin/env bash
# redact.sh: filters stdin. redact.sh <out dir> <dir>...: copies only logs and
# screenshots, filtered, and fails if anything private is left. Actions logs
# and artifacts of this repository are public.
set -euo pipefail
export LT_HOST=${LT_HOST:-$(hostname)}
f() {
  perl -pe '
    BEGIN { $| = 1 }
    s/\Q$ENV{LT_HOST}\E/<host>/g;
    s/\b[0-9a-f]{64}\b/<hex64>/g unless /\.(deb|AppImage)\s*$/;
    s/(snapotter-desktop=)[A-Za-z0-9_-]+/$1<token>/g;
    s/\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(\d{1,3}\.){3}\d{1,3}\b/<ip>/g;
    s/(?<![\w:])([0-9a-fA-F]{1,4}:+){3,7}[0-9a-fA-F]{1,4}/<ip6>/g;
  '
}
[ $# = 0 ] && { f; exit; }
out=$1; shift; mkdir -p "$out"
while IFS= read -r -d '' p; do
  t="$out/${p#/}"; mkdir -p "$(dirname "$t")"
  case $p in *.png) cp "$p" "$t" ;; *) f <"$p" >"$t" ;; esac
done < <(find "$@" -type f \( -name '*.png' -o -name '*.log' -o -name '*.txt' \) -print0)
if grep -rIhE '\b[0-9a-f]{64}\b|snapotter-desktop=[A-Za-z0-9]|\b(10|172|192)\.[0-9]+\.[0-9]+\.[0-9]+\b' "$out" | grep -qvE '\.(deb|AppImage)[[:space:]]*$'; then
  echo "private text left; not uploading" >&2; rm -rf "$out"; exit 1
fi
