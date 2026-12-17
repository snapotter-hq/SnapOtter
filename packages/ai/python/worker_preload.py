"""Install AI feature bundles on a remote AI worker without a database (#6352).

A SnapOtter instance preloads AI_PRELOAD_BUNDLES through the API's install
queue, which reserves its progress rows in Postgres. A GPU box that only runs
remote_server.py has no Postgres, so the container entrypoint runs this script
instead, before the server binds its port.

Each bundle goes through install_feature.py, the same installer the API spawns,
so checksums, extraction and installed.json are identical. The API's
install.flock is held for the whole run: the worker has no other installer, but
an operator who also starts the API against the same volume must not get two
installers writing into one venv.

Usage:
    python3 worker_preload.py [--bundles all|id,id] [--dry-run]

--bundles defaults to AI_PRELOAD_BUNDLES. Exits 0 when every requested bundle is
installed (or skipped as unsupported on a worker), 1 when an install failed, and
2 for a usage error such as an unknown bundle id.
"""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import os
import signal
import subprocess
import sys
from collections.abc import Callable, Iterable

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_MANIFEST_PATH = os.path.normpath(
    os.path.join(HERE, "..", "..", "..", "docker", "feature-manifest.json")
)
INSTALL_SCRIPT = os.path.join(HERE, "install_feature.py")

# The accurate OCR runtime has its own signed installer in the API, which
# install_feature.py cannot stand in for: the manifest's `ocr` entry carries no
# archives. Skip it rather than fail the boot. A worker serves accurate OCR once
# that runtime is on its data volume (#6351); this script does not put it there.
WORKER_UNSUPPORTED = {
    "ocr": "the accurate OCR runtime has its own installer, which this preload does not run",
}

# What install_feature.py is handed: a subset of what buildInstallerEnv in
# packages/ai/src/bridge.ts passes. The installer runs third-party wheel code,
# so it gets an allowlist and never the worker's own environment:
# AI_REMOTE_TOKEN in particular must not reach it.
INSTALLER_ENV_PASSTHROUGH = (
    "PATH",
    "HOME",
    "LANG",
    "VIRTUAL_ENV",
    "PYTHONPATH",
    "CUDA_VISIBLE_DEVICES",
    "LD_LIBRARY_PATH",
    "DATA_DIR",
    "MODELS_PATH",
    "U2NET_HOME",
    "PYTHON_VENV_PATH",
    "SNAPOTTER_GPU",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
    "PIP_INDEX_URL",
    "PIP_EXTRA_INDEX_URL",
    "PIP_CERT",
    "PIP_TRUSTED_HOST",
    "PIP_CONFIG_FILE",
    "HF_ENDPOINT",
    "HF_HOME",
    "HF_HUB_CACHE",
    "HF_HUB_DOWNLOAD_TIMEOUT",
    "HF_HUB_ETAG_TIMEOUT",
    "HF_HUB_DISABLE_XET",
    "XDG_CACHE_HOME",
    "TMPDIR",
    "TMP",
    "TEMP",
    "SNAPOTTER_BUNDLE_LOCAL_PATH",
    "SNAPOTTER_SKIP_INSTALL_SMOKE",
)

# Log a download only every this many percent, so a 5 GB bundle does not print
# thousands of lines into `docker logs`.
PROGRESS_LOG_STEP = 10


class PreloadUsageError(ValueError):
    """A request this script refuses before touching the network or the disk."""


def log(message: str) -> None:
    sys.stderr.write(f"[ai-worker-preload] {message}\n")
    sys.stderr.flush()


def manifest_path() -> str:
    return os.environ.get("FEATURE_MANIFEST_PATH") or DEFAULT_MANIFEST_PATH


def data_dir() -> str:
    return os.environ.get("DATA_DIR") or "/data"


def ai_dir() -> str:
    return os.path.join(data_dir(), "ai")


def models_dir() -> str:
    # Same layout the API passes to install_feature.py: <data>/ai/models.
    return os.path.join(ai_dir(), "models")


