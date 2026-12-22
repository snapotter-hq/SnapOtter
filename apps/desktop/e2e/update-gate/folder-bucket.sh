#!/bin/sh
# Stands in for the aws CLI in apt-repo.sh (its AWS variable): the bucket is
# the folder $BUCKET_DIR. Only the calls that script makes are understood, and
# nothing here opens a connection.
set -eu
: "${BUCKET_DIR:?set BUCKET_DIR}"
call="$1 $2"
shift 2
prefix=""
from=""
to=""
while [ $# -gt 0 ]; do
  case $1 in
    --prefix) prefix=$2; shift ;;
    --only-show-errors | --quiet) ;;
    --*) shift ;;
    *) if [ -z "$from" ]; then from=$1; else to=$1; fi ;;
  esac
  shift
done
place() {
  case $1 in
    s3://*) rest=${1#s3://}; echo "$BUCKET_DIR/${rest#*/}" ;;
    *) echo "$1" ;;
  esac
}
case $call in
  "s3api list-objects-v2")
    # One key per line, and None for no match, like --output text.
    keys=$(find "$BUCKET_DIR" -type f | cut -c "$((${#BUCKET_DIR} + 2))-" | awk -v p="$prefix" 'index($0, p) == 1')
    echo "${keys:-None}"
    ;;
  "s3 cp") mkdir -p "$(dirname "$(place "$to")")" && cp "$(place "$from")" "$(place "$to")" ;;
  "s3 rm") rm -f "$(place "$from")" ;;
  *) echo "folder-bucket: unknown call: $call" >&2; exit 1 ;;
esac
