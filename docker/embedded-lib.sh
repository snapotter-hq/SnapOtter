#!/bin/sh
# Shared helpers for SnapOtter embedded mode (in-container Postgres, Redis, or
# both, each chosen by whether its URL is set).
# Sourced by docker/entrypoint.sh, docker/snapotter-admin,
# docker/embedded/postgres-bootstrap.sh and the s6 service scripts. Kept in its
# own file so the decision logic can be unit-tested directly
# (tests/unit/security/embedded-mode.test.ts) rather than mirrored. Sourcing
# only defines functions and a few constants, and has no other side effects.
# POSIX sh only (no bashisms).
#
# Functions use _-prefixed locals (sh has no portable `local`).

# embedded_services_from_urls
# Echoes the space-separated databases that run inside the container: each
# service follows its own URL, so an unset URL means that service is embedded.
# Read the operator's environment before the URLs are rewritten to loopback,
# because afterwards an embedded URL and an external one look the same.
embedded_services_from_urls() {
  _esfu_list=""
  if [ -z "${DATABASE_URL:-}" ]; then
    _esfu_list=postgres
  fi
  if [ -z "${REDIS_URL:-}" ]; then
    _esfu_list="${_esfu_list:+$_esfu_list }redis"
  fi
  printf '%s\n' "$_esfu_list"
}

# embedded_service_names <services>
# Echoes the human-readable list for the boot banner, or "nothing" when the
# space-separated <services> is empty.
embedded_service_names() {
  _esn_names=""
  _esn_nothing=1
  for _esn_name in $1; do
    _esn_nothing=0
    if [ -n "$_esn_names" ]; then
      _esn_names="$_esn_names + "
    fi
    case "$_esn_name" in
      postgres) _esn_names="${_esn_names}Postgres" ;;
      redis) _esn_names="${_esn_names}Redis" ;;
      *) _esn_names="${_esn_names}$_esn_name" ;;
    esac
  done
  if [ "$_esn_nothing" = 1 ]; then
    _esn_names=nothing
  fi
  printf '%s\n' "$_esn_names"
}

# embedded_apply_service_flags [services]
# Exports EMBEDDED_POSTGRES and EMBEDDED_REDIS as 1 (run it in the container) or
# 0 (use the external URL). Without an argument the services come from the
# current URLs, which is the entrypoint's rule. With one, it is what the
# container recorded at boot, which is what a docker exec shell needs.
embedded_apply_service_flags() {
  _easf_services="${1-$(embedded_services_from_urls)}"
  case " $_easf_services " in
    *" postgres "*) EMBEDDED_POSTGRES=1 ;;
    *) EMBEDDED_POSTGRES=0 ;;
  esac
  case " $_easf_services " in
    *" redis "*) EMBEDDED_REDIS=1 ;;
    *) EMBEDDED_REDIS=0 ;;
  esac
  export EMBEDDED_POSTGRES EMBEDDED_REDIS
}

# decide_run_mode [command...]
# Echoes "ai-worker" for a remote AI worker (SNAPOTTER_ROLE=ai-worker, or a
# command that runs remote_server.py), "embedded" when at least one database
# runs inside this container, or "external" when neither does, and returns 0.
# A worker has no database or queue, so it never boots the embedded ones (#6352).
# Each service follows its own URL:
# DATABASE_URL alone means external Postgres with the in-container Redis, and
# the reverse. EMBEDDED=0 forces both external, even with a URL unset, which is
# how the verification-only images run a command with no database at all.
# An unknown SNAPOTTER_ROLE returns 1, so a typo cannot boot the full app with
# embedded databases on a GPU box meant to be a worker.
decide_run_mode() {
  case "${SNAPOTTER_ROLE:-}" in
    "") ;;
    ai-worker)
      echo "ai-worker"
      return 0
      ;;
    *)
      printf 'FATAL: SNAPOTTER_ROLE=%s is not a known role. Leave it unset for the app, or set it to ai-worker.\n' \
        "$SNAPOTTER_ROLE" >&2
      return 1
      ;;
  esac
  if ai_worker_command_requested "$@"; then
    echo "ai-worker"
    return 0
  fi
  if [ "${EMBEDDED:-auto}" = "0" ]; then
    echo "external"
    return 0
  fi
  if [ -z "${DATABASE_URL:-}" ] || [ -z "${REDIS_URL:-}" ]; then
    echo "embedded"
    return 0
  fi
  echo "external"
  return 0
}

# Remote AI worker (#6352).
# A GPU box running only packages/ai/python/remote_server.py for a SnapOtter
# instance elsewhere (AI_REMOTE_URL on that instance). It keeps the volume
# setup, PUID/PGID and the AI venv bootstrap, and skips Postgres, Redis and the
# Node app.
# shellcheck disable=SC2034 # read by the scripts that source this file
AI_WORKER_SCRIPT=/app/packages/ai/python/remote_server.py
# shellcheck disable=SC2034 # read by the scripts that source this file
AI_WORKER_PRELOAD_SCRIPT=/app/packages/ai/python/worker_preload.py
# shellcheck disable=SC2034 # read by the scripts that source this file
AI_WORKER_DEFAULT_PORT=13590
# Where the entrypoint records a worker's run mode and bound port for the image
# HEALTHCHECK, which runs in a fresh shell and cannot see the command arguments.
# /run is wiped on every container start; a non-root container may not be able to
# write it, and the health check then falls back to the environment.
# shellcheck disable=SC2034 # read by the scripts that source this file
AI_WORKER_STATE_FILE=/run/snapotter-ai-worker

# ai_worker_command_requested [command...]
# Returns 0 when the command runs remote_server.py, so an operator who overrides
# the command instead of setting SNAPOTTER_ROLE still gets a worker boot.
ai_worker_command_requested() {
  for _awcr_arg in "$@"; do
    case "$_awcr_arg" in
      remote_server.py | */remote_server.py) return 0 ;;
    esac
  done
  return 1
}

# ai_worker_is_default_command [command...]
# Returns 0 for no command or the image's own CMD (the Node API), which a worker
# replaces with remote_server.py. Anything else, a shell for debugging say, is
# the operator's choice and runs as given.
ai_worker_is_default_command() {
  [ "$#" -eq 0 ] && return 0
  [ "$1" = "node" ] || return 1
  for _awidc_arg in "$@"; do
    [ "$_awidc_arg" = "dist/index.js" ] && return 0
  done
  return 1
}

