#!/usr/bin/env bash
# Runs spike A3's six tools (covering sharp, qpdf, LibreOffice, FFmpeg, the
# Python document sidecar and Chromium) against a running runtime, and fails
# unless each hands back a non-empty file. Runs on Linux and on macOS's bash 3.2.
#   SO_DESKTOP_TOKEN=<token> runtime-tool-smoke.sh <base-url> <repo-root>
# The desktop token comes from the environment and reaches curl through a
# 0600 header file, because argv is readable by every user on the machine.
set -uo pipefail
BASE=${1:?base url}
REPO=${2:?repo root}
T=$BASE/api/v1/tools
F=$REPO/tests/fixtures
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
FAILED=0
AUTH=()
if [ -n "${SO_DESKTOP_TOKEN:-}" ]; then
  (umask 077 && printf 'Cookie: snapotter-desktop=%s\n' "$SO_DESKTOP_TOKEN" > "$OUT/auth.header")
  AUTH=(-H "@$OUT/auth.header")
fi
req() { curl -s ${AUTH[@]+"${AUTH[@]}"} "$@"; }
field() { python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get(sys.argv[2]) or "")' "$1" "$2" 2> /dev/null; }
complete_url() {
  python3 -I -c '
import json, sys
url = ""
for line in open(sys.argv[1]):
    if line.startswith("data: "):
        frame = json.loads(line[6:])
        if frame.get("phase") == "complete":
            url = (frame.get("result") or {}).get("downloadUrl") or url
print(url)' "$1"
}
run() {
  name=$1
  shift
  code=$(req -o "$OUT/$name.json" -w '%{http_code}' --max-time 300 "$@")
  url=""
  if [ "$code" = 202 ]; then
    req -N --max-time 600 "$BASE/api/v1/jobs/$(field "$OUT/$name.json" jobId)/progress" > "$OUT/$name.sse"
    url=$(complete_url "$OUT/$name.sse")
  elif [ "$code" = 200 ]; then
    url=$(field "$OUT/$name.json" downloadUrl)
  fi
  bytes=0
  if [ -n "$url" ]; then
    bytes=$(req -f -o "$OUT/$name.out" -w '%{size_download}' --max-time 120 "$BASE$url") || bytes=0
  fi
  printf '%-14s http=%s output_bytes=%s\n' "$name" "$code" "$bytes"
  if [ "$bytes" = 0 ]; then
    FAILED=1
    head -c 400 "$OUT/$name.json" 2> /dev/null
    echo
  fi
}
run resize -F "file=@$F/image/formats/sample.png" -F 'settings={"width":64}' "$T/image/resize"
run merge-pdf -F "file=@$F/document/formats/tiny.pdf" -F "file=@$F/document/formats/tiny.pdf" -F 'settings={}' "$T/pdf/merge-pdf"
run word-to-pdf -F "file=@$F/document/formats/tiny.docx" -F 'settings={}' "$T/files/word-to-pdf"
run convert-audio -F "file=@$F/audio/formats/tiny.wav" -F 'settings={"format":"mp3"}' "$T/audio/convert-audio"
run flatten-pdf -F "file=@$F/document/formats/tiny.pdf" -F 'settings={}' "$T/pdf/flatten-pdf"
run html-to-image -H 'Content-Type: application/json' -d '{"html":"<h1>smoke</h1>","format":"png"}' "$T/image/html-to-image"
exit "$FAILED"
