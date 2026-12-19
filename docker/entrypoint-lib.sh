#!/bin/sh
# Shared helpers for the SnapOtter container entrypoint. Sourced by
# docker/entrypoint.sh and kept in its own file so the permission logic can be
# unit-tested directly (tests/unit/security/entrypoint-permissions.test.ts)
# rather than mirrored. Sourcing has no side effects -- only function defs.
#
# Functions use _-prefixed variables (sh has no portable `local`) to avoid
# clobbering the caller's variables.

# dir_writable <dir>
# Creates <dir> (best-effort, recursive) and returns 0 if the current user can
# write inside it, 1 otherwise. Probes by creating then removing a temp file:
# an actual write is the only reliable check across ACLs, NFS root-squash, and
# read-only mounts, which ownership/mode arithmetic alone would miss.
dir_writable() {
  _dw_dir="$1"
  mkdir -p "$_dw_dir" 2>/dev/null || true
  _dw_probe="$_dw_dir/.snapotter-write-probe.$$"
  if touch "$_dw_probe" 2>/dev/null; then
    rm -f "$_dw_probe" 2>/dev/null || true
    return 0
  fi
  return 1
}

# print_storage_permission_error <dir>
# Emits an actionable remediation message to stderr. Mirrors the wording of
# storagePermissionMessage() in apps/api/src/lib/storage-writable.ts.
print_storage_permission_error() {
  _pe_dir="$1"
  _pe_uid="$(id -u 2>/dev/null || echo '?')"
  _pe_gid="$(id -g 2>/dev/null || echo '?')"
  {
    echo "FATAL: Storage directory \"$_pe_dir\" is not writable by the current user (uid=$_pe_uid gid=$_pe_gid)."
    echo "SnapOtter cannot upload, process, or store files until this is fixed. Common fixes:"
    echo "  - Host volume owned by another user: on the host run \"chown -R $_pe_uid:$_pe_gid <host-path>\""
    echo "    (or set the container user to match the volume's owner)."
    echo "  - Running as a non-root user (TrueNAS, Kubernetes runAsUser, OpenShift): run the container as"
    echo "    root (the default entrypoint self-corrects), set PUID/PGID to match the volume, or grant the"
    echo "    process supplementary group 0 (Kubernetes fsGroup: 0)."
    echo "  See https://docs.snapotter.com/guide/deployment#storage-permissions"
  } >&2
}

# ensure_writable <dir>...
# Verifies every directory is writable, printing an actionable error for each
# that is not. Returns 0 only when all are writable, 1 otherwise.
ensure_writable() {
  _ew_failed=0
  for _ew_dir in "$@"; do
    if ! dir_writable "$_ew_dir"; then
      print_storage_permission_error "$_ew_dir"
      _ew_failed=1
    fi
  done
  return "$_ew_failed"
}

# is_system_id <id>
# True (0) for ids the base image reserves for system accounts: below 1000, or
# the nobody id 65534. The PUID/PGID remap refuses to evict those accounts
# (#5395). A non-numeric value is not a system id; usermod/groupmod reject it.
is_system_id() {
  case "$1" in
    "" | *[!0-9]*) return 1 ;;
  esac
  [ "$1" -lt 1000 ] || [ "$1" -eq 65534 ]
}