def load_manifest_bundle_ids(path: str) -> list[str]:
    try:
        with open(path, encoding="utf-8") as f:
            manifest = json.load(f)
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as err:
        raise PreloadUsageError(f"Could not read the feature manifest at {path}: {err}") from err
    bundles = manifest.get("bundles") if isinstance(manifest, dict) else None
    if not isinstance(bundles, dict) or not bundles:
        raise PreloadUsageError(f"The feature manifest at {path} lists no bundles")
    return list(bundles.keys())


def parse_bundle_spec(raw: str, known: Iterable[str]) -> list[str]:
    """Same contract as parsePreloadBundleIds in apps/api/src/lib/env.ts.

    Empty means nothing, "all" means every manifest bundle, otherwise a comma
    list in which an unknown id is an error rather than a silent skip.
    """
    known_ids = list(known)
    trimmed = raw.strip()
    if not trimmed:
        return []
    if trimmed.lower() == "all":
        return known_ids
    ids = [part.strip() for part in trimmed.split(",")]
    unknown = [bundle_id for bundle_id in ids if bundle_id not in known_ids]
    if unknown:
        listed = ", ".join('""' if bundle_id == "" else f'"{bundle_id}"' for bundle_id in unknown)
        raise PreloadUsageError(
            f"AI_PRELOAD_BUNDLES names unknown bundle id(s) {listed}; use \"all\" or a "
            f"comma-separated list from: {', '.join(known_ids)}"
        )
    return list(dict.fromkeys(ids))


