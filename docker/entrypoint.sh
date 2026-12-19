#!/bin/sh
set -e

# Keep persistent runtime state private from unrelated users while making every
# creation group-writable from its first inode state. This is required for
# OpenShift/fsGroup rolling restarts where successive pods use different UIDs.
umask 0007

# Shared permission helpers (dir_writable, ensure_writable, remap_user_ids,
# verify_user_remap).
# script in the image; sourcing only defines functions (no side effects).
# shellcheck source=docker/entrypoint-lib.sh
. /usr/local/bin/entrypoint-lib.sh
# Embedded-mode helpers (decide_run_mode, embedded_requires_root,
# embedded_setup_db_env, bootstrap_ai_venv, and the smaller steps those two
# are built from) and constants. Sourcing it has no other side effects.
# shellcheck source=docker/embedded-lib.sh
. /usr/local/bin/embedded-lib.sh

# --- Docker secret file convention (_FILE suffix) ---
# For each supported var, if VAR_FILE is set, read the secret from that file
# path into VAR. This lets users mount Docker/Kubernetes secrets instead of
# passing credentials as plain-text environment variables.
#
# Supported: DEFAULT_PASSWORD, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY,
#            OIDC_CLIENT_SECRET, COOKIE_SECRET, SNAPOTTER_LICENSE_KEY,
#            AI_REMOTE_TOKEN
resolve_file_env() {
  var="$1"
  file_var="${var}_FILE"
  eval current_val="\"\${${var}:-}\""
  eval file_path="\"\${${file_var}:-}\""

  if [ -z "$file_path" ]; then
    return
  fi

  if [ -n "$current_val" ]; then
    echo "WARNING: Both $var and $file_var are set. $file_var takes precedence." >&2
  fi

  if [ ! -f "$file_path" ] || [ ! -r "$file_path" ]; then
    echo "ERROR: $file_var points to '$file_path' but the file does not exist or is not readable." >&2
    exit 1
  fi

  # Command substitution strips trailing newlines (standard for secret files)
  export "$var"="$(tr -d '\r' < "$file_path")"
  unset "$file_var"
}

resolve_file_env DEFAULT_PASSWORD
resolve_file_env S3_ACCESS_KEY_ID
resolve_file_env S3_SECRET_ACCESS_KEY
resolve_file_env OIDC_CLIENT_SECRET
resolve_file_env COOKIE_SECRET
resolve_file_env SNAPOTTER_LICENSE_KEY
resolve_file_env AI_REMOTE_TOKEN

# Apply auth defaults at runtime so they are never baked into image layers.
# Users can override any of these via -e flags at docker run time.
export AUTH_ENABLED="${AUTH_ENABLED:-true}"
export ANONYMOUS_ROLE="${ANONYMOUS_ROLE:-admin}"
export DEFAULT_USERNAME="${DEFAULT_USERNAME:-admin}"
export DEFAULT_PASSWORD="${DEFAULT_PASSWORD:-admin}"

# Embedded mode detection (an in-container Postgres, Redis, or both). Decide the
# run mode before any DB-dependent step. Each service follows its own URL, so
# DATABASE_URL alone gives external Postgres with the in-container Redis and the
# reverse. EMBEDDED_MODE and the per-service flags are exported so later steps
# (the wait loop, security warnings, chown, final exec) can key off them.
RUN_MODE="$(decide_run_mode "$@")" || exit $?
if [ "$RUN_MODE" = "ai-worker" ]; then
  # Remote AI worker (#6352): no database, no queue, no Node app. The image's
  # own CMD starts the API, so swap it for remote_server.py; an explicit command
  # (remote_server.py with other flags, or a debugging shell) runs as given.
  if ai_worker_is_default_command "$@"; then
    set -- "${PYTHON_VENV_PATH:-/data/ai/venv}/bin/python3" "$AI_WORKER_SCRIPT" \
      --host "${AI_REMOTE_HOST:-0.0.0.0}" --port "${AI_REMOTE_PORT:-$AI_WORKER_DEFAULT_PORT}"
  fi
  if ai_worker_command_requested "$@"; then
    ai_worker_check_token "$@" || exit 1
  fi
  ai_worker_state_write "$AI_WORKER_STATE_FILE" "$(ai_worker_bind_port "$@")"