# remap_user_ids <user> <puid> <pgid>
# Moves <user> to <puid>:<pgid>. The ids may already belong to accounts baked
# into the image (uid/gid 1000 is "ubuntu" on the CUDA base and "node" on the
# arm64 base), and usermod/groupmod refuse to take an id that is in use. So
# evict the holder first. A group cannot be deleted while it is still some
# user's primary group, so the users on the target gid go before the group.
# System ids (below 1000, plus the nobody id 65534) are refused instead of
# evicted: taking one would delete an account the base image ships (#5395).
# A refusal returns 1 so the entrypoint stops; every other failure is left to
# verify_user_remap, which compares the end state.
remap_user_ids() {
  _ru_user="$1"
  _ru_puid="$2"
  _ru_pgid="$3"
  _ru_cur_uid="$(id -u "$_ru_user")"
  _ru_cur_gid="$(id -g "$_ru_user")"
  # The primary group is resolved by name because it is not guaranteed to match
  # the user's name; groupmod takes a group name, not the requested id (#5395).
  _ru_group_name="$(id -gn "$_ru_user" 2>/dev/null || true)"

  # Resolve every holder before mutating anything, so a refusal below leaves the
  # image's accounts untouched.
  _ru_holder=""
  if [ "$_ru_cur_uid" != "$_ru_puid" ]; then
    _ru_holder=$(getent passwd "$_ru_puid" 2>/dev/null | cut -d: -f1 || true)
  fi
  _ru_group=""
  _ru_members=""
  if [ "$_ru_cur_gid" != "$_ru_pgid" ]; then
    _ru_group=$(getent group "$_ru_pgid" 2>/dev/null | cut -d: -f1 || true)
    _ru_members=$(getent passwd 2>/dev/null | awk -F: -v gid="$_ru_pgid" '$4 == gid { print $1 }')
  fi

  if [ -n "$_ru_holder" ] && [ "$_ru_holder" != "$_ru_user" ] && is_system_id "$_ru_puid"; then
    {
      echo "FATAL: PUID=$_ru_puid belongs to the system account \"$_ru_holder\" in the container image; refusing to delete it."
      echo "  System ids (below 1000, plus 65534) belong to accounts the base image ships (nobody, www-data, ...)."
      echo "  Pick a PUID of 1000 or above, or run the container as that user instead"
      echo "  (docker run --user $_ru_puid:$_ru_pgid, Compose user: \"$_ru_puid:$_ru_pgid\", Kubernetes runAsUser)."
      echo "  See https://docs.snapotter.com/guide/configuration#docker-permissions"
    } >&2
    return 1
  fi
  if [ -n "$_ru_group" ] && [ "$_ru_group" != "$_ru_user" ] && is_system_id "$_ru_pgid"; then
    {
      echo "FATAL: PGID=$_ru_pgid belongs to the system group \"$_ru_group\" in the container image; refusing to delete it."
      if [ -n "$_ru_members" ]; then
        echo "  Deleting it would also remove the users on that primary group: $_ru_members."
      fi
      echo "  System ids (below 1000, plus 65534) belong to accounts the base image ships (nobody, www-data, ...)."
      echo "  Pick a PGID of 1000 or above, or run the container as that user instead"
      echo "  (docker run --user $_ru_puid:$_ru_pgid, Compose user: \"$_ru_puid:$_ru_pgid\", Kubernetes runAsUser)."
      echo "  See https://docs.snapotter.com/guide/configuration#docker-permissions"
    } >&2
    return 1
  fi

  if [ -n "$_ru_holder" ] && [ "$_ru_holder" != "$_ru_user" ]; then
    deluser "$_ru_holder" 2>/dev/null || userdel "$_ru_holder" 2>/dev/null || true
  fi
  if [ -n "$_ru_group" ] && [ "$_ru_group" != "$_ru_user" ]; then
    for _ru_member in $_ru_members; do
      [ "$_ru_member" = "$_ru_user" ] && continue
      deluser "$_ru_member" 2>/dev/null || userdel "$_ru_member" 2>/dev/null || true
    done
    delgroup "$_ru_group" 2>/dev/null || groupdel "$_ru_group" 2>/dev/null || true
  fi
  if [ "$_ru_cur_gid" != "$_ru_pgid" ]; then
    groupmod -g "$_ru_pgid" "${_ru_group_name:-$_ru_user}" || true
  fi
  if [ "$_ru_cur_uid" != "$_ru_puid" ]; then
    usermod -u "$_ru_puid" "$_ru_user" || true
  fi
}

