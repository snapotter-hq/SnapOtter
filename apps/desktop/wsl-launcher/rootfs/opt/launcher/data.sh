#!/bin/sh
# data.sh size|backup|restore|discard: the data copy an engine update can go
# back to. The scheme and its reasons are src/backend/linux/backup.rs's; keep
# the two in step.
#
# A complete copy is $COPY. While it is made or deleted it is $PART, so $COPY
# existing means it can be restored.
set -eu
umask 077
# shellcheck source-path=SCRIPTDIR source=lib.sh
. /opt/launcher/lib.sh
DATA=/data
COPY=$DATA/.engine-backup
PART=$COPY.partial
# What a newer runtime changes and an older one needs back. The AI environment
# is linked, not copied: runtimes replace its files and never write into them.
COPIED="postgres redis ai/installed.json ai/pending-reinstall.json"
LINKED="ai/venv"

there() { [ -e "$1" ] || [ -L "$1" ]; }
# An item's name inside the copy, which is one flat directory.
flat() { printf '%s\n' "$1" | tr / %; }
sync_data() { sync -f "$DATA" 2>/dev/null || sync; }

# Copying or replacing the files under a live database would ruin it. boot.sh
# holds this lock until the last process of a runtime is gone, which can be a
# moment after boot.sh itself.
lock_out_the_runtime() {
  mkdir -p "$STATE"
  exec 9>"$STATE/boot.lock"
  flock -w 10 9 || die 75 "a runtime is running"
}

discard() {
  rm -rf "$PART"
  # Renamed first, so a removal cut short never leaves half a copy under the
  # complete one's name.
  if there "$COPY"; then
    mv "$COPY" "$PART"
    rm -rf "$PART"
  fi
}

backup() {
  discard
  trap 'rm -rf "$PART"' EXIT
  mkdir "$PART"
  : >"$PART/list"
  for item in $COPIED; do
    there "$DATA/$item" || continue
    cp -a "$DATA/$item" "$PART/$(flat "$item")"
    printf '%s\n' "$item" >>"$PART/list"
  done
  for item in $LINKED; do
    there "$DATA/$item" || continue
    cp -al "$DATA/$item" "$PART/$(flat "$item")"
    printf '%s\n' "$item" >>"$PART/list"
  done
  sync_data
  mv "$PART" "$COPY"
  trap - EXIT
  sync_data
}

# Each item moves with one rename, so a restore that was cut short carries on:
# an item that was copied and isn't in the copy any more is already back.
restore() {
  there "$COPY" || return 0
  [ -f "$COPY/list" ] || die 65 "the data copy has no list"
  for item in $COPIED $LINKED; do
    saved=$COPY/$(flat "$item")
    if there "$saved"; then
      rm -rf "${DATA:?}/$item"
      mv "$saved" "$DATA/$item"
    elif ! grep -qxF "$item" "$COPY/list"; then
      # The newer runtime made it.
      rm -rf "${DATA:?}/$item"
    fi
  done
  sync_data
  discard
}

case ${1:-} in
  size)
    kb=0
    for item in $COPIED; do
      if there "$DATA/$item"; then
        # A live Postgres removes files while du looks, which is no failure.
        n=$(du -sk "$DATA/$item" 2>/dev/null | awk '{ print $1 }') || true
        kb=$((kb + ${n:-0}))
      fi
    done
    printf 'backup_kb=%s\n' "$kb"
    ;;
  backup)
    lock_out_the_runtime
    backup
    ;;
  restore)
    lock_out_the_runtime
    restore
    ;;
  discard) discard ;;
  *) die 64 "usage: data.sh size|backup|restore|discard" ;;
esac