# ai_worker_bind_host [command...]
# Echoes the address remote_server.py will bind: the --host argument when the
# command has one, otherwise AI_REMOTE_HOST, otherwise the script's own default.
ai_worker_bind_host() {
  _awbh_host="${AI_REMOTE_HOST:-127.0.0.1}"
  _awbh_next=0
  for _awbh_arg in "$@"; do
    if [ "$_awbh_next" = 1 ]; then
      _awbh_host="$_awbh_arg"
      _awbh_next=0
      continue
    fi
    case "$_awbh_arg" in
      --host) _awbh_next=1 ;;
      --host=*) _awbh_host="${_awbh_arg#--host=}" ;;
    esac
  done
  printf '%s\n' "$_awbh_host"
}

# ai_worker_bind_port [command...]
# Echoes the port remote_server.py will bind: the --port argument when the
# command has one, otherwise AI_REMOTE_PORT, otherwise the script's own default.
ai_worker_bind_port() {
  _awbp_port="${AI_REMOTE_PORT:-$AI_WORKER_DEFAULT_PORT}"
  _awbp_next=0
  for _awbp_arg in "$@"; do
    if [ "$_awbp_next" = 1 ]; then
      _awbp_port="$_awbp_arg"
      _awbp_next=0
      continue
    fi
    case "$_awbp_arg" in
      --port) _awbp_next=1 ;;
      --port=*) _awbp_port="${_awbp_arg#--port=}" ;;
    esac
  done
  printf '%s\n' "$_awbp_port"
}

# ai_worker_host_is_loopback <host>
# Mirrors is_loopback_host in remote_server.py for the shapes operators write.
ai_worker_host_is_loopback() {
  _awhil_host="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  _awhil_host="${_awhil_host#[}"
  _awhil_host="${_awhil_host%]}"
  case "$_awhil_host" in
    localhost | ::1 | 127.*) return 0 ;;
  esac
  return 1
}

# ai_worker_check_token [command...]
# remote_server.py refuses a non-loopback bind without AI_REMOTE_TOKEN and
# exits with a traceback, which a restart policy turns into a crash loop. Fail
# once, before the bundle preload downloads anything, with the fix spelled out.
ai_worker_check_token() {
  _awct_host="$(ai_worker_bind_host "$@")"
  if ai_worker_host_is_loopback "$_awct_host"; then
    return 0
  fi
  if [ -n "$(printf '%s' "${AI_REMOTE_TOKEN:-}" | tr -d '[:space:]')" ]; then
    return 0
  fi
  printf 'FATAL: the AI worker binds %s, which other machines can reach, but AI_REMOTE_TOKEN is empty.\n' \
    "$_awct_host" >&2
  printf '  Set AI_REMOTE_TOKEN (or AI_REMOTE_TOKEN_FILE) to a long random secret, and the same\n' >&2
  printf '  value on the SnapOtter instance that points AI_REMOTE_URL at this worker.\n' >&2
  printf '  Generate one with: openssl rand -hex 32\n' >&2
  return 1
}

# ai_worker_preload <command...>
# Runs <command> (the DB-free bundle preload) when AI_PRELOAD_BUNDLES is set,
# and returns its status. The entrypoint is PID 1 while it runs, and PID 1 has
# no default signal handlers, so `docker stop` is forwarded to the preload
# rather than ignored until the SIGKILL. A stopped preload returns non-zero so
# the caller never starts the server afterwards.
ai_worker_preload() {
  if [ -z "$(printf '%s' "${AI_PRELOAD_BUNDLES:-}" | tr -d '[:space:]')" ]; then
    return 0
  fi
  # Install the traps before starting the child: a signal that lands between
  # the fork and the trap would otherwise hit the default action (#6692).
  _awp_pid=
  _awp_sig=
  trap '_awp_sig=TERM; [ -z "$_awp_pid" ] || kill -TERM "$_awp_pid" 2>/dev/null' TERM
  trap '_awp_sig=INT; [ -z "$_awp_pid" ] || kill -INT "$_awp_pid" 2>/dev/null' INT
  "$@" &
  _awp_pid=$!
  # Forward a signal that arrived before the child's PID was known.
  if [ -n "$_awp_sig" ]; then
    kill -"$_awp_sig" "$_awp_pid" 2>/dev/null
  fi
  while :; do
    _awp_status=0
    wait "$_awp_pid" || _awp_status=$?
    # wait returns early when a trapped signal arrives; keep waiting for the
    # child to finish its cleanup.
    kill -0 "$_awp_pid" 2>/dev/null || break
  done
  trap - TERM INT
  if [ -n "$_awp_sig" ] && [ "$_awp_status" = 0 ]; then
    _awp_status=143
  fi
  return "$_awp_status"
}

# ai_worker_state_write <file> <port>
# Records the AI worker's bound port for readers outside this process. Best
# effort like embedded_service_state_write: a non-root container cannot always
# write /run, and the health check falls back to the environment when the record
# is missing, so a failed write warns instead of failing the boot.
ai_worker_state_write() {
  if [ -z "$1" ]; then
    printf 'WARNING: ai_worker_state_write needs a path; skipping the worker record.\n' >&2
    return 0
  fi
  if ! printf 'ai-worker %s\n' "${2:-}" > "$1" 2>/dev/null; then
    printf 'WARNING: could not record the AI worker port in %s.\n' "$1" >&2
  fi
  return 0
}

# read_ai_worker_state <file>
# Echoes the recorded worker port, or returns 1 when the file is missing or is
# not an "ai-worker <port>" record.
read_ai_worker_state() {
  if [ ! -r "$1" ]; then
    return 1
  fi
  _raws_mode=""
  _raws_port=""
  _raws_extra=""
  IFS=' ' read -r _raws_mode _raws_port _raws_extra < "$1" || true
  if [ "$_raws_mode" != "ai-worker" ] || [ -n "$_raws_extra" ]; then
    return 1
  fi
  case "$_raws_port" in
    "" | *[!0-9]* | 0*) return 1 ;;
  esac
  if [ "${#_raws_port}" -gt 5 ] || [ "$_raws_port" -gt 65535 ]; then
    return 1
  fi
  printf '%s\n' "$_raws_port"
}