# verify_user_remap <user> <uid> <gid>
# Checks that <user> resolves to <uid>:<gid> after the PUID/PGID remap. The
# remap edits /etc/passwd and /etc/group, so on a read-only root (or with a
# held passwd lock, or an id the eviction couldn't free) it fails and the user
# keeps its old ids. Comparing the end state catches every one of those, where
# trusting each command's exit status would not. Returns 1 with guidance so the
# entrypoint can stop before chowning /data to the wrong owner.
verify_user_remap() {
  _vr_user="$1"
  _vr_uid="$2"
  _vr_gid="$3"
  _vr_cur_uid="$(id -u "$_vr_user" 2>/dev/null || echo '?')"
  _vr_cur_gid="$(id -g "$_vr_user" 2>/dev/null || echo '?')"
  # Numeric compare so PUID=01000 matches uid 1000; a non-numeric value makes
  # -eq error, which reads as a mismatch, and usermod would have refused it too.
  if [ "$_vr_cur_uid" -eq "$_vr_uid" ] 2>/dev/null && [ "$_vr_cur_gid" -eq "$_vr_gid" ] 2>/dev/null; then
    return 0
  fi
  {
    echo "FATAL: PUID=$_vr_uid PGID=$_vr_gid could not be applied; $_vr_user is still $_vr_cur_uid:$_vr_cur_gid."
    echo "  The remap edits /etc/passwd and /etc/group. It fails when the root filesystem is read-only,"
    echo "  or when the uid or gid is still held by another account in the image that could not be removed."
    echo "  Remove read_only, pick a PUID/PGID that no image account uses, or unset PUID/PGID and run the"
    echo "  container as that user instead (docker run --user $_vr_uid:$_vr_gid, Compose user: \"$_vr_uid:$_vr_gid\","
    echo "  Kubernetes runAsUser)."
    echo "  Stopped before chowning /data, so existing files keep their owner."
    echo "  See https://docs.snapotter.com/guide/security#why-read-only-is-not-set"
  } >&2
  return 1
}

