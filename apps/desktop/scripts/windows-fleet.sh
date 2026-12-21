#!/usr/bin/env bash
# Mac-side runner for the windows fleet laptop (Plan 5). The laptop's ssh
# shell is Windows PowerShell 5.1, so every remote step is a .ps1 file copied
# over and run with -ExecutionPolicy Bypass -File; inline PowerShell through
# ssh breaks on quoting, so nothing is passed that way. The ssh shell exits 0
# or 1 only, so each remote command ends with `exit $LASTEXITCODE` to carry
# the real status back.
#
#   windows-fleet.sh ship <label>                 copy the tree to C:\Users\user\snapotter-desktop\<label>\src
#   windows-fleet.sh ps <label> -- <cmd...>       run one command there (cwd src, shared CARGO_TARGET_DIR)
#   windows-fleet.sh test <label> <filter> [--ignored] [--features F] [--env K=V]...
#   windows-fleet.sh interactive <script.ps1> [--level Limited|Highest] [--timeout S] [--no-wait] [--env K=V]... [-- args...]
#   windows-fleet.sh build <label> [--fleet] [--version X.Y.Z]
#                                                 UI here, launcher reused or built on ubuntu_gpu, NSIS on windows
#   windows-fleet.sh fetch <remote-path> <local-path>
#
# --version pins the shipped tauri.conf.json to another app version, so the
# updater e2e can build a signed next-version installer from the same tree.
#
# The launcher tar comes from LAUNCHER_TAR (a local path) when it is set.
# Otherwise `build` and `ship` reuse apps/desktop/wsl-launcher/dist/
# launcher-rootfs.tar (git ignores it) when it exists, and only `build` builds
# it on ubuntu_gpu with wsl-launcher/build.sh and keeps it there when it is
# missing.
#
# A fleet-test build reads its runtime source and test hooks from
# SNAPOTTER_TEST_* at launch. Its updater test overrides are
# SNAPOTTER_TEST_UPDATE_ENDPOINT and SNAPOTTER_TEST_UPDATE_PUBKEY; other debug
# builds use SNAPOTTER_DEV_UPDATE_*.
set -euo pipefail
HOST=${WINDOWS_HOST:-windows}
LINUX_HOST=${LAUNCHER_BUILD_HOST:-ubuntu_gpu}
REMOTE_BASE='C:\Users\user\snapotter-desktop'
REMOTE_BASE_SCP='C:/Users/user/snapotter-desktop'
REPO=$(cd "$(dirname "$0")" && git rev-parse --show-toplevel)
LAUNCHER_REL=apps/desktop/wsl-launcher/dist/launcher-rootfs.tar
SCRATCH=$(mktemp -d)
trap 'rm -rf "$SCRATCH"' EXIT
# macOS tar adds AppleDouble (._*) entries and xattrs without these, and
# tauri-build chokes on the ._ files it finds in the tree.
export COPYFILE_DISABLE=1

quiet() { grep -v -e 'post-quantum key exchange' -e 'store now, decrypt later' -e 'may need to be upgraded' -e 'openssh.com/pq.html' || true; }

run_ps_file() {
  # run_ps_file LOCAL.ps1 [args...]: copy and run; exit with its status.
  local local_ps=$1 name
  shift
  name="plan5-$(date +%s)-$RANDOM.ps1"
  scp -q "$local_ps" "$HOST:$REMOTE_BASE_SCP/scripts/$name" 2>&1 | quiet
  set +e
  ssh "$HOST" "powershell -NoProfile -ExecutionPolicy Bypass -File $REMOTE_BASE\\scripts\\$name $*; exit \$LASTEXITCODE" 2>&1 | quiet
  local rc=${PIPESTATUS[0]}
  set -e
  ssh "$HOST" "Remove-Item -Force $REMOTE_BASE\\scripts\\$name" >/dev/null 2>&1 || true
  return "$rc"
}

ensure_dirs() {
  ssh "$HOST" "New-Item -ItemType Directory -Force $REMOTE_BASE\\scripts | Out-Null" 2>&1 | quiet
}

launcher_tar() {
  # Prints the launcher tar to ship, or nothing when there is none.
  if [ -n "${LAUNCHER_TAR:-}" ]; then
    [ -f "$LAUNCHER_TAR" ] || { echo "LAUNCHER_TAR=$LAUNCHER_TAR is not a file" >&2; exit 1; }
    printf '%s\n' "$LAUNCHER_TAR"
  elif [ -f "$REPO/$LAUNCHER_REL" ]; then
    printf '%s\n' "$REPO/$LAUNCHER_REL"
  fi
}