def installed_bundle_ids(directory: str) -> set[str]:
    try:
        with open(os.path.join(directory, "installed.json"), encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return set()
    bundles = data.get("bundles") if isinstance(data, dict) else None
    return set(bundles.keys()) if isinstance(bundles, dict) else set()


@contextlib.contextmanager
def install_lock(directory: str):
    """Hold <ai>/install.flock, the kernel lock the API's installer takes.

    The file is never unlinked: flock must stay on one permanent inode, or a
    second process could lock a fresh file at the same path.
    """
    os.makedirs(directory, exist_ok=True)
    fd = os.open(os.path.join(directory, "install.flock"), os.O_RDWR | os.O_CREAT, 0o660)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            log("Another installer holds install.flock; waiting for it to finish.")
            fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        with contextlib.suppress(OSError):
            fcntl.flock(fd, fcntl.LOCK_UN)
        os.close(fd)


def installer_env(bundle_id: str) -> dict[str, str]:
    env = {key: os.environ[key] for key in INSTALLER_ENV_PASSTHROUGH if key in os.environ}
    env["PYTHONUNBUFFERED"] = "1"
    env.setdefault("LANG", "C.UTF-8")
    env["BUNDLE_ID"] = bundle_id
    env["PIP_CACHE_DIR"] = os.environ.get("PIP_CACHE_DIR") or os.path.join(ai_dir(), "pip-cache")
    env.setdefault("PYTHON_VENV_PATH", os.path.join(ai_dir(), "venv"))
    # SNAPOTTER_VENV_LOCK_HANDSHAKE stays out: there is no API to answer the
    # venv writer-lock handshake, and nothing else loads the venv while the
    # worker preloads, because the server is not up yet.
    return env


class ProgressLogger:
    """Turn the installer's JSON progress lines into a few readable log lines."""

    def __init__(self, bundle_id: str) -> None:
        self.bundle_id = bundle_id
        self.last_stage: str | None = None
        self.last_percent = -PROGRESS_LOG_STEP
        self.error: str | None = None

    def feed(self, line: str) -> None:
        text = line.strip()
        if not text:
            return
        try:
            frame = json.loads(text)
        except json.JSONDecodeError:
            frame = None
        if not isinstance(frame, dict):
            log(f"{self.bundle_id}: {text}")
            return
        if isinstance(frame.get("error"), str):
            self.error = frame["error"]
            return
        percent = frame.get("progress")
        if not isinstance(percent, int):
            return
        stage = frame.get("stage") if isinstance(frame.get("stage"), str) else ""
        if stage != self.last_stage or percent >= self.last_percent + PROGRESS_LOG_STEP:
            self.last_stage = stage
            self.last_percent = percent
            suffix = f" ({stage})" if stage else ""
            log(f"{self.bundle_id}: {percent}%{suffix}")


Runner = Callable[[str], tuple[int, str | None]]


def run_installer(bundle_id: str) -> tuple[int, str | None]:
    """Run install_feature.py for one bundle; returns (exit code, error message).

    SIGTERM and SIGINT are forwarded so the installer's own handling applies:
    SIGINT cancels and removes the partial download, SIGTERM keeps it for a
    resume on the next boot. A forwarded signal is reported as 128 + its number
    whatever the installer exited with, because the installer turns SIGINT into
    a cleanup and exit 1, which reads like an ordinary failed install.
    """
    children: list[subprocess.Popen] = []
    forwarded: list[int] = []
    undelivered: list[int] = []

    def send(signum: int) -> None:
        with contextlib.suppress(ProcessLookupError):
            children[0].send_signal(signum)

    def forward(signum, _frame) -> None:
        forwarded.append(signum)
        if children:
            send(signum)
        else:
            undelivered.append(signum)

    # Handlers go in before the spawn, so a signal can never land on the
    # default action between the two and kill this script over a live installer.
    previous = {sig: signal.signal(sig, forward) for sig in (signal.SIGTERM, signal.SIGINT)}
    progress = ProgressLogger(bundle_id)
    try:
        proc = subprocess.Popen(
            [sys.executable, INSTALL_SCRIPT, bundle_id, manifest_path(), models_dir()],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=installer_env(bundle_id),
            text=True,
        )
        children.append(proc)
        # Anything that arrived while the child was still being spawned.
        while undelivered:
            send(undelivered.pop(0))
        assert proc.stderr is not None
        for line in proc.stderr:
            progress.feed(line)
        proc.wait()
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
    if proc.stdout is not None:
        proc.stdout.read()
        proc.stdout.close()
    if forwarded:
        stopped_by = signal.Signals(forwarded[0]).name
        return 128 + forwarded[0], progress.error or f"stopped by {stopped_by}"
    return proc.returncode, progress.error


def preload(
    requested: list[str],
    *,
    directory: str,
    dry_run: bool = False,
    runner: Runner = run_installer,
) -> int:
    if not requested:
        log("AI_PRELOAD_BUNDLES is empty; nothing to install.")
        return 0

    to_install: list[str] = []
    installed = installed_bundle_ids(directory)
    for bundle_id in requested:
        if bundle_id in WORKER_UNSUPPORTED:
            log(f"{bundle_id}: skipped, {WORKER_UNSUPPORTED[bundle_id]}.")
        elif bundle_id in installed:
            log(f"{bundle_id}: already installed.")
        else:
            to_install.append(bundle_id)

    if dry_run:
        for bundle_id in to_install:
            log(f"{bundle_id}: would install.")
        return 0
    if not to_install:
        return 0

    failed = 0
    with install_lock(directory):
        # Re-read under the lock: another installer may have finished one meanwhile.
        installed = installed_bundle_ids(directory)
        for bundle_id in to_install:
            if bundle_id in installed:
                log(f"{bundle_id}: already installed.")
                continue
            log(f"{bundle_id}: installing. Large bundles can take a while.")
            code, error = runner(bundle_id)
            if code == 0:
                log(f"{bundle_id}: installed.")
                continue
            failed += 1
            log(f"{bundle_id}: FAILED ({error or f'installer exited with {code}'}).")
            if code < 0 or code in (130, 143):
                # Stopped by a signal: the container is shutting down.
                break
    return 1 if failed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Install AI feature bundles on a remote AI worker, without a database."
    )
    parser.add_argument(
        "--bundles",
        default=None,
        help='"all" or a comma-separated list of bundle ids (default: AI_PRELOAD_BUNDLES)',
    )
    parser.add_argument("--dry-run", action="store_true", help="Report what would be installed")
    args = parser.parse_args(argv)

    spec = args.bundles if args.bundles is not None else os.environ.get("AI_PRELOAD_BUNDLES", "")
    try:
        requested = parse_bundle_spec(spec, load_manifest_bundle_ids(manifest_path()))
    except PreloadUsageError as err:
        log(f"FATAL: {err}")
        return 2
    return preload(requested, directory=ai_dir(), dry_run=args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