# ai_worker_healthcheck_url
# Echoes the URL the image HEALTHCHECK probes: a worker booted by the entrypoint
# uses the port it bound (from the state file, or the environment when the
# record is missing); anything else uses the app health route.
ai_worker_healthcheck_url() {
  _ahcu_port=""
  if [ -r "$AI_WORKER_STATE_FILE" ]; then
    _ahcu_port="$(read_ai_worker_state "$AI_WORKER_STATE_FILE")" || _ahcu_port=""
  fi
  if [ -z "$_ahcu_port" ] && [ "${SNAPOTTER_ROLE:-}" = "ai-worker" ]; then
    _ahcu_port="${AI_REMOTE_PORT:-$AI_WORKER_DEFAULT_PORT}"
  fi
  if [ -n "$_ahcu_port" ]; then
    printf 'http://localhost:%s/livez\n' "$_ahcu_port"
  else
    printf 'http://localhost:%s/api/v1/health\n' "${PORT:-1349}"
  fi
}

# Which services this boot runs in the container, for tools that run outside the
# entrypoint. A `docker exec` shell gets the image's environment, not the
# entrypoint's, so snapotter-admin cannot tell an external Redis from an
# embedded one there; this file can. /run is wiped on every container start and
# rewritten here before s6 takes over.
# shellcheck disable=SC2034 # read by the scripts that source this file
EMBEDDED_SERVICE_STATE_FILE=/run/snapotter-embedded-services

# embedded_service_state_write <file> <services>
# Records the space-separated <services> for readers outside this process.
# Best effort: the file only helps snapotter-admin, and /run being unwritable is
# already fatal for s6, so it warns instead of adding a second failure.
embedded_service_state_write() {
  if [ -z "$1" ]; then
    printf 'WARNING: embedded_service_state_write needs a path; skipping the service record.\n' >&2
    return 0
  fi
  if ! printf '%s\n' "${2:-}" > "$1" 2>/dev/null; then
    printf 'WARNING: could not record the in-container services in %s.\n' "$1" >&2
  fi
  return 0
}

# read_embedded_service_state <file>
# Echoes what a running container recorded at boot. With no record, falls back
# to the caller's URLs, which is what a container started before this file
# existed needs.
read_embedded_service_state() {
  if [ -r "$1" ]; then
    cat "$1"
    return 0
  fi
  embedded_services_from_urls
}