# rewrite_venv_paths <venv> <from> <to>
# A Python venv is not fully relocatable after a raw copy: console scripts and
# activation files keep the source venv path. Patch only text files that still
# contain that path so feature installs do not fall back to the baked /opt/venv.
rewrite_venv_paths() {
  _rv_venv="$1"
  _rv_from="$2"
  _rv_to="$3"

  if [ ! -d "$_rv_venv" ] || [ -z "$_rv_from" ] || [ -z "$_rv_to" ]; then
    return 0
  fi

  grep -Il -- "$_rv_from" "$_rv_venv"/bin/* "$_rv_venv/pyvenv.cfg" 2>/dev/null |
    while IFS= read -r _rv_file; do
      [ -f "$_rv_file" ] || continue
      [ -L "$_rv_file" ] && continue
      python3 - "$_rv_file" "$_rv_from" "$_rv_to" <<'PY'
import os
import sys
import tempfile

path, old, new = sys.argv[1:]
old_bytes = old.encode()
new_bytes = new.encode()

with open(path, "rb") as source:
    data = source.read()

if old_bytes not in data:
    raise SystemExit(0)

stat = os.stat(path)
directory = os.path.dirname(path) or "."
prefix = f".{os.path.basename(path)}.snapotter-rewrite."
fd, tmp_path = tempfile.mkstemp(prefix=prefix, dir=directory)

try:
    with os.fdopen(fd, "wb") as target:
        target.write(data.replace(old_bytes, new_bytes))
    os.chmod(tmp_path, stat.st_mode & 0o7777)
    os.replace(tmp_path, path)
except Exception:
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    raise
PY
    done
}

# chown_data_entries <dir> [more find tests]
# Hands every top-level entry of the data volume to snapotter, recursively.
# Never .vm-tmp: the macOS desktop VM binds it on /tmp (vm-init.sh), and the
# API's user owning /tmp could delete anything root left in it.
chown_data_entries() {
  _cd_dir="$1"
  shift
  find "$_cd_dir" -mindepth 1 -maxdepth 1 ! -name .vm-tmp "$@" -exec chown -R snapotter:snapotter {} +
}

# reseed_venv_tree <base_venv> <venv_dir> <tmp_dir>
# Copies <base_venv> into <venv_dir> and rewrites paths. Uses an atomic temp-dir
# swap when <venv_dir> can be removed, and falls back to clearing and copying
# in place when <venv_dir> is a mount point (where rmdir/mv fail with EBUSY).
reseed_venv_tree() {
  _rvt_base="$1"
  _rvt_venv="$2"
  _rvt_tmp="$3"

  if [ -d "$_rvt_tmp" ]; then
    rm -rf "$_rvt_tmp" || return 1
  fi

  _rvt_in_place=false
  if command -v mountpoint >/dev/null 2>&1 && mountpoint -q "$_rvt_venv" 2>/dev/null; then
    _rvt_in_place=true
  elif [ -e "$_rvt_venv" ] && ! rm -rf "$_rvt_venv" 2>/dev/null && [ -d "$_rvt_venv" ]; then
    _rvt_in_place=true
  fi

  if [ "$_rvt_in_place" = true ]; then
    find "$_rvt_venv" -mindepth 1 -maxdepth 1 -exec rm -rf {} + || return 1
    if [ -f "$_rvt_base/.venv-version" ]; then
      find "$_rvt_base" -mindepth 1 -maxdepth 1 ! -name '.venv-version' \
        -exec sh -c 'cp -r "$@" "$0"/' "$_rvt_venv" {} + || return 1
      cp "$_rvt_base/.venv-version" "$_rvt_venv/.venv-version" || return 1
    else
      cp -r "$_rvt_base"/. "$_rvt_venv"/ || return 1
    fi
  else
    cp -r "$_rvt_base" "$_rvt_tmp" || return 1
    mv "$_rvt_tmp" "$_rvt_venv" || return 1
  fi

  rewrite_venv_paths "$_rvt_venv" "$_rvt_base" "$_rvt_venv" || return 1
  unset _rvt_base _rvt_venv _rvt_tmp _rvt_in_place
}

# print_security_warnings
# Prints the boot banner's default-credential warnings to stderr. The admin
# warning reports only what the entrypoint can see: the DEFAULT_PASSWORD env
# var that seeds the first account. It never reads the account, so it cannot
# tell whether that password was changed after first login. Wording it as an
# account-state claim made it print a falsehood on every later boot (#5426).
print_security_warnings() {
  if [ "${DEFAULT_PASSWORD}" = "admin" ]; then
    printf '  \033[33mWARNING:%b DEFAULT_PASSWORD is "admin": the first admin account is seeded with it. Change it after first login.\n' '\033[0m' >&2
  fi
  # Embedded Postgres and Redis are loopback-only and never network-exposed, so
  # the default-credential warnings below only apply to a service that points at
  # an external URL. In pure external mode both flags are unset, which reads as
  # 0, so both warnings still run there.
  if [ "${EMBEDDED_POSTGRES:-0}" = 0 ]; then
    # Both URLs, because the Compose stack now splits them: DATABASE_URL carries
    # the runtime role (POSTGRES_APP_*) and DATABASE_MIGRATION_URL the owner
    # (POSTGRES_*). Checking only the first would let a default owner password
    # ship unwarned.
    if printf '%s\n%s\n' "${DATABASE_URL:-}" "${DATABASE_MIGRATION_URL:-}" |
      grep -qE "snapotter:snapotter@|snapotter_app:snapotter_app@"; then
      printf '  \033[33mWARNING:%b Default Postgres credentials in use. Set POSTGRES_PASSWORD and POSTGRES_APP_PASSWORD for production.\n' '\033[0m' >&2
    fi
  fi
  if [ "${EMBEDDED_REDIS:-0}" = 0 ]; then
    if echo "${REDIS_URL:-}" | grep -q ":snapotter@"; then
      printf '  \033[33mWARNING:%b Default Redis password in use. Set REDIS_PASSWORD for production.\n' '\033[0m' >&2
    fi
  fi
}