ship() {
  local label=$1 version=${2:-} lt
  if [ -n "$version" ] && ! printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
    echo "ship: bad --version $version" >&2
    exit 2
  fi
  ensure_dirs
  lt=$(launcher_tar)
  (
    cd "$REPO"
    {
      # docker/desktop: build.rs validates release-keys.json and
      # runtime-hosting.json when they exist, and bakes them only for a
      # SNAPOTTER_RELEASE_BUILD=1 build. scripts/desktop: updater.rs
      # include_str!s desktop-release.mjs to pin its URL layout.
      git ls-files -co --exclude-standard -- apps/desktop docker/desktop scripts/desktop \
        | grep -v -e '/node_modules/' -e '/target/' -e '/dist/'
      # The prebuilt UI: the laptop has no Node, so the Mac builds it.
      if [ -d apps/desktop/ui/dist ]; then find apps/desktop/ui/dist -type f; fi
    } | sort -u >"$SCRATCH/files"
    tar --no-mac-metadata -cf "$SCRATCH/src.tar" -T "$SCRATCH/files"
  )
  if [ -n "$lt" ]; then
    mkdir -p "$SCRATCH/stage/$(dirname "$LAUNCHER_REL")"
    cp "$lt" "$SCRATCH/stage/$LAUNCHER_REL"
    tar --no-mac-metadata -rf "$SCRATCH/src.tar" -C "$SCRATCH/stage" "$LAUNCHER_REL"
  else
    echo "ship: no launcher tar (set LAUNCHER_TAR or run build); tauri-build will refuse the missing resource" >&2
  fi
  cat >"$SCRATCH/unpack.ps1" <<EOF
\$ErrorActionPreference = "Stop"
\$dir = "$REMOTE_BASE\\$label"
if (Test-Path "\$dir\\src") { Remove-Item -Recurse -Force "\$dir\\src" }
New-Item -ItemType Directory -Force "\$dir\\src" | Out-Null
tar.exe -xf "\$dir\\src.tar" -C "\$dir\\src"
if (\$LASTEXITCODE -ne 0) { throw "tar.exe failed (\$LASTEXITCODE)" }
Remove-Item -Force "\$dir\\src.tar"
"shipped to \$dir\\src"
EOF
  ssh "$HOST" "New-Item -ItemType Directory -Force $REMOTE_BASE\\$label | Out-Null" 2>&1 | quiet
  scp -q "$SCRATCH/src.tar" "$HOST:$REMOTE_BASE_SCP/$label/src.tar" 2>&1 | quiet
  run_ps_file "$SCRATCH/unpack.ps1"
  if [ -n "$version" ]; then
    run_ps_file "$REPO/apps/desktop/e2e/windows/ps/pin-app-version.ps1" \
      "-Conf $REMOTE_BASE\\$label\\src\\apps\\desktop\\src-tauri\\tauri.conf.json -Version $version"
  fi
}

remote_cmd() {
  # remote_cmd LABEL ENV_LINES CMD...: write a .ps1 that runs CMD in src.
  local label=$1 env_lines=$2
  shift 2
  {
    printf '$ErrorActionPreference = "Continue"\n$env:WSL_UTF8 = "1"\n'
    printf '$env:CARGO_TARGET_DIR = "%s\\target"\n' "$REMOTE_BASE"
    printf '%s' "$env_lines"
    printf 'Set-Location "%s\\%s\\src"\n' "$REMOTE_BASE" "$label"
    printf '%s\n' "$*"
    printf 'exit $LASTEXITCODE\n'
  } >"$SCRATCH/cmd.ps1"
  run_ps_file "$SCRATCH/cmd.ps1"
}