fi
if [ "$RUN_MODE" = "embedded" ]; then
  embedded_requires_root "$(id -u)" || exit 1
  # The operator's URLs are the only record of which service is external:
  # embedded_setup_db_env rewrites the embedded one to loopback below.
  EMBEDDED_SERVICES="$(embedded_services_from_urls)"
  embedded_setup_db_env || exit 1
  # s6-overlay compiles its service tree at container start, so detach the
  # in-container database that an external URL replaces before handing over.
  embedded_prune_s6_services /etc/s6-overlay/s6-rc.d || exit 1
  embedded_service_state_write "$EMBEDDED_SERVICE_STATE_FILE" "$EMBEDDED_SERVICES"
  printf '\n  \033[1;33m🦦 SnapOtter embedded mode\033[0m\n' >&2
  printf '  \033[2mIn-container services: %s.\033[0m\n' \
    "$(embedded_service_names "$EMBEDDED_SERVICES")" >&2
  printf '  \033[2mFor production, use the Compose 3-container stack. See docs.\033[0m\n\n' >&2
fi

# Writable directories the runtime needs: WS = processing scratch, DD = data
# root (holds files, logs, and the AI venv/models). Honor env overrides.
WS="${WORKSPACE_PATH:-/tmp/workspace}"
DD="${DATA_DIR:-/data}"

# When NOT starting as root we cannot chown mounted volumes (TrueNAS, Kubernetes
# runAsUser / OpenShift). Verify up front that the volumes are writable by this
# user and fail fast with actionable guidance -- otherwise the venv bootstrap
# and the app below would die later with a cryptic EACCES.
if [ "$(id -u)" != "0" ]; then
  mkdir -p "$DD/files" "$DD/logs" "$DD/ai/models" "$DD/ai/pip-cache" "$DD/ai/venv" "$WS" "$DD/.home" 2>/dev/null || true
  # Group-writable so a second in-group-0 UID (OpenShift / fsGroup:0) can reuse HOME.
  chmod g+rwX "$DD/.home" 2>/dev/null || true
  ensure_writable "$WS" "$DD" "$DD/.home" || exit 1
fi

# Seed or refresh the AI venv from the image's base venv (first run or upgrade).
bootstrap_ai_venv /opt/venv /data/ai /usr/local/bin/reseed-ai-venv.sh || exit 1

# The worker installs AI_PRELOAD_BUNDLES itself, before the server binds its
# port: the API's preload path reserves progress rows in Postgres, which a
# worker does not have. Runs as the app user, so the bundle files it writes
# match the ones the API would have written.
run_ai_worker_preload() {
  if [ "$RUN_MODE" != "ai-worker" ] || ! ai_worker_command_requested "$@"; then
    return 0
  fi
  _preload_python="${PYTHON_VENV_PATH:-/data/ai/venv}/bin/python3"
  if [ "$(id -u)" = "0" ]; then
    HOME="$DD/.home" ai_worker_preload gosu snapotter "$_preload_python" "$AI_WORKER_PRELOAD_SCRIPT"
  else
    HOME="$DD/.home" ai_worker_preload "$_preload_python" "$AI_WORKER_PRELOAD_SCRIPT"
  fi
}

# Wait for Postgres to be reachable before starting the app (external Postgres
# only; an in-container Postgres is gated by the s6 readiness oneshot). An AI
# worker never talks to Postgres, even when a shared .env sets DATABASE_URL.
if [ "$RUN_MODE" != "ai-worker" ] && [ "${EMBEDDED_POSTGRES:-0}" != "1" ] && [ -n "${DATABASE_URL:-}" ]; then
  echo "Waiting for Postgres..."
  i=0
  until node /app/docker/wait-for-postgres.mjs; do
    i=$((i+1))
    if [ "$i" -ge 60 ]; then echo "FATAL: Postgres unreachable after 60s"; exit 1; fi
    sleep 1
  done
  echo "Postgres is reachable."
fi

print_banner() {
  RST='\033[0m'
  if [ "$RUN_MODE" = "ai-worker" ]; then
    printf '\n'
    printf '  \033[1;36m🦦 SnapOtter AI worker%b\n' "$RST"
    printf '  \033[2m────────────────────────────────────────%b\n' "$RST"
    printf '\n'
    printf '  \033[32m➜%b  Listen  \033[1m%s:%s%b\n' "$RST" \
      "$(ai_worker_bind_host "$@")" "$(ai_worker_bind_port "$@")" "$RST"
    printf '  \033[33m➜%b  Point AI_REMOTE_URL on your SnapOtter instance at this host.%b\n' "$RST" "$RST"
    printf '\n'
    return 0
  fi
  printf '\n'
  printf '  \033[1;36m🦦 SnapOtter%b\n' "$RST"
  printf '  \033[2m────────────────────────────────────────%b\n' "$RST"
  printf '\n'
  printf '  \033[32m➜%b  Open   \033[1;4mhttp://localhost:%s%b\n' "$RST" "${PORT:-1349}" "$RST"
  printf '  \033[33m➜%b  Login  \033[1m%s%b / \033[1m[CHANGE ON FIRST LOGIN]%b\n' "$RST" "${DEFAULT_USERNAME}" "$RST" "$RST"
  printf '  \033[36m➜%b  Docs   \033[2mhttps://docs.snapotter.com%b\n' "$RST" "$RST"
  printf '\n'
  print_security_warnings
}