# embedded_disable_service <s6-rc.d dir> <service>...
# Drops services from the tree s6-rc-compile reads at boot. Removing the
# definition, the user-bundle entry and every dependency on it is what keeps an
# external database from getting a container-local server: s6-rc pulls a
# dependency in even when it is absent from the bundle. Removing only the bundle
# entry would still start Postgres because the app's oneshot depends on it.
embedded_disable_service() {
  _eds_dir="$1"
  shift
  if [ ! -d "$_eds_dir/user/contents.d" ]; then
    printf 'FATAL: %s is not an s6 service tree, so the external databases cannot be detached.\n' \
      "$_eds_dir" >&2
    return 1
  fi
  for _eds_name in "$@"; do
    rm -f "$_eds_dir/user/contents.d/$_eds_name" || return 1
    # ${var:?} so a caller that passed an empty directory or service name can
    # never turn this into `rm -rf /`.
    rm -rf "${_eds_dir:?}/${_eds_name:?}" || return 1
    for _eds_dep in "$_eds_dir"/*/dependencies.d/"$_eds_name"; do
      if [ -e "$_eds_dep" ]; then
        rm -f "$_eds_dep" || return 1
      fi
    done
  done
  unset _eds_dir _eds_name _eds_dep
  return 0
}

# embedded_prune_s6_services <s6-rc.d dir>
# Detaches the in-container service for each database the operator pointed at an
# external URL, using the EMBEDDED_POSTGRES / EMBEDDED_REDIS flags. Call it
# before exec /init, because s6-overlay compiles this tree at container start.
embedded_prune_s6_services() {
  if [ "${EMBEDDED_POSTGRES:-1}" = 0 ]; then
    embedded_disable_service "$1" postgres postgres-init postgres-ready || return 1
  fi
  if [ "${EMBEDDED_REDIS:-1}" = 0 ]; then
    embedded_disable_service "$1" redis redis-ready || return 1
  fi
  return 0
}

# embedded_requires_root <uid>
# An in-container database needs root to initdb, chown PGDATA, run Postgres as
# the postgres user, and s6-setuidgid per service. Arbitrary-UID runtimes
# (OpenShift, Kubernetes runAsNonRoot, `docker run --user`) cannot do this.
# Returns 0 when uid is 0, otherwise prints guidance and returns 1.
embedded_requires_root() {
  _err_uid="$1"
  if [ "$_err_uid" = "0" ]; then
    return 0
  fi
  echo "FATAL: embedded mode needs root to run the in-container database (uid=$_err_uid)." >&2
  echo "Run the container as root (the default), or use the Compose 3-container stack," >&2
  echo "or set both DATABASE_URL and REDIS_URL to point at external services." >&2
  return 1
}

# sqlite_autodetect_path <data_dir>
# Echoes the SQLite path the app should import on first boot, or empty. An
# explicit SQLITE_MIGRATE_PATH always wins. Otherwise, if <data_dir>/snapotter.db
# exists (a 1.x single-container database), echo it so embedded mode upgrades in
# place. The importer itself no-ops when the target Postgres is non-empty, so a
# second boot does not re-import.
sqlite_autodetect_path() {
  _sap_dir="$1"
  if [ -n "${SQLITE_MIGRATE_PATH:-}" ]; then
    echo "$SQLITE_MIGRATE_PATH"
    return 0
  fi
  if [ -f "$_sap_dir/snapotter.db" ]; then
    echo "$_sap_dir/snapotter.db"
    return 0
  fi
  echo ""
}

# check_pg_version <pgdata> <installed_major>
# Guards against a silent major-version mismatch. If <pgdata>/PG_VERSION exists
# and its major differs from <installed_major>, print actionable guidance and
# return 1 (never auto-pg_upgrade, never overwrite). Returns 0 when it matches or
# when the data dir is fresh (no PG_VERSION yet).
check_pg_version() {
  _cpv_data="$1"
  _cpv_installed="$2"
  if [ ! -f "$_cpv_data/PG_VERSION" ]; then
    return 0
  fi
  _cpv_found="$(tr -d '[:space:]' < "$_cpv_data/PG_VERSION" 2>/dev/null)"
  if [ "$_cpv_found" = "$_cpv_installed" ]; then
    return 0
  fi
  echo "FATAL: $_cpv_data was created by PostgreSQL $_cpv_found, but this image ships PostgreSQL $_cpv_installed." >&2
  echo "Major-version upgrades are a manual procedure (pg_dump from the old major, restore into the new)." >&2
  echo "See the embedded-mode upgrade docs. Refusing to start to avoid data corruption." >&2
  return 1
}

# pgdata_filesystem_type <path>
# Echoes the filesystem type holding <path> (or its parent when it does not
# exist yet), or an empty line when the platform cannot tell.
pgdata_filesystem_type() {
  _pft_path="$1"
  if [ ! -e "$_pft_path" ]; then
    _pft_path="$(dirname "$_pft_path")"
  fi
  stat -f -c %T "$_pft_path" 2>/dev/null || printf '\n'
}

# check_pgdata_filesystem <path>
# Stops an initdb on SMB/CIFS, which cannot support the POSIX semantics
# PostgreSQL needs, and warns on other network filesystems, where it is
# unsupported and can corrupt data under load. Azure Container Apps mounts
# persistent volumes over SMB, so without this the first boot fails deep inside
# initdb with nothing pointing at the filesystem or at DATABASE_URL (#1104).
check_pgdata_filesystem() {
  _cpf_type="$(pgdata_filesystem_type "$1")"
  case "$_cpf_type" in
    smb* | cifs*)
      printf 'FATAL: %s is on the "%s" filesystem, and PostgreSQL cannot run its data directory on SMB/CIFS.\n' \
        "$1" "$_cpf_type" >&2
      printf 'Azure Container Apps and other platforms mount persistent storage over SMB. Point\n' >&2
      printf 'DATABASE_URL at a managed PostgreSQL instead; the in-container Redis can stay. Or\n' >&2
      printf 'move the data directory to a local, block-backed volume.\n' >&2
      return 1
      ;;
    nfs* | 9p | afs | fuse*)
      printf 'WARNING: %s is on the "%s" filesystem. PostgreSQL does not support its data directory\n' \
        "$1" "$_cpf_type" >&2
      printf 'on network filesystems and can corrupt it under load. Point DATABASE_URL at a\n' >&2
      printf 'managed PostgreSQL if this instance holds data you care about.\n' >&2
      ;;
  esac
  return 0
}

# embedded_port <name> <value>
# Echoes <value> when it is a whole number from 1 to 65535, otherwise prints a
# fatal message naming <name> and returns 1. The embedded database ports are
# configurable for a container on the host network, where 5432 or 6379 may
# already be taken; the defaults stay 5432 and 6379.
embedded_port() {
  _ep_name="$1"
  _ep_value="$2"
  case "$_ep_value" in
    "" | *[!0-9]* | 0*) _ep_ok=no ;;
    *) _ep_ok=yes ;;
  esac
  if [ "$_ep_ok" = yes ] && { [ "${#_ep_value}" -gt 5 ] || [ "$_ep_value" -gt 65535 ]; }; then
    _ep_ok=no
  fi
  if [ "$_ep_ok" = no ]; then
    printf 'FATAL: %s must be a port number from 1 to 65535, not "%s".\n' \
      "$_ep_name" "$_ep_value" >&2
    return 1
  fi
  printf '%s\n' "$_ep_value"
}

# Per-install database passwords (EMBEDDED_DB_PASSWORDS=1). Without a private
# network namespace, such as with --network host, other local programs can
# reach 127.0.0.1, so the fixed passwords and trust auth that are safe behind
# Docker's network namespace are not. An install is secured once
# EMBEDDED_DB_SECRETS_DIR exists, even if the variable is later unset, and from
# then on every secret has to be valid: a missing or broken one stops whatever
# needs it instead of falling back to trust, the fixed passwords or an open
# Redis.
# shellcheck disable=SC2034 # read by the scripts that source this file
EMBEDDED_DB_SECRETS_DIR=/data/.embedded-db-secrets
EMBEDDED_DB_SECRET_NAMES="pg-owner pg-app redis"

# embedded_db_passwords_requested
# Echoes 1 when EMBEDDED_DB_PASSWORDS is 1, or 0 when it is unset, empty or 0.
# Any other value prints a fatal message and returns 1, so a setting such as
# `true` can't leave an install on trust auth without anyone noticing.
embedded_db_passwords_requested() {
  case "${EMBEDDED_DB_PASSWORDS:-}" in
    "" | 0) printf '0\n' ;;
    1) printf '1\n' ;;
    *)
      printf 'FATAL: EMBEDDED_DB_PASSWORDS must be 1 or 0, not "%s".\n' "$EMBEDDED_DB_PASSWORDS" >&2
      return 1
      ;;
  esac
}

# embedded_db_secured <dir>: returns 0 when <dir> exists, in any form, which
# makes the install a secured one.
embedded_db_secured() {
  [ -e "$1" ] || [ -L "$1" ]
}

# embedded_secret_ok <value>: returns 0 when <value> is exactly 64 lowercase hex
# characters, the only form a secret may take, because it is spliced into SQL
# and connection URLs unquoted.
embedded_secret_ok() {
  case "$1" in
    "" | *[!0-9a-f]*) return 1 ;;
  esac
  [ "${#1}" -eq 64 ]
}

# ensure_embedded_db_secrets <dir>: run on every boot of a secured install.
# Creates whichever secrets are missing, as 64 hex characters from /dev/urandom,
# and refuses one that is there but unusable. It also takes the directory back:
# booting with external databases hands all of /data to the app user, so the
# directory and its files go back to the account running the boot (root in the
# image), 700 and 600. g-s as well as 700: a directory made under the image's
# setgid /data inherits the bit, and GNU chmod keeps it through `chmod 700`.
ensure_embedded_db_secrets() {
  _ees_dir="$1"
  if [ -L "$_ees_dir" ]; then
    printf 'FATAL: %s has to be a directory, not a symbolic link.\n' "$_ees_dir" >&2
    return 1
  fi
  if ! mkdir -p "$_ees_dir" || ! chown -R "$(id -u):$(id -g)" "$_ees_dir" ||
    ! chmod 700 "$_ees_dir" || ! chmod g-s "$_ees_dir"; then
    printf 'FATAL: could not create %s for the embedded database passwords.\n' "$_ees_dir" >&2
    return 1
  fi
  for _ees_name in $EMBEDDED_DB_SECRET_NAMES; do
    _ees_file="$_ees_dir/$_ees_name"
    if [ -e "$_ees_file" ] || [ -L "$_ees_file" ]; then
      (read_embedded_secret "$_ees_dir" "$_ees_name" > /dev/null) || return 1
      chmod 600 "$_ees_file" || return 1
      continue
    fi
    # Removed first, so a leftover file or link by that name can't redirect the
    # write, and checked before the rename, so a failed read of /dev/urandom
    # can't leave an empty secret behind.
    _ees_tmp="$_ees_dir/.$_ees_name.tmp"
    rm -f "$_ees_tmp"
    if ! (umask 077 && od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$_ees_tmp") ||
      ! embedded_secret_ok "$(cat "$_ees_tmp" 2>/dev/null)" ||
      ! mv "$_ees_tmp" "$_ees_file"; then
      rm -f "$_ees_tmp"
      printf 'FATAL: could not write the embedded %s password in %s.\n' "$_ees_name" "$_ees_dir" >&2
      return 1
    fi
  done
  return 0
}

# read_embedded_secret <dir> <name>: echoes the secret, which has to be a
# regular file of exactly 64 lowercase hex characters. Anything else is refused,
# and the message says how to recover: every boot generates the secrets that
# are missing and applies them all again.
read_embedded_secret() {
  _res_file="$1/$2"
  if [ ! -e "$_res_file" ] && [ ! -L "$_res_file" ]; then
    printf 'FATAL: %s is missing. Restart the container: every boot generates missing passwords and applies them.\n' \
      "$_res_file" >&2
    return 1
  fi
  _res_value=""
  if [ -f "$_res_file" ] && [ ! -L "$_res_file" ]; then
    _res_value="$(cat "$_res_file" 2>/dev/null)" || _res_value=""
  fi
  if ! embedded_secret_ok "$_res_value"; then
    printf 'FATAL: %s is not a valid embedded database password (a file of 64 lowercase hex characters). It is safe to delete it and restart the container: every boot generates missing passwords and applies them.\n' \
      "$_res_file" >&2
    return 1
  fi
  printf '%s\n' "$_res_value"
}

# write_embedded_pg_hba <pgdata>: replaces pg_hba.conf with the secured rules.
# Local socket connections stay trusted, because the socket is only reachable
# from inside the container. TCP takes the two app roles with scram-sha-256 and
# nothing else. On a data dir created by 2.3.0 or later the superuser is
# `postgres`, which has no password, so it cannot log in over TCP at all. On an
# older one `snapotter` is the bootstrap superuser, and its per-install password
# is what guards that login.
write_embedded_pg_hba() {
  _wph_tmp="$1/pg_hba.conf.tmp"
  # Removed first, so a leftover file or link by that name can't redirect the write.
  rm -f "$_wph_tmp"
  if ! printf '%s\n' \
    "# Managed by SnapOtter (EMBEDDED_DB_PASSWORDS). Rewritten on every boot." \
    "local all all trust" \
    "host snapotter snapotter,snapotter_app 127.0.0.1/32 scram-sha-256" \
    > "$_wph_tmp" || ! mv "$_wph_tmp" "$1/pg_hba.conf"; then
    rm -f "$_wph_tmp"
    printf 'FATAL: could not write %s/pg_hba.conf.\n' "$1" >&2
    return 1
  fi
}

# write_embedded_redis_conf <file> <secrets_dir>: the config file redis-server
# reads first. A secured install gets requirepass here, not on the command line,
# because /proc/<pid>/cmdline is readable by every local user. s6 runs this
# again whenever Redis restarts, long after the boot checked the secrets, so a
# secret that has gone missing since then stops Redis instead of opening it.
# That holds even when the whole directory went: the boot exports REDISCLI_AUTH
# only for a secured install, and s6 passes it on to every restart.
write_embedded_redis_conf() {
  if [ -z "$2" ]; then
    printf 'FATAL: write_embedded_redis_conf needs the secrets directory.\n' >&2
    return 1
  fi
  if embedded_db_secured "$2" || [ -n "${REDISCLI_AUTH:-}" ]; then
    _wrc_pw="$(read_embedded_secret "$2" redis)" || return 1
    (umask 077 && printf 'requirepass %s\n' "$_wrc_pw" > "$1") || return 1
  else
    (umask 077 && printf '' > "$1") || return 1
  fi
}

# export_embedded_db_env <secrets_dir>
# Validates the ports of the databases that run inside the container (unset or
# empty means 5432 and 6379) and exports them, with the URLs the app reaches
# those databases through. A service the operator pointed at an external URL is
# left alone: its URL stays as the operator set it, and its port is not read.
# EMBEDDED_POSTGRES / EMBEDDED_REDIS state which is which; when they are unset
# the URLs decide, which is the entrypoint's rule. A secured install
# (<secrets_dir> exists) gets its per-install passwords and fails without the
# ones it needs. The entrypoint calls it before s6 starts. snapotter-admin calls
# it too, because a `docker exec` shell never sees the entrypoint's exports.
# Nothing is set until everything has passed, so a refusal leaves the caller's
# variables as they were.
export_embedded_db_env() {
  if [ -z "$1" ]; then
    printf 'FATAL: export_embedded_db_env needs the secrets directory.\n' >&2
    return 1
  fi
  _eede_pg="${EMBEDDED_POSTGRES:-}"
  _eede_redis="${EMBEDDED_REDIS:-}"
  if [ -z "$_eede_pg" ] || [ -z "$_eede_redis" ]; then
    embedded_apply_service_flags
    _eede_pg="$EMBEDDED_POSTGRES"
    _eede_redis="$EMBEDDED_REDIS"
  fi
  _eede_pg_port=""
  _eede_redis_port=""
  if [ "$_eede_pg" = 1 ]; then
    _eede_pg_port="$(embedded_port EMBEDDED_PG_PORT "${EMBEDDED_PG_PORT:-5432}")" || return 1
  fi
  if [ "$_eede_redis" = 1 ]; then
    _eede_redis_port="$(embedded_port EMBEDDED_REDIS_PORT "${EMBEDDED_REDIS_PORT:-6379}")" ||
      return 1
  fi
  # Otherwise Redis takes the port first and Postgres retries the bind until its
  # readiness timeout runs out, ten minutes by default, before the boot fails.
  if [ "$_eede_pg" = 1 ] && [ "$_eede_redis" = 1 ] && [ "$_eede_pg_port" = "$_eede_redis_port" ]; then
    printf 'FATAL: EMBEDDED_PG_PORT and EMBEDDED_REDIS_PORT are both %s; they need different ports.\n' \
      "$_eede_pg_port" >&2
    return 1
  fi
  _eede_owner=""
  _eede_app=""
  _eede_redis_pw=""
  if embedded_db_secured "$1"; then
    if [ "$_eede_pg" = 1 ]; then
      _eede_owner="$(read_embedded_secret "$1" pg-owner)" || return 1
      _eede_app="$(read_embedded_secret "$1" pg-app)" || return 1
    fi
    if [ "$_eede_redis" = 1 ]; then
      _eede_redis_pw="$(read_embedded_secret "$1" redis)" || return 1
    fi
  elif [ "$_eede_pg" = 1 ]; then
    # The fixed passwords the bootstrap gives both roles, which trust auth never
    # checks.
    _eede_owner=snapotter
    _eede_app=snapotter_app
  fi
  # Same split as the Compose stack: requests are served by the DML-only
  # snapotter_app role, and only the short-lived boot connection uses the
  # database owner. Both roles are created by the first-boot bootstrap; on a
  # data dir from before the split the app creates snapotter_app itself at boot.
  if [ "$_eede_pg" = 1 ]; then
    export EMBEDDED_PG_PORT="$_eede_pg_port"
    export DATABASE_URL="postgres://snapotter_app:${_eede_app}@127.0.0.1:${EMBEDDED_PG_PORT}/snapotter"
    export DATABASE_MIGRATION_URL="postgres://snapotter:${_eede_owner}@127.0.0.1:${EMBEDDED_PG_PORT}/snapotter"
  fi
  if [ "$_eede_redis" = 1 ]; then
    export EMBEDDED_REDIS_PORT="$_eede_redis_port"
    if [ -n "$_eede_redis_pw" ]; then
      export REDIS_URL="redis://:${_eede_redis_pw}@127.0.0.1:${EMBEDDED_REDIS_PORT}"
      # redis-cli reads REDISCLI_AUTH, so the readiness probe authenticates
      # without -a, which would put the password on its command line.
      export REDISCLI_AUTH="$_eede_redis_pw"
    else
      export REDIS_URL="redis://127.0.0.1:${EMBEDDED_REDIS_PORT}"
      # An inherited value would make write_embedded_redis_conf treat this
      # install as secured.
      unset REDISCLI_AUTH
    fi
  fi
  unset _eede_pg _eede_redis _eede_pg_port _eede_redis_port _eede_owner _eede_app _eede_redis_pw
}

# exec_with_server_env <command> [args...]
# Runs <command> in place of the shell with an explicit allowlist of the
# environment a database server needs: PATH, and LANG and TZ when the container
# sets them. Everything else is dropped. That keeps app secrets (including the
# ones resolved from a *_FILE mount), cookies and connection URLs out of the
# server's inherited environment, which any account with the server's UID can
# read in /proc/<pid>/environ, on the host as well as in the container. An
# allowlist, not a denylist, so adding an app variable never needs a change here.
#
# A caller that has to keep running (the first-boot bootstrap) puts the call in
# a subshell or a pipeline stage, so this exec replaces only that child.
exec_with_server_env() {
  _ewse_path="${PATH:-/command:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}"
  exec env -i PATH="$_ewse_path" ${LANG:+LANG="$LANG"} ${TZ:+TZ="$TZ"} "$@"
}

# embedded_setup_db_env
# Everything embedded mode exports before the services start: EMBEDDED_MODE, the
# per-service flags, the per-install secrets when they are asked for or already
# in use, the database URLs (export_embedded_db_env) and the 1.x SQLite import
# path. The entrypoint calls it after its root check; another init that runs the
# same service graph can call it too. Returns 1 on a refusal, after printing why.
# Its caller's `|| exit 1` turns off set -e in here, so every step that can
# fail returns explicitly.
#
# The per-service flags are set from the operator's URLs before
# export_embedded_db_env rewrites them, so a URL that was unset still marks that
# service as embedded once it points at loopback.
#
# Per-install passwords are generated when asked for, then used on every boot
# while the secrets directory exists. A secret missing from it is generated
# again, so Redis can't come up open while Postgres still demands the old
# passwords.
embedded_setup_db_env() {
  EMBEDDED_MODE=1
  export EMBEDDED_MODE
  embedded_apply_service_flags || return 1
  _esde_on="$(embedded_db_passwords_requested)" || return 1
  if [ "$_esde_on" = 1 ] || embedded_db_secured "$EMBEDDED_DB_SECRETS_DIR"; then
    ensure_embedded_db_secrets "$EMBEDDED_DB_SECRETS_DIR" || return 1
  fi
  export_embedded_db_env "$EMBEDDED_DB_SECRETS_DIR" || return 1
  # 1.x single-container upgrade: auto-import /data/snapotter.db on first boot
  # unless the operator set an explicit path. Importer no-ops on a non-empty DB.
  # Only the embedded Postgres imports it; an external one is the operator's.
  if [ "$EMBEDDED_POSTGRES" = 1 ]; then
    SQLITE_MIGRATE_PATH="$(sqlite_autodetect_path "${DATA_DIR:-/data}")" || return 1
    export SQLITE_MIGRATE_PATH
  fi
  unset _esde_on
}

# bootstrap_ai_venv <base_venv> <ai_dir> <reseed_command>
# Seeds <ai_dir>/venv from the image's <base_venv> on first run, and again when
# the image's stamp (<base_venv>/.venv-version, a hash of `pip freeze`) differs
# from the copy's, so upgraded base packages take effect. Otherwise it repairs
# the copied venv's paths. <reseed_command> does the copy (reseed-ai-venv.sh
# in the image). Installed bundles lived in the old venv, so a reseed resets
# installed.json; models in <ai_dir>/models survive. Needs entrypoint-lib.sh
# sourced first (rewrite_venv_paths). Returns 1 when any step fails. A caller's
# `|| exit 1` turns off set -e inside this function, so each step that used to
# abort the boot inline carries its own `|| return 1`.
bootstrap_ai_venv() {
  _bav_base="$1"
  _bav_venv="$2/venv"
  _bav_tmp="$2/venv.bootstrapping"
  if [ -d "$_bav_tmp" ]; then
    echo "Cleaning up interrupted venv bootstrap..."
    rm -rf "$_bav_tmp" || return 1
  fi
  if [ ! -d "$_bav_base" ]; then
    return 0
  fi
  _bav_need=false
  # The non-root preflight in entrypoint.sh runs `mkdir -p` with
  # "$DD/ai/venv" before this function, so a first start on an empty volume
  # arrives with the directory present and empty. Treat that as a first run:
  # comparing stamps against an empty directory would report an upgrade.
  _bav_venv_empty=false
  if [ -d "$_bav_venv" ] && [ -z "$(ls -A "$_bav_venv" 2>/dev/null)" ]; then
    _bav_venv_empty=true
  fi
  if [ ! -d "$_bav_venv" ] || [ "$_bav_venv_empty" = true ]; then
    _bav_need=true
    echo "First run: bootstrapping AI venv from base image..."
  elif [ -f "$_bav_base/.venv-version" ]; then
    _bav_image="$(cat "$_bav_base/.venv-version")" || return 1
    _bav_current=""
    if [ -f "$_bav_venv/.venv-version" ]; then
      _bav_current="$(cat "$_bav_venv/.venv-version")" || return 1
    fi
    if [ "$_bav_current" != "$_bav_image" ]; then
      _bav_need=true
      echo "Base venv updated (stamp mismatch): refreshing AI venv..."
    fi
  fi
  if [ "$_bav_need" = true ]; then
    "$3" || return 1
    if [ -f "$2/installed.json" ]; then
      _bav_had_bundles="$(python3 - "$2" <<'PY'
import json
import os
import sys

ai_dir = sys.argv[1]
installed_path = os.path.join(ai_dir, "installed.json")
pending_path = os.path.join(ai_dir, "pending-reinstall.json")
tmp_path = f"{pending_path}.tmp"

try:
    with open(installed_path, "r", encoding="utf-8") as f:
        installed = json.load(f)
except Exception:
    installed = {}

bundles = installed.get("bundles") if isinstance(installed, dict) else None
if not isinstance(bundles, dict) or not bundles:
    print("0")
    raise SystemExit(0)

existing = []
try:
    with open(pending_path, "r", encoding="utf-8") as f:
        pending_data = json.load(f)
        if isinstance(pending_data, dict) and isinstance(pending_data.get("bundles"), list):
            existing = [b for b in pending_data["bundles"] if isinstance(b, str) and b]
except Exception:
    existing = []

merged = list(dict.fromkeys(existing + [k for k in bundles.keys() if isinstance(k, str) and k]))
if merged:
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump({"bundles": merged}, f)
    os.replace(tmp_path, pending_path)
    print("1")
else:
    print("0")
PY
)" || return 1
      echo '{"bundles":{}}' > "$2/installed.json" || return 1
      if [ "$_bav_had_bundles" = "1" ]; then
        echo "WARNING: Installed AI feature bundles were reset after base venv upgrade. They will be reinstalled automatically on startup."
      fi
    fi
    echo "AI venv ready at $_bav_venv"
  elif [ -d "$_bav_venv" ]; then
    rewrite_venv_paths "$_bav_venv" "$_bav_base" "$_bav_venv" || return 1
  fi
  unset _bav_base _bav_venv _bav_tmp _bav_need _bav_image _bav_current _bav_venv_empty _bav_had_bundles
}

# wait_for_service <label> <timeout_seconds> <expect> <probe> [args...]
# Polls <probe> once a second until it exits 0 and, when <expect> is non-empty,
# its output contains that string. Returns 0 the moment that holds. On timeout it
# prints the probe's last output and returns 1, which fails the calling s6 oneshot
# so the container reports the problem instead of waiting forever (#962). Progress
# goes to stderr every 15s so a slow boot still looks alive.
#
# The deadline is wall clock, not an attempt count, because a probe that blocks
# makes those two very different numbers. Callers still owe their probe a
# per-attempt timeout so one wedged call cannot sit inside the window.
wait_for_service() {
  _wfs_label="$1"
  _wfs_given="$2"
  _wfs_expect="$3"
  shift 3

  # An unparseable timeout would make the deadline test below error rather than
  # compare, and `if` reads that as "not expired yet": the exact unbounded loop
  # this function exists to remove. So anything that is not 1..999999 whole
  # seconds is refused outright, seven digits included, since a value that large
  # overflows the arithmetic the same way a word does. There is deliberately no
  # "unlimited" value, so 0 is refused too, even though 0 means unlimited for the
  # runtime limits in .env.example.
  case "$_wfs_given" in
    "" | *[!0-9]* | 0* | [0-9][0-9][0-9][0-9][0-9][0-9][0-9]*)
      printf 'FATAL: %s readiness timeout must be 1 to 999999 whole seconds, not "%s".\n' \
        "$_wfs_label" "$_wfs_given" >&2
      return 1
      ;;
  esac
  _wfs_timeout="$_wfs_given"
  if [ "$#" -eq 0 ]; then
    printf 'FATAL: %s readiness was asked to wait with no probe to run.\n' "$_wfs_label" >&2
    return 1
  fi

  _wfs_start="$(date +%s)"
  _wfs_deadline=$((_wfs_start + _wfs_timeout))
  _wfs_notice=$((_wfs_start + 15))
  while :; do
    if _wfs_out="$("$@" 2>&1)"; then
      case "$_wfs_out" in
        *"$_wfs_expect"*) return 0 ;;
      esac
    fi
    _wfs_now="$(date +%s)"
    if [ "$_wfs_now" -ge "$_wfs_deadline" ]; then
      # printf, not echo: the image's /bin/sh is dash, whose echo eats backslash
      # escapes, and a `\c` anywhere in a database error would truncate the line
      # this whole change exists to preserve.
      printf 'FATAL: %s did not become ready within %ss. Last probe output:\n' \
        "$_wfs_label" "$_wfs_timeout" >&2
      if [ -n "$_wfs_out" ]; then
        printf '  %s\n' "$_wfs_out" >&2
      else
        printf '  (the probe printed nothing)\n' >&2
      fi
      return 1
    fi
    if [ "$_wfs_now" -ge "$_wfs_notice" ]; then
      printf 'Waiting for %s... %ss\n' "$_wfs_label" "$((_wfs_now - _wfs_start))" >&2
      _wfs_notice=$((_wfs_now + 15))
    fi
    sleep 1
  done
}

# redis_ready / postgres_ready
# The gates the s6 tree puts between each embedded database and the app. Both are
# bounded, so a database that never answers fails the boot with a message naming
# it instead of leaving the container up with nothing serving. The defaults sit
# far above a healthy boot: Redis answers PING once it has loaded its append-only
# file, and Postgres is only polled after postgres-init finished initdb, so what
# is left there is server start plus any crash recovery.
#
# Both probes carry -t so a database that accepts the connection and then goes
# quiet cannot park inside a single attempt. redis-cli defaults to no timeout at
# all, which would swallow the deadline entirely.
redis_ready() {
  wait_for_service Redis "${EMBEDDED_REDIS_TIMEOUT_S:-180}" PONG \
    redis-cli -t 2 -h 127.0.0.1 -p "${EMBEDDED_REDIS_PORT:-6379}" ping && return 0
  printf 'Set EMBEDDED_REDIS_TIMEOUT_S (whole seconds) higher if the host is only slow.\n' >&2
  return 1
}

postgres_ready() {
  wait_for_service PostgreSQL "${EMBEDDED_POSTGRES_TIMEOUT_S:-600}" "" \
    pg_isready -t 2 -h 127.0.0.1 -p "${EMBEDDED_PG_PORT:-5432}" -U snapotter -d snapotter && return 0
  printf 'Set EMBEDDED_POSTGRES_TIMEOUT_S (whole seconds) higher if the host is only slow.\n' >&2
  return 1
}

# mark_snapotter_ready <api_pid>
# Polls the local /api/v1/health endpoint while <api_pid> stays alive and writes
# SNAPOTTER_READY_FILE (/run/s6/snapotter-ready by default) as soon as the API
# answers HTTP 200 with `"status":"healthy"`. /run/s6 is wiped by s6-overlay
# preinit on every container boot, so the file's presence tells snapotter_finish
# that this container's API completed its initial startup at least once (#2267).
mark_snapotter_ready() {
  _msr_pid="$1"
  _msr_file="${SNAPOTTER_READY_FILE:-/run/s6/snapotter-ready}"
  if [ -f "$_msr_file" ]; then
    return 0
  fi
  if [ -z "$_msr_pid" ]; then
    return 1
  fi
  while kill -0 "$_msr_pid" 2>/dev/null; do
    if _msr_out="$(curl --noproxy '*' -sf --max-time 2 \
      "http://127.0.0.1:${PORT:-1349}/api/v1/health" 2>/dev/null)"; then
      case "$_msr_out" in
        *'"status":"healthy"'*)
          # printf, not `:`: in dash (the image's /bin/sh), `:` is a POSIX
          # special built-in whose redirection failure aborts the whole shell
          # with status 2 before `if !` can run the warning branch.
          if ! printf '' > "$_msr_file" 2>/dev/null; then
            printf 'WARNING: mark_snapotter_ready could not write %s\n' "$_msr_file" >&2
            return 1
          fi
          return 0
          ;;
      esac
    fi
    sleep 1
  done
  return 1
}

# snapotter_finish <exit_code> [signal]
# Called by s6-supervise when the snapotter longrun process exits. s6 passes the
# exit status as $1 (0..255), or 256 when the process was killed by a signal
# (with the signal number in $2).
#
# When the API exits non-zero (1..255) before its first boot has reached healthy
# (for example a loadEnv() validation error on BASE_PATH or a rejected
# DEFAULT_PASSWORD in ensureDefaultAdmin), record the exit code for
# s6-linux-init, ask s6 to halt the container, and return 125 so s6-supervise
# does not respawn the service while the shutdown tree runs (#2267). Signal
# terminations ($1 = 256, such as SIGTERM from `docker stop` while still booting
# or an OOM SIGKILL) and any crash after mark_snapotter_ready has recorded a
# healthy boot return 0 so s6 supervises them normally.
snapotter_finish() {
  _sf_code="${1:-0}"
  _sf_ready="${SNAPOTTER_READY_FILE:-/run/s6/snapotter-ready}"
  _sf_exitfile="${S6_EXITCODE_FILE:-/run/s6-linux-init-container-results/exitcode}"
  _sf_halt="${S6_HALT_BIN:-/run/s6/basedir/bin/halt}"

  if [ -f "$_sf_ready" ]; then
    return 0
  fi

  case "$_sf_code" in
    "" | *[!0-9]*)
      return 0
      ;;
  esac

  if [ "$_sf_code" -le 0 ] || [ "$_sf_code" -ge 256 ]; then
    return 0
  fi

  if ! printf '%s\n' "$_sf_code" > "$_sf_exitfile"; then
    printf 'FATAL: snapotter_finish could not write exit code %s to %s.\n' \
      "$_sf_code" "$_sf_exitfile" >&2
  fi
  if ! "$_sf_halt"; then
    printf 'FATAL: snapotter_finish failed to halt container via %s (API exit code %s).\n' \
      "$_sf_halt" "$_sf_code" >&2
    return 1
  fi
  return 125
}