env_line() {
  # K=V to a PowerShell assignment; values must not contain a double quote.
  local k=${1%%=*} v=${1#*=}
  printf '$env:%s = "%s"\n' "$k" "$v"
}

build_launcher() {
  # Builds the launcher tar on the Linux host in a private directory, so a
  # parallel build there cannot clobber it, and keeps it in the repo's
  # (ignored) dist directory.
  local rdir
  rdir=$(ssh "$LINUX_HOST" 'mktemp -d "$HOME/plan5-launcher.XXXXXX"')
  tar --no-mac-metadata --exclude='wsl-launcher/dist' -C "$REPO/apps/desktop" -cf - wsl-launcher \
    | ssh "$LINUX_HOST" "tar -C '$rdir' -xf - && bash '$rdir/wsl-launcher/build.sh'"
  mkdir -p "$REPO/$(dirname "$LAUNCHER_REL")"
  scp -q "$LINUX_HOST:$rdir/wsl-launcher/dist/launcher-rootfs.tar" "$REPO/$LAUNCHER_REL"
  ssh "$LINUX_HOST" "rm -rf '$rdir'"
}

cmd=${1:?usage: windows-fleet.sh ship|ps|test|interactive|build|fetch ...}
shift
case "$cmd" in
  ship) ship "${1:?label}" ;;
  ps)
    label=${1:?label}
    shift
    [ "${1:-}" = "--" ] && shift
    ensure_dirs
    remote_cmd "$label" "" "$@"
    ;;
  test)
    label=${1:?label}
    filter=${2:?filter}
    shift 2
    extra="" features="" envs=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --ignored) extra="-- --ignored --test-threads=1"; shift ;;
        --features) features="--features $2"; shift 2 ;;
        --env) envs="$envs$(env_line "$2")"$'\n'; shift 2 ;;
        *) echo "unknown option $1" >&2; exit 2 ;;
      esac
    done
    ship "$label"
    remote_cmd "$label" "$envs" "cargo test --manifest-path apps\\desktop\\src-tauri\\Cargo.toml $features $filter $extra"
    ;;
  interactive)
    script=${1:?script.ps1}
    shift
    level=Limited timeout=900 nowait="" envs=() args=()
    while [ $# -gt 0 ]; do
      case "$1" in
        --level) level=$2; shift 2 ;;
        --timeout) timeout=$2; shift 2 ;;
        --no-wait) nowait="-NoWait"; shift ;;
        --env) envs+=("$2"); shift 2 ;;
        --) shift; args=("$@"); break ;;
        *) echo "unknown option $1" >&2; exit 2 ;;
      esac
    done
    ensure_dirs
    name="plan5-int-$(date +%s)-$RANDOM.ps1"
    scp -q "$script" "$HOST:$REMOTE_BASE_SCP/scripts/$name" 2>&1 | quiet
    scp -q "$REPO/apps/desktop/e2e/windows/ps/run-interactive.ps1" "$HOST:$REMOTE_BASE_SCP/scripts/run-interactive.ps1" 2>&1 | quiet
    envfile="$SCRATCH/env.txt"
    : >"$envfile"
    for e in ${envs[@]+"${envs[@]}"}; do printf '%s\n' "$e" >>"$envfile"; done
    scp -q "$envfile" "$HOST:$REMOTE_BASE_SCP/scripts/$name.env" 2>&1 | quiet
    argfile="$SCRATCH/args.txt"
    : >"$argfile"
    for a in ${args[@]+"${args[@]}"}; do printf '%s\n' "$a" >>"$argfile"; done
    scp -q "$argfile" "$HOST:$REMOTE_BASE_SCP/scripts/$name.args" 2>&1 | quiet
    set +e
    ssh "$HOST" "powershell -NoProfile -ExecutionPolicy Bypass -File $REMOTE_BASE\\scripts\\run-interactive.ps1 -Script $REMOTE_BASE\\scripts\\$name -Level $level -TimeoutSec $timeout $nowait; exit \$LASTEXITCODE" 2>&1 | quiet
    rc=${PIPESTATUS[0]}
    set -e
    # Keep a --no-wait script: its task may still be running it.
    if [ -z "$nowait" ]; then
      ssh "$HOST" "Remove-Item -Force $REMOTE_BASE\\scripts\\$name, $REMOTE_BASE\\scripts\\$name.env, $REMOTE_BASE\\scripts\\$name.args" >/dev/null 2>&1 || true
    fi
    exit "$rc"
    ;;
  build)
    label=${1:?label}
    shift
    fleet=""
    version=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --fleet) fleet="-Fleet"; shift ;;
        --version) version=${2:?--version needs a value}; shift 2 ;;
        *) echo "unknown option $1" >&2; exit 2 ;;
      esac
    done
    lt=$(launcher_tar)
    (cd "$REPO" && pnpm --filter @snapotter/desktop build)
    if [ -z "$lt" ]; then build_launcher; fi
    ship "$label" "$version"
    remote_cmd "$label" "" "powershell -NoProfile -ExecutionPolicy Bypass -File apps\\desktop\\scripts\\build-windows.ps1 -Label $label $fleet"
    ;;
  fetch) scp -q "$HOST:${1:?remote}" "${2:?local}" 2>&1 | quiet ;;
  *) echo "unknown command $cmd" >&2; exit 2 ;;
esac