# Fix ownership of mounted volumes so the non-root snapotter user can write.
# This runs as root, fixes permissions, then drops to snapotter via gosu.
if [ "$(id -u)" = "0" ]; then
  # PUID/PGID support: remap the snapotter user/group to match host UID/GID.
  # This prevents permission conflicts when using bind mounts.
  PUID="${PUID:-$(id -u snapotter)}"
  PGID="${PGID:-$(id -g snapotter)}"

  if [ "$PUID" = "0" ] || [ "$PGID" = "0" ]; then
    echo "WARNING: PUID=0 or PGID=0 would run the app as root. Ignoring — using default snapotter UID/GID." >&2
    PUID=$(id -u snapotter)
    PGID=$(id -g snapotter)
  fi

  # Stop before the chown below: a refused remap (a system id) and a failed one
  # would otherwise re-own /data to the image's default 999:999 and lock the
  # PUID user out of a bind mount.
  if ! remap_user_ids snapotter "$PUID" "$PGID"; then
    exit 1
  fi
  if ! verify_user_remap snapotter "$PUID" "$PGID"; then
    exit 1
  fi

  # Ensure all writable subdirectories exist before chown
  mkdir -p /data/files /data/logs /data/ai/models /data/ai/pip-cache /data/ai/venv /tmp/workspace /data/.home
  [ "${EMBEDDED_REDIS:-0}" = "1" ] && mkdir -p /data/redis

  # Chown writable directories (/data is the persistent volume, /tmp/workspace is
  # ephemeral). /app and /opt/venv are read-only at runtime, so no chown needed.
  # Embedded carve-out: /data/postgres must stay owned by the postgres user
  # (Postgres refuses a foreign-owned PGDATA), so exclude it from the snapotter
  # sweep and chown it separately when it already exists.
  if [ -n "${EMBEDDED_MODE:-}" ]; then
    chown_data_entries /data ! -name postgres ! -path "$EMBEDDED_DB_SECRETS_DIR" 2>&1 || \
      echo "WARNING: Could not fix /data permissions. Use named volumes to avoid this. See docs." >&2
    chown snapotter:snapotter /data 2>/dev/null || true
    chown -R snapotter:snapotter /tmp/workspace 2>&1 || true
    [ -d /data/postgres ] && chown -R postgres:postgres /data/postgres 2>/dev/null || true
  else
    { chown snapotter:snapotter /data && chown_data_entries /data && chown -R snapotter:snapotter /tmp/workspace; } 2>&1 || \
      echo "WARNING: Could not fix volume permissions. Use named volumes (not Windows bind mounts) to avoid this. See docs for details." >&2
  fi

  # Root can write anywhere, so verify as the unprivileged snapotter user that
  # actually runs the app. This catches root-squashed or foreign-owned mounts
  # where the chown above silently failed, and fails fast with guidance.
  if ! gosu snapotter sh -c '. /usr/local/bin/entrypoint-lib.sh; ensure_writable "$@"' _ "$WS" "$DD" /data/.home; then
    exit 1
  fi

  run_ai_worker_preload "$@" || exit $?
  print_banner "$@"
  if [ -n "${EMBEDDED_MODE:-}" ]; then
    # Hand off to s6-overlay as PID 1 (s6-overlay-suexec requires PID 1); it
    # supervises postgres + redis + the app and drops privileges per service.
    exec /init
  fi
  # External mode: tini becomes PID 1 (reaps zombies, forwards signals) and runs
  # the app as snapotter, the same end state as the prior tini ENTRYPOINT.
  # gosu preserves the environment (unlike su), so HOME=/root would survive the
  # drop; set a writable HOME or sidecar libraries using expanduser caches fail
  # with EACCES.
  export HOME=/data/.home
  exec tini -- gosu snapotter "$@"
fi

# Already running as snapotter (e.g. Kubernetes runAsUser). External mode only:
# embedded mode requires root and exited earlier. tini becomes PID 1.
# HOME points at the data volume (created and writability-checked in the
# non-root preflight above) so ~-based caches land somewhere writable.
run_ai_worker_preload "$@" || exit $?
print_banner "$@"
export HOME="$DD/.home"
exec tini -- "$@"
