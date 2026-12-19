"""Pre-built AI bundle installer for SnapOtter.

Downloads a pre-built tar.gz archive (or uses a local file), verifies its
SHA256 checksum, extracts site-packages and models, and writes installed.json.

Invoked by the Node.js backend as a subprocess.

Usage:
    python3 install_feature.py <bundleId> <manifestPath> <modelsDir>

Progress is reported via JSON lines on stderr (parsed by the Node bridge).
Final result is a JSON object on stdout.
"""

import base64
import contextlib
import csv
import errno
import glob
import hashlib
import importlib
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone

# Sibling helper. A script gets its own directory on sys.path, but the tests
# load this file through importlib, which does not add it, so insert it here.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from venv_state import can_reseed_venv  # noqa: E402

DOWNLOAD_CHUNK_BYTES = 4 * 1024 * 1024
DOWNLOAD_META_BYTES = 64 * 1024 * 1024


# -- Helpers --

_progress_pipe_broken = [False]


def emit_progress(
    percent: int,
    stage: str,
    bytes_done: int | None = None,
    total: int | None = None,
) -> None:
    """Emit a progress update via stderr JSON line.

    `bytes_done` and `total` ride along only on download frames, where they let
    the client estimate the time left from a real byte rate (#1050). Every
    other stage parks the percent at a fixed marker, so it must leave the byte
    fields out rather than imply work that can be measured.

    Progress frames are advisory liveness. If the parent died and stderr is a
    broken pipe, the write raises BrokenPipeError (an OSError); letting that
    escape from inside file_sha256/move_tree/safe_extract would be
    misdiagnosed as a storage failure and could abort a working shared-venv
    merge. Nobody is listening on a broken pipe, so swallow the error and
    stop emitting instead."""
    if _progress_pipe_broken[0]:
        return
    frame: dict[str, object] = {"progress": percent, "stage": stage}
    if bytes_done is not None and total:
        frame["bytes"] = max(0, int(bytes_done))
        frame["total"] = int(total)
    try:
        sys.stderr.write(json.dumps(frame) + "\n")
        sys.stderr.flush()
    except OSError:
        _progress_pipe_broken[0] = True


def fail(message: str) -> None:
    """Print error to stderr and exit non-zero."""
    sys.stderr.write(json.dumps({"error": message}) + "\n")
    sys.stderr.flush()
    sys.exit(1)


_venv_lock_held = [False]


VENV_LOCK_REFUSED = (
    "The server stopped answering before the install could update the AI environment. "
    "Retry the install."
)


def acquire_venv_write_lock() -> bool:
    """Block until the server grants the shared venv's writer lock.

    AI jobs load native libraries from the venv, and loading one while it is
    being overwritten segfaults the sidecar. The server used to hold the lock
    for the whole install, so a multi-minute download stalled every AI job
    (#4201). Instead this asks for it right before the first venv write: a
    {"venvLock": "acquire"} line on stderr, answered by "granted" on stdin once
    running jobs finish. It is held until release_venv_write_lock() or exit.

    Only the server sets SNAPOTTER_VENV_LOCK_HANDSHAKE; run by hand or from a
    build script, there is no lock to ask for and this returns at once.
    Returns False when the server closed stdin without granting it.
    """
    if _venv_lock_held[0] or os.environ.get("SNAPOTTER_VENV_LOCK_HANDSHAKE") != "1":
        return True
    try:
        sys.stderr.write(json.dumps({"venvLock": "acquire"}) + "\n")
        sys.stderr.flush()
        answer = sys.stdin.readline()
    except OSError:
        answer = ""
    if answer.strip() != "granted":
        return False
    _venv_lock_held[0] = True
    return True


def release_venv_write_lock() -> None:
    """Hand the writer lock back early, so a long phase that leaves the venv
    alone (the bundle download) does not hold AI jobs off."""
    if not _venv_lock_held[0]:
        return
    _venv_lock_held[0] = False
    with contextlib.suppress(OSError):
        sys.stderr.write(json.dumps({"venvLock": "release"}) + "\n")
        sys.stderr.flush()


class InstallCancelled(BaseException):
    """Raised from the SIGINT handler when the server cancels the install.

    A BaseException so the many `except Exception` blocks on the download and
    extract paths let it through to main(), which removes the partial files
    (#4763). Their `finally` blocks still run on the way out.
    """


INSTALL_CANCELLED = "Install canceled"


def _on_cancel_signal(signum, _frame) -> None:
    # The server cancels with SIGINT, and only while the venv writer lock is
    # free; its watchdog uses SIGTERM, whose default action keeps the partial
    # download for the retry to resume. Should SIGINT arrive with the lock held
    # anyway, die at once like a watchdog kill, so the venv.writing marker sends
    # the venv to a reseed on the next boot instead of cleanup code running
    # against a half-written venv.
    if _venv_lock_held[0]:
        signal.signal(signum, signal.SIG_DFL)
        os.kill(os.getpid(), signum)
        return
    raise InstallCancelled()


def remove_cancelled_install_files(ai_dir: str, bundle_id: str, keep_path: str = "") -> None:
    """Remove what a canceled install left behind: the extract staging tree and
    the downloaded archive with its resume sidecars. Nothing has been written
    to the venv or recorded in installed.json before the venv lock, so these
    are the only traces. `keep_path` is an archive the admin supplied through
    SNAPOTTER_BUNDLE_LOCAL_PATH, which is theirs and stays."""
    shutil.rmtree(os.path.join(ai_dir, f"staging-{bundle_id}"), ignore_errors=True)
    tar_path = os.path.join(ai_dir, "staging", f"{bundle_id}-{detect_arch()}.tar.gz")
    for path in (tar_path, tar_path + ".partial", tar_path + ".meta"):
        if keep_path and os.path.abspath(path) == os.path.abspath(keep_path):
            continue
        _unlink_quietly(path)


# -- Architecture detection --

def detect_arch() -> str:
    """Return the bundle archive key for this host.

    Only two archive variants are currently published to the bundle repo:
    'amd64-gpu' and 'arm64-cpu' (see SnapOtter/feature-bundles). There is no
    CPU-only amd64 variant yet, so amd64 hosts always resolve to 'amd64-gpu'
    even when no GPU is present: this downloads working CUDA-capable
    packages, just larger than a CPU-only host strictly needs. Do not change
    this to branch on GPU presence without first publishing an 'amd64-cpu'
    archive for every bundle; requesting a key that doesn't exist in the
    manifest fails the install outright (see the archives.get(arch) lookup
    below), which would be worse than the current oversized-but-working
    download.
    """
    machine = platform.machine().lower()
    if machine in ("aarch64", "arm64"):
        return "arm64-cpu"
    return "amd64-gpu"


# -- Disk space --

def _existing_ancestor(path: str) -> str:
    """Nearest existing ancestor of path (so disk_usage never raises on a
    not-yet-created dir like the venv)."""
    p = os.path.abspath(path)
    while p and not os.path.exists(p):
        parent = os.path.dirname(p)
        if parent == p:
            break
        p = parent
    return p or "/"


def check_disk_space(path: str, needed_bytes: int, detail: str = "") -> None:
    """Fail if insufficient disk space on the filesystem holding path."""
    usage = shutil.disk_usage(_existing_ancestor(path))
    if usage.free < needed_bytes:
        free_gb = usage.free / (1024 ** 3)
        need_gb = needed_bytes / (1024 ** 3)
        suffix = f" ({detail})" if detail else ""
        fail(
            f"Insufficient disk space: need {need_gb:.1f} GB{suffix}, "
            f"have {free_gb:.1f} GB free. "
            f"Free up space and retry."
        )


def estimate_extracted(compressed: int, extracted: int) -> int:
    """Extracted-size estimate for the disk preflight. When the manifest omits
    extractedSize (0), the budget would otherwise collapse to just the
    compressed size and under-reserve for the extracted payload; fall back to a
    conservative 3x of compressed (measured extracted/compressed ratios reach
    ~3x). This is only the early sanity bail; the accurate guard is the
    real-on-disk re-check just before the destructive venv write."""
    return extracted if extracted > 0 else compressed * 3


def needed_download_disk_bytes(
    ai_dir: str,
    bundle_id: str,
    arch: str,
    compressed_size: int,
    extracted_size: int,
) -> int:
    """Calculate additional free bytes required on ai_dir before downloading.

    During download + extraction, both the compressed archive in staging/ and
    the extracted tree in staging-<bundleId>/ coexist on disk before the archive
    is removed. Any stale staging-<bundleId>/ directory from a crashed run is
    deleted first so its space is reclaimed, and any bytes already on disk in
    the resumable .tar.gz / .partial file are credited against the download
    portion so a retry does not double-count them (#1248).
    """
    stale_staging_dir = os.path.join(ai_dir, f"staging-{bundle_id}")
    if os.path.exists(stale_staging_dir):
        shutil.rmtree(stale_staging_dir, ignore_errors=True)

    extracted = estimate_extracted(compressed_size, extracted_size)
    needed = compressed_size + extracted + 500 * 1024 * 1024  # 500 MB buffer
    if needed <= 0:
        return 0

    staging_base = os.path.join(ai_dir, "staging")
    tar_path = os.path.join(staging_base, f"{bundle_id}-{arch}.tar.gz")
    # A leftover complete .tar.gz before download_and_verify starts is an orphan
    # from a run that died during extraction; remove it so download_with_resume
    # does not hold both .tar.gz and .tar.gz.partial on disk at once.
    if os.path.isfile(tar_path):
        _unlink_quietly(tar_path)

    already_staged = 0
    partial_path = tar_path + ".partial"
    try:
        if os.path.isfile(partial_path):
            already_staged = os.path.getsize(partial_path)
    except OSError:
        pass
    if compressed_size > 0:
        already_staged = min(already_staged, compressed_size)

    return max(0, needed - already_staged)


def dir_size(path: str) -> int:
    """Total size in bytes of all files under path (best-effort)."""
    total = 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def same_filesystem(a: str, b: str) -> bool:
    """True if paths a and b live on the same filesystem (so a rename between
    them is a cheap metadata op rather than a full copy)."""
    try:
        return os.stat(_existing_ancestor(a)).st_dev == os.stat(_existing_ancestor(b)).st_dev
    except OSError:
        return False


# -- Venv site-packages discovery --

def _probe_site_packages_dir(venv_path: str) -> tuple:
    """Resolve venv_path's site-packages directory through its own interpreter.

    Mirrors resolveVenvSitePackages in apps/api/src/lib/feature-status.ts (#1139):
    asks <venv>/bin/python3 for sysconfig.get_paths()['purelib'], refuses a
    resolved path outside venv_path (e.g. a symlinked system python3 with no
    pyvenv.cfg reporting the host's site-packages), and requires the directory
    to exist on disk. Returns (site_packages_dir, error_message).
    """
    venv_python = os.path.join(venv_path, "bin", "python3")
    if not os.path.exists(venv_python):
        return (
            "",
            f"The AI environment's Python interpreter at {venv_path} could not be queried "
            f"({venv_python} does not exist). Recreate the AI environment and retry.",
        )
    try:
        result = subprocess.run(
            [venv_python, "-c", "import sysconfig; print(sysconfig.get_paths()['purelib'])"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=10,
        )
    except (subprocess.TimeoutExpired, OSError) as e:
        return (
            "",
            f"The AI environment's Python interpreter at {venv_path} could not be queried ({e}). "
            f"Recreate the AI environment and retry.",
        )
    stdout = getattr(result, "stdout", None) or ""
    stderr = getattr(result, "stderr", None) or ""
    lines = [line.strip() for line in stdout.splitlines() if line.strip()]
    if result.returncode != 0 or not lines:
        detail = stderr.strip() or f"python3 exited with status {result.returncode}"
        return (
            "",
            f"The AI environment's Python interpreter at {venv_path} could not be queried ({detail}). "
            f"Recreate the AI environment and retry.",
        )
    raw_site_packages = lines[-1]
    try:
        is_abs = os.path.isabs(raw_site_packages)
        site_packages = os.path.realpath(raw_site_packages) if is_abs else ""
        resolved_venv = os.path.realpath(venv_path)
        is_dir = os.path.isdir(site_packages) if site_packages else False
    except (OSError, ValueError) as e:
        return (
            "",
            f"The AI environment's Python interpreter at {venv_path} returned an invalid "
            f"site-packages path ({e}). Recreate the AI environment and retry.",
        )
    if not is_abs:
        return (
            "",
            f"The AI environment's Python interpreter at {venv_path} reported a non-absolute "
            f"site-packages path ({raw_site_packages}). Recreate the AI environment and retry.",
        )
    if not site_packages.startswith(resolved_venv + os.sep):
        return (
            "",
            f"The AI environment's Python interpreter at {venv_path} reports a site-packages "
            f"directory ({site_packages}) outside the environment itself. "
            f"Recreate the AI environment and retry.",
        )
    if not is_dir:
        return (
            "",
            f"The AI environment at {venv_path} has no site-packages directory at {site_packages}. "
            f"Recreate the AI environment and retry.",
        )
    return (site_packages, "")


def get_site_packages_dir(venv_path: str) -> str:
    """Find the site-packages directory inside a Python venv."""
    site_packages, _err = _probe_site_packages_dir(venv_path)
    return site_packages


_default_get_site_packages_dir = get_site_packages_dir


# -- SHA256 verification --

def file_sha256(filepath: str, progress_cb=None) -> str:
    """Stream-hash a file and return the hex digest.

    progress_cb, when given, receives the cumulative bytes hashed so far. The
    install watchdog treats stderr progress frames as the only liveness
    signal, so callers hashing multi-GB archives report from inside the read
    loop (real work, not a timer)."""
    h = hashlib.sha256()
    done = 0
    with open(filepath, "rb") as f:
        while True:
            chunk = f.read(8192)
            if not chunk:
                break
            h.update(chunk)
            if progress_cb is not None:
                done += len(chunk)
                progress_cb(done)
    return h.hexdigest()


def make_activity_reporter(percent: int, stage: str, min_delta_bytes: int = 512 * 1024 * 1024):
    """Return a cumulative-bytes callback that emits a progress frame at most
    every min_delta_bytes of new activity.

    The percent stays fixed (the stage boundaries own the numbers); the frame
    itself is what keeps the stall watchdog fed, and the stage text carries a
    processed-bytes counter so a multi-GB stage visibly moves."""
    last_emitted = [None]

    def report(done_bytes: int) -> None:
        if last_emitted[0] is not None and done_bytes - last_emitted[0] < min_delta_bytes:
            return
        last_emitted[0] = done_bytes
        gb = done_bytes / (1024**3)
        emit_progress(percent, f"{stage} ({gb:.1f} GB processed)")

    return report


def make_move_reporter(percent: int, stage: str, every: int = 500):
    """Return a no-arg callback for move_tree that emits a progress frame
    every `every` entries moved. Same watchdog-feeding role as
    make_activity_reporter, keyed on entry count since moves have no byte
    stream to measure."""
    moved = [0]

    def report() -> None:
        moved[0] += 1
        if moved[0] % every == 0:
            emit_progress(percent, f"{stage} ({moved[0]} entries)")

    return report


def make_copy_activity_reporter(percent: int, stage: str):
    """Return a byte-DELTA callback for move_tree's cross-filesystem copies.

    Entry-count reporting goes silent for the whole duration of one huge
    file; this accumulates chunk deltas into the cumulative total
    make_activity_reporter expects, so a multi-GB copy emits every 512MB."""
    reporter = make_activity_reporter(percent, stage)
    total = [0]

    def report(delta_bytes: int) -> None:
        total[0] += delta_bytes
        reporter(total[0])

    return report


def make_download_reporter(
    expected_size: int,
    progress_start: int,
    progress_end: int,
    min_delta_bytes: int = 32 * 1024 * 1024,
    min_interval_s: float = 5.0,
):
    """Return a (done_bytes, total) callback that emits a moving-percent frame
    once every min_delta_bytes of new transfer, or every min_interval_s while
    bytes keep arriving, whichever comes first.

    The percent walks from progress_start toward progress_end by the
    manifest's compressed size (falling back to the transport's own total when
    the manifest has none), with the same stage text as the sequential
    downloader so the UI cannot tell the transports apart. Each frame is real
    bytes received, so it doubles as the liveness signal the install watchdog
    counts; a transfer that truly stalls stops emitting. The time bound keeps
    a slow link alive too: without it a trickle under 32 MB per stall budget
    would look stalled."""
    last_emitted = [None]
    last_emitted_at = [0.0]

    def report(done_bytes: int, total=None) -> None:
        now = time.monotonic()
        if last_emitted[0] is not None:
            if done_bytes <= last_emitted[0]:
                return
            if (
                done_bytes - last_emitted[0] < min_delta_bytes
                and now - last_emitted_at[0] < min_interval_s
            ):
                return
        last_emitted[0] = done_bytes
        last_emitted_at[0] = now
        size = expected_size if expected_size > 0 else (total or 0)
        if size > 0:
            pct = min(done_bytes / size, 1.0)
            progress = int(progress_start + pct * (progress_end - progress_start))
        else:
            progress = progress_start
        gb = done_bytes / (1024**3)
        emit_progress(min(progress, progress_end), f"Downloading... {gb:.1f} GB", done_bytes, size)

    return report


@contextlib.contextmanager
def hf_download_progress(on_bytes):
    """Route huggingface_hub's per-byte transfer updates to on_bytes(done, total)
    for the duration of the block.

    hf_hub_download takes no progress callback. Both of its transports
    (xet_get for Xet-backed repos, http_get otherwise) build their bar through
    huggingface_hub.utils.tqdm.tqdm, resolved on that module at call time, and
    call update(bytes) as data lands. A subclass swapped in for the download is
    the one seam that sees the bytes on both transports: the Xet client
    assembles the file from its chunk cache, so the staged .incomplete file on
    disk stays at 0 bytes until the transfer is over (issue #871).

    Yields None once hooked, or the reason the seam could not be hooked, so
    the caller can refuse to run a transfer it has no way to watch: the install
    watchdog counts stderr frames as the only liveness signal, and a silent
    multi-GB transfer is exactly what it kills."""
    reporting_broken = [False]

    def report(done: int, total) -> None:
        # Progress is advisory: a reporter bug must not abort a multi-GB
        # transfer from inside the client's callback. Stop reporting after
        # the first failure and leave the reason on stderr for the install
        # log (the Node side keeps the last lines for error reporting).
        if reporting_broken[0]:
            return
        try:
            on_bytes(done, total)
        except Exception as e:
            reporting_broken[0] = True
            try:
                sys.stderr.write(f"download progress reporting stopped: {e}\n")
            except OSError:
                pass

    try:
        hub_tqdm = importlib.import_module("huggingface_hub.utils.tqdm")
        base = hub_tqdm.tqdm

        class ReportingTqdm(base):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                # tqdm seeds n with `initial` even when the bar is disabled,
                # which is where a resumed transfer starts counting from.
                self._bytes_done = self.n

            def update(self, n=1):
                self._bytes_done += n
                report(self._bytes_done, self.total)
                return super().update(n)

    except Exception as e:
        # No module, or a tqdm that cannot be subclassed.
        yield f"{type(e).__name__}: {e}"
        return

    hub_tqdm.tqdm = ReportingTqdm
    try:
        yield None
    finally:
        hub_tqdm.tqdm = base


def _unlink_quietly(path: str) -> None:
    """Best-effort delete for cleanup on error paths; a failed unlink must
    never mask the error being reported."""
    try:
        os.unlink(path)
    except OSError:
        pass


# -- Download with resume --

def _set_env_temporarily(key: str, value: str):
    previous = os.environ.get(key)
    os.environ[key] = value
    return previous


def _restore_env(key: str, previous) -> None:
    if previous is None:
        os.environ.pop(key, None)
    else:
        os.environ[key] = previous


def _cleanup_hf_local_dir(local_dir: str, archive_file: str) -> None:
    if "/" in archive_file:
        top_level = archive_file.split("/", 1)[0]
        shutil.rmtree(os.path.join(local_dir, top_level), ignore_errors=True)
    shutil.rmtree(os.path.join(local_dir, ".cache"), ignore_errors=True)


def ensure_hf_hub(venv_path: str) -> None:
    """Guarantee the accelerated Hugging Face client is importable before the
    download so the multi-GB bundle transfer takes the fast Xet path.

    The installer runs under the on-disk venv (PYTHON_VENV_PATH, i.e.
    /data/ai/venv in Docker). That venv is normally seeded from the image's
    /opt/venv, which bakes huggingface-hub[hf_xet]. But an install whose venv
    predates the base package (an upgrade where the reseed stamp didn't move, a
    hand-copied or offline-imported venv) would import-fail in
    download_with_hf_hub and silently fall back to the slow single-stream urllib
    downloader. Self-heal by pip-installing the client into this same venv.

    A bundle install already requires network and lifts the offline guard (see
    main()), so this adds no new offline dependency; if the pip install fails we
    fall through to the resumable urllib downloader, the correct degraded path.
    """
    try:
        import huggingface_hub  # noqa: F401

        return
    except Exception:
        pass

    python_path = os.path.join(venv_path, "bin", "python3")
    if not os.path.exists(python_path):
        return

    if not acquire_venv_write_lock():
        fail(VENV_LOCK_REFUSED)
    emit_progress(1, "Preparing accelerated download client...")
    try:
        subprocess.run(
            [
                python_path, "-m", "pip", "install", "--quiet",
                "huggingface-hub[hf_xet,hf_transfer]==0.36.2",
            ],
            capture_output=True, text=True, timeout=300, check=True,
        )
        # The finder caches the venv's site-packages listing; drop it so the
        # just-installed package is visible to the import in download_with_hf_hub.
        importlib.invalidate_caches()
    except subprocess.CalledProcessError as e:
        err_msg = (e.stderr or "").strip()
        emit_progress(1, f"Accelerated client unavailable (pip failed: {err_msg}); using resumable download.")
    except Exception as e:
        emit_progress(1, f"Accelerated client unavailable ({e}); using resumable download.")
    finally:
        release_venv_write_lock()


def download_with_hf_hub(
    bundle_repo: str,
    archive_file: str,
    dest: str,
    expected_size: int,
    progress_start: int,
    progress_end: int,
) -> bool:
    """Download through huggingface_hub when available.

    huggingface_hub 0.32+ can use hf_xet for faster large-file transfers and
    manages retries/resume internally. Return False when the client is missing
    or fails so callers can fall back to the manual urllib downloader.
    """
    try:
        from huggingface_hub import hf_hub_download
    except Exception:
        return False

    # Enable hf_transfer (Rust multi-connection downloader) ONLY when the
    # package is actually importable. For a Xet-backed repo hf_xet takes
    # precedence and this is a no-op, but if the Xet CAS endpoint is unreachable
    # (e.g. a firewall that allows huggingface.co but blocks transfer.xethub.hf.co)
    # hf_hub_download falls back to plain HTTP, and hf_transfer makes that
    # fallback multi-connection instead of single-stream. Gating on the import
    # avoids the "HF_HUB_ENABLE_HF_TRANSFER set but package missing" hard error
    # on a venv that only has hf_xet.
    try:
        import hf_transfer  # noqa: F401

        os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    except Exception:
        pass

    local_dir = os.path.dirname(dest)
    os.makedirs(local_dir, exist_ok=True)
    emit_progress(progress_start, "Downloading with accelerated Hugging Face client...")

    previous_progress = _set_env_temporarily("HF_HUB_DISABLE_PROGRESS_BARS", "1")
    report = make_download_reporter(expected_size, progress_start, progress_end)
    try:
        with hf_download_progress(report) as unhooked:
            if unhooked:
                # The sequential downloader frames every chunk, so it is the
                # transport that can be watched; a silent accelerated transfer
                # would be killed as stalled after INSTALL_STALL_MS.
                emit_progress(
                    progress_start,
                    f"Accelerated client cannot report progress ({unhooked}); "
                    "using resumable download.",
                )
                return False
            downloaded_path = hf_hub_download(
                repo_id=bundle_repo,
                filename=archive_file,
                repo_type="model",
                local_dir=local_dir,
            )
    except InstallCancelled:
        _cleanup_hf_local_dir(local_dir, archive_file)
        raise
    except Exception as e:
        emit_progress(
            progress_start,
            f"Accelerated download unavailable, using resumable fallback: {e}",
        )
        # Reclaim any partial blob/metadata hf_hub_download staged under
        # local_dir/.cache so the urllib fallback starts clean and disk is freed.
        _cleanup_hf_local_dir(local_dir, archive_file)
        return False
    finally:
        _restore_env("HF_HUB_DISABLE_PROGRESS_BARS", previous_progress)

    try:
        if not os.path.exists(downloaded_path):
            emit_progress(
                progress_start,
                "Accelerated download did not produce an archive, using resumable fallback...",
            )
            return False

        if os.path.abspath(downloaded_path) != os.path.abspath(dest):
            if os.path.exists(dest):
                os.unlink(dest)
            os.replace(downloaded_path, dest)

        size = os.path.getsize(dest)
        if expected_size > 0:
            pct = min(size / expected_size, 1.0)
            progress = int(progress_start + pct * (progress_end - progress_start))
        else:
            progress = progress_end
        emit_progress(
            min(progress, progress_end),
            f"Downloaded with accelerated client ({size / (1024**3):.1f} GB)",
        )
        return True
    except Exception as e:
        emit_progress(
            progress_start,
            f"Accelerated download post-processing failed, using resumable fallback: {e}",
        )
        return False
    finally:
        # Always drop the hf staging tree (local_dir/<top>, local_dir/.cache).
        # On success the archive is already moved to dest; on any failure this
        # stops the transient hf cache copy from leaking across the fallback.
        _cleanup_hf_local_dir(local_dir, archive_file)


def download_with_resume(
    url: str,
    dest: str,
    expected_size: int,
    progress_start: int,
    progress_end: int,
) -> None:
    """Download a file with resume support via Range headers.

    Uses .partial and .meta sidecar files for crash recovery.
    """
    partial_path = dest + ".partial"
    meta_path = dest + ".meta"

    # Check for existing partial download
    bytes_downloaded = 0
    if os.path.exists(partial_path) and os.path.exists(meta_path):
        try:
            with open(meta_path, "r") as f:
                meta = json.load(f)
            bytes_downloaded = meta.get("bytesDownloaded", 0)
            if bytes_downloaded > 0:
                actual_size = os.path.getsize(partial_path)
                if actual_size != bytes_downloaded:
                    bytes_downloaded = 0  # Mismatch, restart
        except (json.JSONDecodeError, OSError):
            bytes_downloaded = 0

    if bytes_downloaded == 0 and os.path.exists(partial_path):
        os.unlink(partial_path)

    def _cleanup_partial() -> None:
        for p in (partial_path, meta_path):
            if os.path.exists(p):
                try:
                    os.unlink(p)
                except OSError:
                    pass

    max_retries = 5
    for attempt in range(max_retries):
        try:
            headers = {"User-Agent": "snapotter-installer/2.0"}
            if bytes_downloaded > 0:
                headers["Range"] = f"bytes={bytes_downloaded}-"
                emit_progress(
                    progress_start,
                    f"Resuming download from {bytes_downloaded / (1024**3):.1f} GB...",
                )

            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=300) as resp:
                status = getattr(resp, "status", None) or resp.getcode()
                # If we asked to resume (sent a Range) but the server sent the
                # whole file back (200 instead of 206 Partial Content -- a proxy
                # or CDN that ignores Range), restart from byte 0. Appending a
                # full body onto the existing partial would corrupt the archive
                # and fail the checksum on every retry.
                if bytes_downloaded > 0 and status != 206:
                    bytes_downloaded = 0
                mode = "ab" if bytes_downloaded > 0 else "wb"
                next_meta_at = bytes_downloaded + DOWNLOAD_META_BYTES
                with open(partial_path, mode) as f:
                    while True:
                        chunk = resp.read(DOWNLOAD_CHUNK_BYTES)
                        if not chunk:
                            break
                        f.write(chunk)
                        bytes_downloaded += len(chunk)

                        # Update progress
                        if expected_size > 0:
                            pct = bytes_downloaded / expected_size
                            progress = int(
                                progress_start + pct * (progress_end - progress_start)
                            )
                            progress = min(progress, progress_end)
                            stage = f"Downloading... {bytes_downloaded / (1024**3):.1f} GB"
                            emit_progress(progress, stage, bytes_downloaded, expected_size)

                        # Write meta periodically so a crash can resume.
                        if bytes_downloaded >= next_meta_at:
                            with open(meta_path, "w") as mf:
                                json.dump({"bytesDownloaded": bytes_downloaded}, mf)
                            next_meta_at = bytes_downloaded + DOWNLOAD_META_BYTES

            # Guard against a truncated body or an error page served as the
            # archive: the completed size must match what the manifest expects.
            # A mismatch is retryable (transient truncation / a stale CDN edge).
            if expected_size > 0 and bytes_downloaded != expected_size:
                raise RuntimeError(
                    f"incomplete download: got {bytes_downloaded} bytes, "
                    f"expected {expected_size} (truncated response or error page)"
                )

            # Download complete
            os.rename(partial_path, dest)
            if os.path.exists(meta_path):
                os.unlink(meta_path)
            return

        except urllib.error.HTTPError as e:
            # HTTPError subclasses OSError, so it MUST be caught before the
            # OSError clause below. 4xx (except 408 Timeout / 429 Too Many
            # Requests) won't fix on retry -- a wrong URL, a private repo, or a
            # removed archive -- so fail fast with the manual-download hint.
            if 400 <= e.code < 500 and e.code not in (408, 429):
                _cleanup_partial()
                raise RuntimeError(
                    f"Download failed with HTTP {e.code} ({e.reason}). The archive "
                    f"URL may be wrong or access-restricted."
                )
            _retry_or_raise(e, attempt, max_retries, bytes_downloaded, meta_path,
                            progress_start, _cleanup_partial)
        except OSError as e:
            # Disk full is not transient: retrying can't create space. Fail fast
            # with an actionable message instead of burning the backoff budget.
            # (URLError/connection errors also land here; their errno is None, so
            # they fall through to the retry path.)
            if getattr(e, "errno", None) == errno.ENOSPC:
                _cleanup_partial()
                raise RuntimeError(
                    "Ran out of disk space while downloading the bundle. "
                    "Free up space and retry."
                )
            _retry_or_raise(e, attempt, max_retries, bytes_downloaded, meta_path,
                            progress_start, _cleanup_partial)
        except Exception as e:
            _retry_or_raise(e, attempt, max_retries, bytes_downloaded, meta_path,
                            progress_start, _cleanup_partial)


def _retry_or_raise(err, attempt, max_retries, bytes_downloaded, meta_path,
                    progress_start, cleanup) -> None:
    """Shared transient-failure handler for download_with_resume: persist resume
    metadata and back off, or clean up and raise on the final attempt."""
    try:
        with open(meta_path, "w") as mf:
            json.dump({"bytesDownloaded": bytes_downloaded}, mf)
    except OSError:
        pass

    if attempt < max_retries - 1:
        delay = min(60, 5 * (2 ** attempt))
        emit_progress(
            progress_start,
            f"Download failed (attempt {attempt + 1}/{max_retries}), "
            f"retrying in {delay}s: {err}",
        )
        time.sleep(delay)
    else:
        cleanup()
        raise RuntimeError(f"Failed to download after {max_retries} attempts: {err}")


def hf_endpoint() -> str:
    """Base URL for Hugging Face downloads, read the way huggingface_hub reads
    it, so a mirror set in HF_ENDPOINT covers the sequential fallback and the
    manual hint as well as the accelerated client (#4843)."""
    return (os.environ.get("HF_ENDPOINT", "").strip() or "https://huggingface.co").rstrip("/")


def download_and_verify(
    bundle_repo: str,
    archive_file: str,
    tar_path: str,
    expected_sha256: str,
    compressed_size: int,
) -> None:
    """Download the bundle archive to tar_path and verify its SHA256.

    The first attempt prefers the accelerated Hugging Face client, which
    assembles the file with parallel offset writes. On some storage backends
    (network mounts, FUSE bind mounts) that write pattern can corrupt the
    assembled file even though every transfer step reports success, and
    re-running the same client just reproduces the corruption (issue #714).
    So a checksum mismatch is retried over the plain sequential downloader:
    single-stream append-only writes are the most widely compatible pattern.
    (When the accelerated client was unavailable, the first attempt was
    already sequential and the retry is simply a fresh download.)
    """
    url = f"{hf_endpoint()}/{bundle_repo}/resolve/main/{archive_file}"
    # The hint lands in the install error the admin UI shows and the logs keep,
    # so a mirror's user:password never goes into it.
    parts = urllib.parse.urlsplit(url)
    display_url = parts._replace(netloc=parts.netloc.rpartition("@")[2]).geturl()
    manual_hint = (
        f"You can download the bundle manually from:\n"
        f"  {display_url}\n"
        f"Then upload it via Settings > AI Features > Offline Import."
    )

    def read_back_sha256() -> str:
        # An IO error while hashing a multi-GB file is a live possibility on
        # the flaky mounts this retry exists for; it must surface as a JSON
        # error frame the Node bridge can parse, not a raw traceback.
        try:
            return file_sha256(
                tar_path,
                progress_cb=make_activity_reporter(86, "Verifying integrity..."),
            )
        except OSError as e:
            fail(
                f"Could not read back the downloaded archive to verify it "
                f"({e}). This points at the storage backing the data "
                f"volume.\n\n{manual_hint}"
            )

    try:
        if not download_with_hf_hub(
            bundle_repo, archive_file, tar_path, compressed_size, 2, 85
        ):
            download_with_resume(url, tar_path, compressed_size, 2, 85)
    except RuntimeError as e:
        fail(f"{e}\n\n{manual_hint}")

    emit_progress(86, "Verifying integrity...")
    actual = read_back_sha256()
    if actual == expected_sha256:
        return

    # A mismatch is positive evidence of corruption, so discard every byte of
    # the first attempt: the assembled file AND the .partial/.meta resume
    # sidecars a previously killed run may have left, which the sequential
    # downloader would otherwise weld stale bytes from. Cleanup is best-effort
    # (the downloader renames over tar_path anyway); the retry matters more.
    for stale in (tar_path, tar_path + ".partial", tar_path + ".meta"):
        _unlink_quietly(stale)
    emit_progress(86, "Checksum mismatch, retrying with the sequential downloader...")
    try:
        download_with_resume(url, tar_path, compressed_size, 2, 85)
    except RuntimeError as e:
        fail(
            f"Checksum mismatch on the first download (expected "
            f"{expected_sha256}, got {actual}), and the sequential "
            f"re-download then failed: {e}\n\n{manual_hint}"
        )

    actual = read_back_sha256()
    if actual != expected_sha256:
        _unlink_quietly(tar_path)
        fail(
            f"SHA256 checksum mismatch after re-download.\n"
            f"Expected: {expected_sha256}\n"
            f"Actual:   {actual}\n"
            f"The re-download used the plain sequential downloader, so a repeat "
            f"mismatch usually points at the storage backing the data volume "
            f"(network mounts and FUSE filesystems can alter large files) or a "
            f"proxy rewriting the transfer.\n\n{manual_hint}"
        )


# -- Safe tar extraction --

class _CountingReader:
    """File wrapper that reports cumulative bytes read to a callback.

    Extraction reads the compressed archive through this wrapper, so every
    callback corresponds to real decompression work: the liveness signal the
    install watchdog needs cannot outlive a genuinely wedged extract. The
    count is cumulative across seeks (tarfile re-reads the gzip stream), so
    reported values are always monotonic."""

    def __init__(self, raw, progress_cb):
        self._raw = raw
        self._progress_cb = progress_cb
        self._count = 0

    def read(self, n=-1):
        data = self._raw.read(n)
        if data:
            self._count += len(data)
            self._progress_cb(self._count)
        return data

    def seek(self, *args):
        return self._raw.seek(*args)

    def tell(self):
        return self._raw.tell()

    def close(self):
        return self._raw.close()


def safe_extract(tar_path: str, staging_dir: str, progress_cb=None) -> None:
    """Extract a tar.gz with security guards.

    progress_cb, when given, receives cumulative compressed bytes read."""
    os.makedirs(staging_dir, exist_ok=True)
    with open(tar_path, "rb") as raw:
        fileobj = _CountingReader(raw, progress_cb) if progress_cb is not None else raw
        with tarfile.open(fileobj=fileobj, mode="r:gz") as tf:
            for member in tf.getmembers():
                # Block symlinks, hardlinks, devices
                if not member.isfile() and not member.isdir():
                    raise RuntimeError(f"Blocked unsafe tar entry type: {member.name}")
                # Block absolute paths and traversal
                if member.name.startswith("/") or ".." in member.name.split("/"):
                    raise RuntimeError(f"Blocked unsafe tar path: {member.name}")
            # The filter= kwarg was added in Python 3.12; the manual guards above
            # already block unsafe entries on older interpreters (e.g. 3.11).
            if sys.version_info >= (3, 12):
                tf.extractall(staging_dir, filter="data")
            else:
                tf.extractall(staging_dir)


# -- File move --

COPY_CHUNK_BYTES = 8 * 1024 * 1024


def _copy_file_with_activity(src: str, dst: str, copy_activity_cb) -> None:
    """shutil.copy2 equivalent (data + metadata) that reports byte deltas per
    chunk, so a cross-filesystem copy of one multi-GB file still feeds the
    stall watchdog."""
    with open(src, "rb") as fsrc, open(dst, "wb") as fdst:
        while True:
            chunk = fsrc.read(COPY_CHUNK_BYTES)
            if not chunk:
                break
            fdst.write(chunk)
            if copy_activity_cb is not None:
                copy_activity_cb(len(chunk))
    shutil.copystat(src, dst)


def move_tree(src: str, dst: str, progress_cb=None, copy_activity_cb=None) -> None:
    """Merge src into dst, replacing entries crash-atomically where possible.

    This writes into the SHARED /data/ai/venv site-packages, so a crash mid-move
    must never leave a package in a half-replaced state (that tears the venv and
    breaks every other AI tool). For a file replacing a file, os.replace swaps in
    place with NO delete-then-write window, so an interruption leaves either the
    old or the new file intact, never a missing one. Cross-filesystem copies go
    through a temp sibling then an atomic rename for the same reason. Renames
    (vs copytree) also avoid transiently doubling the payload on disk.

    progress_cb, when given, is called once per entry moved; copy_activity_cb
    receives byte deltas during cross-filesystem copies. Together they keep
    liveness frames flowing whether the payload is many small entries or a
    few huge ones."""
    if not os.path.isdir(src):
        return
    os.makedirs(dst, exist_ok=True)
    for name in os.listdir(src):
        s = os.path.join(src, name)
        d = os.path.join(dst, name)
        if os.path.isdir(s) and os.path.isdir(d):
            # Both dirs exist: merge recursively rather than replace.
            move_tree(s, d, progress_cb, copy_activity_cb)
            continue
        try:
            # A type mismatch (dir<->file) can't be atomically swapped by rename,
            # so clear the destination first. A file-over-file or new entry needs
            # no pre-delete: os.replace is atomic and leaves no torn window.
            if os.path.exists(d) and os.path.isdir(d) != os.path.isdir(s):
                if os.path.isdir(d):
                    shutil.rmtree(d)
                else:
                    os.remove(d)
            os.replace(s, d)
            if progress_cb is not None:
                progress_cb()
            continue
        except OSError as e:
            if getattr(e, "errno", None) != errno.EXDEV:
                raise
        # Cross-filesystem: rename isn't allowed. Copy to a temp sibling and then
        # atomically replace, so a mid-copy ENOSPC never leaves a truncated file
        # where a working one used to be.
        if os.path.isdir(s):
            if os.path.exists(d):
                shutil.rmtree(d)
            shutil.copytree(
                s,
                d,
                copy_function=lambda cs, cd: _copy_file_with_activity(cs, cd, copy_activity_cb),
            )
        else:
            tmp = d + ".part"
            _copy_file_with_activity(s, tmp, copy_activity_cb)
            os.replace(tmp, d)
        if progress_cb is not None:
            progress_cb()
    # Remove whatever remains of src (emptied by renames, or copied originals).
    shutil.rmtree(src, ignore_errors=True)
    if dst:
        _displaced_onnx_dist_infos.pop(os.path.abspath(dst), None)


# -- ONNX Runtime flavor reconciliation (GPU wins) --

# Keyed by os.path.abspath(site_packages_dir) -> [(version, dist_info, meta_files_or_None)]
_displaced_onnx_dist_infos: dict = {}


def _onnx_dist_infos(sp_dir: str) -> tuple:
    """Return (cpu, gpu) lists of onnxruntime dist-info directory names.

    Wheel metadata dirs are `<normalized-name>-<version>.dist-info`, and name
    normalization turns every other onnxruntime distribution into
    `onnxruntime_<suffix>` (onnxruntime-gpu -> onnxruntime_gpu), so a directory
    starting with exactly "onnxruntime-" can only be the CPU build.
    """
    if not os.path.isdir(sp_dir):
        return ([], [])
    names = os.listdir(sp_dir)
    cpu = sorted(n for n in names if n.startswith("onnxruntime-") and n.endswith(".dist-info"))
    gpu = sorted(n for n in names if n.startswith("onnxruntime_gpu-") and n.endswith(".dist-info"))
    return (cpu, gpu)


def _onnx_owned_files(sp_dir: str, dist_info: str) -> list:
    """Relative paths owned by an onnxruntime or onnxruntime-gpu dist-info.

    Reads RECORD when present; falls back to walking onnxruntime/ (and its
    .libs directories) only when RECORD is absent, so synthetic test trees
    that lay out METADATA without RECORD still quarantine and roll back.
    """
    dist_info_dir = os.path.join(sp_dir, dist_info)
    if not os.path.isdir(dist_info_dir):
        return []
    recorded = distribution_files(sp_dir, dist_info)
    if recorded or os.path.exists(os.path.join(dist_info_dir, "RECORD")):
        return recorded
    paths = []
    for top in ("onnxruntime", "onnxruntime.libs", "onnxruntime_gpu.libs"):
        top_dir = os.path.join(sp_dir, top)
        if not os.path.isdir(top_dir):
            continue
        for root, _dirs, files in os.walk(top_dir):
            for name in sorted(files):
                rel = os.path.relpath(os.path.join(root, name), sp_dir).replace("\\", "/")
                paths.append(rel)
    return paths


def reconcile_onnxruntime(
    staging_sp: str, site_packages_dir: str, quarantine_dir: str = ""
) -> None:
    """Never let a bundle downgrade the venv's ONNX Runtime from GPU to CPU.

    `onnxruntime` (CPU) and `onnxruntime-gpu` unpack into the SAME package
    directory (`onnxruntime/`), so whichever bundle lands last wins
    file-by-file. A CPU build arriving after the GPU build (e.g. transcription's
    faster-whisper dependency, after background-removal put onnxruntime-gpu in
    place) silently strips CUDAExecutionProvider while the surviving
    onnxruntime_gpu dist-info keeps claiming it is installed (#490). The GPU
    build ships CPUExecutionProvider too, so it satisfies every consumer of the
    CPU build; the reverse is not true. Hence: GPU wins, in both install orders.
    """
    staging_cpu, staging_gpu = _onnx_dist_infos(staging_sp)
    venv_cpu, venv_gpu = _onnx_dist_infos(site_packages_dir)
    if site_packages_dir:
        _displaced_onnx_dist_infos.pop(os.path.abspath(site_packages_dir), None)

    if staging_cpu and (venv_gpu or staging_gpu):
        # Incoming CPU flavor while a GPU build exists: drop the CPU metadata,
        # and when the staged package files ARE the CPU build (no GPU flavor in
        # this same bundle), drop them too so they cannot clobber the venv's
        # GPU libraries.
        for name in staging_cpu:
            shutil.rmtree(os.path.join(staging_sp, name), ignore_errors=True)
        if not staging_gpu:
            pkg_dir = os.path.join(staging_sp, "onnxruntime")
            if os.path.isdir(pkg_dir):
                shutil.rmtree(pkg_dir, ignore_errors=True)
        sys.stderr.write(
            "[install] kept the GPU build of onnxruntime: dropped this bundle's CPU "
            "onnxruntime so it cannot disable CUDA for other AI tools (#490)\n"
        )
        sys.stderr.flush()

    if staging_gpu and venv_cpu:
        # Incoming GPU flavor over a CPU install: the GPU files win the merge;
        # clear the venv's stale CPU metadata so pip reflects reality. This also
        # makes reinstalling any GPU bundle repair a venv clobbered before this
        # guard existed. When quarantine_dir is given, hold the displaced CPU
        # package and its dist-info in quarantine so a failed install rolls
        # back to the working CPU build (#2612).
        if quarantine_dir:
            gpu_dist_info = sorted(staging_gpu)[-1]
            _, sep, gpu_version = gpu_dist_info[: -len(DIST_INFO_SUFFIX)].rpartition("-")
            if not sep or not gpu_version:
                gpu_version = gpu_dist_info
            staged_files = [
                rel
                for rel in _onnx_owned_files(staging_sp, gpu_dist_info)
                if os.path.exists(os.path.join(staging_sp, rel))
            ]
            replaces = {rel.split("/")[0] for rel in staged_files}
            if os.path.isdir(os.path.join(staging_sp, "onnxruntime")):
                replaces.update(("onnxruntime", "onnxruntime.libs"))
            superseded = []
            for dist_info in venv_cpu + venv_gpu:
                _, v_sep, ver = dist_info[: -len(DIST_INFO_SUFFIX)].rpartition("-")
                superseded.append((ver if (v_sep and ver) else dist_info, dist_info))
            _supersede_distributions_impl(
                site_packages_dir,
                [
                    {
                        "name": "onnxruntime-gpu",
                        "version": gpu_version,
                        "dist_info": gpu_dist_info,
                        "files": staged_files,
                        "replaces": replaces,
                        "superseded": superseded,
                    }
                ],
                quarantine_dir,
                log_replacements=False,
            )
            if site_packages_dir:
                _displaced_onnx_dist_infos[os.path.abspath(site_packages_dir)] = [
                    (ver, di, None) for ver, di in superseded
                ]
        else:
            saved = []
            for name in venv_cpu:
                _, sep, version = name[: -len(DIST_INFO_SUFFIX)].rpartition("-")
                if not sep or not version:
                    version = name
                di_root = os.path.join(site_packages_dir, name)
                meta_files = {}
                if os.path.isdir(di_root):
                    for root, _dirs, files in os.walk(di_root):
                        for fname in files:
                            full = os.path.join(root, fname)
                            rel = os.path.relpath(full, site_packages_dir).replace("\\", "/")
                            with open(full, "rb") as f:
                                meta_files[rel] = f.read()
                saved.append((version, name, meta_files))
                shutil.rmtree(di_root, ignore_errors=True)
            if saved and site_packages_dir:
                _displaced_onnx_dist_infos[os.path.abspath(site_packages_dir)] = saved
        sys.stderr.write(
            "[install] replacing the CPU build of onnxruntime with the GPU build; "
            "removed its stale metadata\n"
        )
        sys.stderr.flush()


def reconcile_opencv(staging_sp: str, site_packages_dir: str) -> None:
    """Drop orphan OpenCV metadata and .libs directories from bundle staging.

    In build-bundle.sh, /opt/venv already holds cv2/ from basePackages
    (opencv-python-headless==4.10.0.84), so Step 6's top-level diff excludes
    cv2/. Bundles whose dependencies pulled opencv-contrib-python (via
    mediapipe) before Step 4.7 existed therefore shipped
    opencv_contrib_python-*.dist-info and opencv_contrib_python.libs/ WITHOUT
    cv2/. Merging those orphan directories into a venv whose cv2.abi3.so links
    against a different build's libpng16-*.so replaces the .libs directory while
    leaving the old cv2.abi3.so behind, breaking every cv2 import (#1248).
    """
    if not os.path.isdir(staging_sp):
        return
    # Base OpenCV lives in /opt/venv; a bundle delta without cv2/ must never
    # place OpenCV dist-info or .libs directories on its own.
    if os.path.isdir(os.path.join(staging_sp, "cv2")):
        return
    removed = []
    for name in os.listdir(staging_sp):
        is_cv_dist = (
            name.startswith(
                (
                    "opencv_python-",
                    "opencv_python_headless-",
                    "opencv_contrib_python-",
                    "opencv_contrib_python_headless-",
                )
            )
            and name.endswith(".dist-info")
        )
        is_cv_libs = name in (
            "opencv_python.libs",
            "opencv_python_headless.libs",
            "opencv_contrib_python.libs",
            "opencv_contrib_python_headless.libs",
        )
        if is_cv_dist or is_cv_libs:
            shutil.rmtree(os.path.join(staging_sp, name), ignore_errors=True)
            removed.append(name)
    if removed:
        sys.stderr.write(
            f"[install] dropped orphan OpenCV entries from bundle delta (no cv2/ in bundle): {', '.join(sorted(removed))}\n"
        )
        sys.stderr.flush()


def _venv_python_major_minor(venv_python: str) -> str:
    """Return 'major.minor' of venv_python, or '' if it cannot be queried."""
    try:
        proc = subprocess.run(
            [venv_python, "-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if proc.returncode == 0:
            return proc.stdout.strip()
    except Exception:
        pass
    return ""


# -- Distribution reconciliation (one version per distribution) --

DIST_INFO_SUFFIX = ".dist-info"


def canonical_dist_name(name: str) -> str:
    """Normalize a distribution name the way PEP 503 does, so the same project
    compares equal however its wheel spelled it (`hf-xet`, `hf_xet`, `HF.Xet`)."""
    return re.sub(r"[-_.]+", "-", name).lower()


def list_distributions(sp_dir: str) -> dict:
    """Map canonical distribution name -> [(version, dist-info dir name), ...].

    A healthy site-packages holds exactly one entry per name. A venv merged by
    an installer that never uninstalls can hold several, which is the corruption
    this section exists to prevent: `move_tree` copies file over file, so the
    two versions overlay and CPython can end up loading one version's compiled
    extension underneath the other's Python modules.
    """
    found = {}
    if not os.path.isdir(sp_dir):
        return found
    for entry in os.listdir(sp_dir):
        if not entry.endswith(DIST_INFO_SUFFIX):
            continue
        name, sep, version = entry[: -len(DIST_INFO_SUFFIX)].rpartition("-")
        if not sep or not name:
            continue
        found.setdefault(canonical_dist_name(name), []).append((version, entry))
    return found


def distribution_files(sp_dir: str, dist_info: str) -> list:
    """Relative paths a distribution owns, read from its RECORD.

    Entries that point outside site-packages (console scripts are recorded as
    `../../bin/<name>`) are skipped: they cannot shadow an import, and deleting
    outside the directory we were handed is not this function's business.
    """
    record = os.path.join(sp_dir, dist_info, "RECORD")
    if not os.path.exists(record):
        return []
    paths = []
    with open(record, newline="", errors="replace") as f:
        for row in csv.reader(f):
            if not row:
                continue
            rel = row[0].strip().replace("\\", "/")
            if not rel or rel.startswith("/") or ".." in rel.split("/"):
                continue
            paths.append(rel)
    return paths


def paths_claimed_by_others(sp_dir: str, exclude: set) -> set:
    """Every file some OTHER installed distribution says it owns.

    Distributions are supposed to own disjoint files, and almost all of them do.
    The exceptions are the ones that package the same import under different
    project names: `opencv-python`, `opencv-python-headless` and
    `opencv-contrib-python` all write `cv2/`, exactly as `onnxruntime` and
    `onnxruntime-gpu` both write `onnxruntime/`. Uninstalling one of those by its
    RECORD would take the shared import away from the siblings that are still
    installed, and the merge only puts back the files of the distribution it is
    placing, so `cv2` would simply vanish.

    Shared files are therefore left where they are and let the merge overwrite
    them, which is what pip does with these packages too. The version metadata
    still ends up single-valued, which is the invariant that matters.
    """
    claimed = set()
    if not os.path.isdir(sp_dir):
        return claimed
    for entry in os.listdir(sp_dir):
        if entry.endswith(DIST_INFO_SUFFIX) and entry not in exclude:
            claimed.update(distribution_files(sp_dir, entry))
    return claimed


def _is_inside(root: str, path: str) -> bool:
    return not os.path.relpath(os.path.abspath(path), os.path.abspath(root)).startswith("..")


def _relocate(src_root: str, dst_root: str, rel_path: str) -> bool:
    """Move one relative entry between two trees, keeping its relative position."""
    src = os.path.join(src_root, rel_path)
    if not os.path.exists(src) and not os.path.islink(src):
        return False
    dst = os.path.join(dst_root, rel_path)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    try:
        os.replace(src, dst)
    except OSError as e:
        if getattr(e, "errno", None) != errno.EXDEV:
            raise
        shutil.move(src, dst)
    return True


def _prune_empty_parents(root: str, rel_path: str) -> None:
    """Drop directories emptied by a removal, stopping at root and at the first
    directory that still holds something (another distribution's files)."""
    directory = os.path.dirname(os.path.join(root, rel_path))
    while _is_inside(root, directory) and os.path.abspath(directory) != os.path.abspath(root):
        try:
            os.rmdir(directory)
        except OSError:
            return
        directory = os.path.dirname(directory)


def _discard_stale_bytecode(root: str, rel_path: str) -> None:
    """Remove the cached bytecode of a source file that just left the tree.

    A `.pyc` whose `.py` is gone is not importable, but it does keep the package
    directory non-empty, which would stop `_prune_empty_parents` from clearing
    the way for the incoming version.
    """
    if not rel_path.endswith(".py"):
        return
    directory, base = os.path.split(os.path.join(root, rel_path))
    cache = os.path.join(directory, "__pycache__")
    for stale in glob.glob(os.path.join(cache, base[:-3] + ".*.pyc")):
        try:
            os.unlink(stale)
        except OSError:
            pass
    try:
        os.rmdir(cache)
    except OSError:
        pass


def plan_reconciliation(staging_sp: str, sp_dir: str) -> list:
    """Work out, per distribution the bundle is about to place, what it displaces.

    One entry per staged distribution that will actually change the venv:

        {"name", "version", "dist_info", "files", "superseded": [(version, dir)]}

    `superseded` holds every copy already installed under a different version.
    A distribution already present at the staged version is left out entirely:
    placing it is a no-op, so there is nothing to remove and nothing to undo.
    """
    staged = list_distributions(staging_sp)
    installed = list_distributions(sp_dir)
    displaced_onnx = (
        _displaced_onnx_dist_infos.get(os.path.abspath(sp_dir), [])
        if sp_dir
        else []
    )
    plan = []
    for name in sorted(staged):
        version, dist_info = sorted(staged[name])[-1]
        existing = installed.get(name, [])
        superseded = [copy for copy in existing if copy[0] != version]
        if name == "onnxruntime-gpu":
            if installed.get("onnxruntime") or displaced_onnx:
                superseded = list(existing)
            seen_di = {di for _v, di in superseded}
            for ver, di in installed.get("onnxruntime", []):
                if di not in seen_di:
                    superseded.append((ver, di))
                    seen_di.add(di)
            for ver, di, _meta in displaced_onnx:
                if di not in seen_di:
                    superseded.append((ver, di))
                    seen_di.add(di)
        if existing and not superseded:
            continue
        # RECORD describes the wheel, not the archive. A bundle's copy of
        # setuptools lists `_distutils_hack/` and `distutils-precedence.pth`
        # while carrying neither, so trusting RECORD alone would clear ground
        # that nothing is going to cover. Keep only what is really staged.
        raw_files = (
            _onnx_owned_files(staging_sp, dist_info)
            if name in ("onnxruntime", "onnxruntime-gpu")
            else distribution_files(staging_sp, dist_info)
        )
        files = [
            rel
            for rel in raw_files
            if os.path.exists(os.path.join(staging_sp, rel))
        ]
        replaces = {rel.split("/")[0] for rel in files}
        if name == "onnxruntime-gpu" and os.path.isdir(os.path.join(staging_sp, "onnxruntime")):
            replaces.update(("onnxruntime", "onnxruntime.libs"))
        plan.append(
            {
                "name": name,
                "version": version,
                "dist_info": dist_info,
                "files": files,
                "replaces": replaces,
                "superseded": superseded,
            }
        )
    return plan


def _supersede_distributions_impl(
    sp_dir: str,
    plan: list,
    quarantine_dir: str,
    log_replacements: bool = True,
) -> int:
    removed = 0
    displaced_by_di = {}
    if sp_dir:
        for ver, di, meta in _displaced_onnx_dist_infos.pop(os.path.abspath(sp_dir), []):
            displaced_by_di[di] = (ver, meta)
    superseded_dist_infos = {info for item in plan for _v, info in item["superseded"]}
    for di, (_ver, meta) in displaced_by_di.items():
        if di in superseded_dist_infos and meta:
            for rel, content in meta.items():
                target = os.path.join(sp_dir, rel)
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with open(target, "wb") as f:
                    f.write(content)
    placed_dist_infos = {item["dist_info"] for item in plan if item.get("dist_info")}
    shared = paths_claimed_by_others(sp_dir, superseded_dist_infos | placed_dist_infos)
    for item in plan:
        for version, dist_info in item["superseded"]:
            dist_name, sep, _ = dist_info[: -len(DIST_INFO_SUFFIX)].rpartition("-")
            quarantine_name = (
                canonical_dist_name(dist_name) if (sep and dist_name) else item["name"]
            )
            destination = os.path.join(quarantine_dir, quarantine_name, version)
            if (
                dist_info in displaced_by_di
                and displaced_by_di[dist_info][1] is None
                and not os.path.exists(os.path.join(sp_dir, dist_info))
            ):
                removed += 1
                continue
            # Only clear ground the incoming copy is going to cover. A bundle
            # archive is not always a complete wheel: upscale-enhance carries
            # setuptools 74.1.3 as `setuptools/` and its dist-info, without the
            # `_distutils_hack/` and `distutils-precedence.pth` that the version
            # it replaces owns. Removing everything the old RECORD listed took
            # the distutils shim with it and basicsr, realesrgan and gfpgan all
            # stopped importing, because nothing was going to write those files
            # back. Anything the incoming copy does not carry stays put.
            replaces = item["replaces"] | {dist_info}
            owned_files = (
                _onnx_owned_files(sp_dir, dist_info)
                if quarantine_name in ("onnxruntime", "onnxruntime-gpu")
                else distribution_files(sp_dir, dist_info)
            )
            for rel in owned_files:
                if rel in shared or rel.split("/")[0] not in replaces:
                    continue
                if _relocate(sp_dir, destination, rel):
                    _discard_stale_bytecode(sp_dir, rel)
                    _prune_empty_parents(sp_dir, rel)
            # RECORD does not always list every file pip wrote into the metadata
            # directory (INSTALLER and REQUESTED are frequently absent), so sweep
            # whatever is left before dropping the directory itself.
            leftover = os.path.join(sp_dir, dist_info)
            if os.path.isdir(leftover):
                for root, _dirs, files in os.walk(leftover):
                    for name in files:
                        rel = os.path.relpath(os.path.join(root, name), sp_dir)
                        _relocate(sp_dir, destination, rel)
                shutil.rmtree(leftover, ignore_errors=True)
            removed += 1
            if log_replacements:
                sys.stderr.write(
                    f"[install] replacing {quarantine_name} {version} with {item['version']}: "
                    f"removed the superseded version so only one stays in the venv\n"
                )
    if removed and log_replacements:
        sys.stderr.flush()
    return removed


def supersede_distributions(sp_dir: str, plan: list, quarantine_dir: str) -> int:
    """Uninstall every superseded version, holding its files for a rollback.

    Files move to `quarantine_dir/<name>/<version>/` rather than being deleted
    outright, so a failed verification can put the venv back exactly as it was
    instead of leaving it half-way between two bundles.
    """
    return _supersede_distributions_impl(
        sp_dir, plan, quarantine_dir, log_replacements=True
    )


# -- Metadata that matches the files on disk (#4740) --
#
# build-bundle.sh used to diff site-packages by top-level name, so when a build
# upgraded a package the base venv already had (filelock, certifi, Pillow...),
# the new `<name>-<version>.dist-info` counted as new while the package
# directory did not. Published bundles therefore carry metadata whose files
# they do not ship. Placing that metadata relabels the venv: the supersede pass
# removes the base version's dist-info and keeps its files, so `pip list` and
# importlib.metadata report a version that is not what imports. These helpers
# keep every published bundle safe to overlay without a rebuild.


def base_package_names(manifest: dict) -> set:
    """Canonical names of the manifest's `basePackages`, extras and pins stripped."""
    names = set()
    for spec in manifest.get("basePackages", []) or []:
        m = re.match(r"\s*([A-Za-z0-9][A-Za-z0-9._-]*)", spec)
        if m:
            names.add(canonical_dist_name(m.group(1)))
    return names


def _record_entries(sp_dir: str, dist_info: str) -> list:
    """(path, hash) rows of a RECORD, with the same path filtering as distribution_files."""
    record = os.path.join(sp_dir, dist_info, "RECORD")
    if not os.path.exists(record):
        return []
    rows = []
    with open(record, newline="", errors="replace") as f:
        for row in csv.reader(f):
            if not row:
                continue
            rel = row[0].strip().replace("\\", "/")
            if not rel or rel.startswith("/") or ".." in rel.split("/"):
                continue
            rows.append((rel, row[1].strip() if len(row) > 1 else ""))
    return rows


def _payload_entries(sp_dir: str, dist_info: str) -> list:
    """RECORD rows for the files a distribution installs outside its own metadata.

    Bytecode is left out: archives and venvs regenerate or drop `.pyc` files
    freely, so their presence says nothing about which version is installed.
    """
    prefix = dist_info + "/"
    return [
        (rel, digest)
        for rel, digest in _record_entries(sp_dir, dist_info)
        if not rel.startswith(prefix)
        and not rel.endswith(".pyc")
        and "/__pycache__/" not in f"/{rel}"
    ]


def drop_base_distributions(staging_sp: str, base_names: set) -> list:
    """Remove every staged copy of a base package, metadata and files alike.

    The image's base venv pins these (numpy, Pillow, OpenCV, huggingface-hub),
    and build-bundle.sh re-pins them before diffing, so a bundle has no business
    placing them. The published inpaint-hq archive does anyway: it carries
    `pillow-12.3.0.dist-info` without `PIL/`, which turned a Pillow 13 venv into
    one that reports 12.3.0.
    """
    staged = list_distributions(staging_sp)
    targets = sorted(
        dist_info
        for name, copies in staged.items()
        if name in base_names
        for _version, dist_info in copies
    )
    if not targets:
        return []
    shared = paths_claimed_by_others(staging_sp, set(targets))
    for dist_info in targets:
        for rel in distribution_files(staging_sp, dist_info):
            if rel in shared or rel.startswith(dist_info + "/"):
                continue
            path = os.path.join(staging_sp, rel)
            if os.path.isfile(path) or os.path.islink(path):
                os.unlink(path)
                _discard_stale_bytecode(staging_sp, rel)
                _prune_empty_parents(staging_sp, rel)
        shutil.rmtree(os.path.join(staging_sp, dist_info), ignore_errors=True)
    sys.stderr.write(
        "[install] kept the base venv's copy of base packages; dropped this bundle's "
        f"{', '.join(targets)}\n"
    )
    sys.stderr.flush()
    return targets


def drop_orphan_dist_infos(staging_sp: str) -> list:
    """Remove staged metadata that arrives without any of the files it describes.

    Placing it would only relabel whatever copy of the package the venv already
    has. The venv keeps its own, truthful, metadata instead. A distribution
    that ships some of its files is left alone: the supersede pass already
    keeps the old version's files for whatever the new copy does not cover.
    """
    if not os.path.isdir(staging_sp):
        return []
    dropped = []
    for entry in sorted(os.listdir(staging_sp)):
        if not entry.endswith(DIST_INFO_SUFFIX):
            continue
        payload = _payload_entries(staging_sp, entry)
        if not payload:
            continue
        if any(os.path.lexists(os.path.join(staging_sp, rel)) for rel, _ in payload):
            continue
        shutil.rmtree(os.path.join(staging_sp, entry), ignore_errors=True)
        dropped.append(entry)
    if dropped:
        sys.stderr.write(
            "[install] dropped metadata this bundle ships without its package files, so "
            f"the venv keeps reporting the versions it really has: {', '.join(dropped)}\n"
        )
        sys.stderr.flush()
    return dropped


def _record_hash_matches(path: str, digest: str):
    """True/False when RECORD carries a sha256 for the file, None when it does not."""
    algo, sep, expected = digest.partition("=")
    if not sep or algo != "sha256":
        return None
    if not os.path.isfile(path):
        return False
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    actual = base64.urlsafe_b64encode(h.digest()).rstrip(b"=").decode("ascii")
    return actual == expected


def files_match_record(record_sp: str, dist_info: str, files_sp: str) -> bool:
    """Whether every hashed payload file of `dist_info` (read from `record_sp`)
    is present in `files_sp` with exactly the recorded bytes."""
    checked = 0
    for rel, digest in _payload_entries(record_sp, dist_info):
        result = _record_hash_matches(os.path.join(files_sp, rel), digest)
        if result is None:
            continue
        if not result:
            return False
        checked += 1
    return checked > 0


def repair_metadata_from_base(sp_dir: str, base_sp: str) -> list:
    """Put back the base venv's metadata where an earlier install relabelled it.

    Venvs that already took one of the affected bundles hold, say,
    `pillow-12.3.0.dist-info` beside Pillow 13's files, with the 13.0.0
    metadata gone. When the files on disk are byte for byte the base venv's
    copy, the base venv's dist-info is the truth: it replaces the relabelled
    one. Duplicate metadata for one package is resolved the same way, keeping
    the copy whose RECORD the files match. Anything that cannot be proven from
    the RECORD hashes is left as it is.

    It only rewrites metadata, and runs once an install is recorded, so it
    never has to be rolled back. The base copy goes in under a temporary name
    and is renamed into place before the relabelled copy is removed, so an
    interruption leaves a duplicate the next install resolves, never a package
    without metadata.
    """
    if not base_sp or not os.path.isdir(base_sp) or not os.path.isdir(sp_dir):
        return []
    if os.path.abspath(base_sp) == os.path.abspath(sp_dir):
        return []
    base = list_distributions(base_sp)
    repaired = []
    for name, copies in sorted(list_distributions(sp_dir).items()):
        base_copies = base.get(name, [])
        if len(base_copies) != 1:
            continue
        base_version, base_dist_info = base_copies[0]
        if len(copies) == 1 and copies[0][0] == base_version:
            continue
        truthful = [di for _v, di in copies if files_match_record(sp_dir, di, sp_dir)]
        if len(truthful) == len(copies) == 1:
            continue
        if truthful:
            if len(truthful) > 1:
                continue
            keep = truthful[0]
            for _v, di in copies:
                if di != keep:
                    shutil.rmtree(os.path.join(sp_dir, di), ignore_errors=True)
                    repaired.append(di)
            continue
        if not files_match_record(base_sp, base_dist_info, sp_dir):
            continue
        target = os.path.join(sp_dir, base_dist_info)
        if not os.path.exists(target):
            incoming = os.path.join(sp_dir, f".{base_dist_info}.repair")
            shutil.rmtree(incoming, ignore_errors=True)
            shutil.copytree(os.path.join(base_sp, base_dist_info), incoming)
            os.replace(incoming, target)
        for _v, di in copies:
            if di != base_dist_info:
                shutil.rmtree(os.path.join(sp_dir, di), ignore_errors=True)
                repaired.append(di)
    if repaired:
        sys.stderr.write(
            "[install] removed metadata that did not match the installed files: "
            f"{', '.join(repaired)}\n"
        )
        sys.stderr.flush()
    return repaired


def base_site_packages_for(site_packages_dir: str, venv_path: str, base_venv: str) -> str:
    """The base venv's site-packages at the same relative spot as the live venv's."""
    if not site_packages_dir or not venv_path or not base_venv:
        return ""
    # realpath: the site-packages probe resolves symlinks (/var -> /private/var
    # on macOS) while PYTHON_VENV_PATH may not.
    rel = os.path.relpath(os.path.realpath(site_packages_dir), os.path.realpath(venv_path))
    if rel.startswith(".."):
        return ""
    candidate = os.path.join(base_venv, rel)
    return candidate if os.path.isdir(candidate) else ""


def plan_bundle_merge(
    staging_sp: str,
    site_packages_dir: str,
    quarantine_dir: str,
    base_names=frozenset(),
) -> list:
    """Every fix-up that runs before a bundle's site-packages are moved in.

    Returns the reconciliation plan. The caller then runs
    supersede_distributions and move_tree, so a failure part way still has the
    plan to roll back with. docker/verify-bundle-compatibility.sh layers
    bundles through this same function, so the compatibility check sees the
    venv a real install produces.
    """
    # Staging-only drops come first, so the ONNX Runtime pass never quarantines
    # the venv's build in favour of staged metadata that is about to vanish.
    drop_base_distributions(staging_sp, set(base_names))
    drop_orphan_dist_infos(staging_sp)
    # Flavor next: `onnxruntime` and `onnxruntime-gpu` are two different
    # distributions writing the same package directory, so which one wins
    # is not a version question and the general pass below cannot decide
    # it. Running it before that pass also means that when the CPU build is
    # dropped from staging, the general pass never sees it and so never
    # uninstalls the GPU build the venv is keeping (#490).
    reconcile_onnxruntime(staging_sp, site_packages_dir, quarantine_dir)
    reconcile_opencv(staging_sp, site_packages_dir)
    return plan_reconciliation(staging_sp, site_packages_dir)


def audit_distribution_metadata(sp_dir: str) -> dict:
    """Find metadata a venv should never hold.

    `duplicates`: packages with more than one dist-info. `orphans`: dist-info
    whose RECORD lists files and none of them is on disk. `mismatched`:
    dist-info where most of the present, sha256-hashed files differ from its
    RECORD, which is what a relabelled package looks like. A few differing
    files are normal (build-bundle.sh patches sources, and packages such as
    OpenCV share files across project names), so this takes a majority.
    """
    duplicates = {
        name: sorted(di for _v, di in copies)
        for name, copies in list_distributions(sp_dir).items()
        if len(copies) > 1
    }
    orphans = []
    mismatched = []
    for entry in sorted(os.listdir(sp_dir)) if os.path.isdir(sp_dir) else []:
        if not entry.endswith(DIST_INFO_SUFFIX):
            continue
        payload = _payload_entries(sp_dir, entry)
        if not payload:
            continue
        present = [(rel, d) for rel, d in payload if os.path.lexists(os.path.join(sp_dir, rel))]
        if not present:
            orphans.append(entry)
            continue
        results = [
            r
            for r in (_record_hash_matches(os.path.join(sp_dir, rel), d) for rel, d in present)
            if r is not None
        ]
        if results and sum(results) * 2 < len(results):
            mismatched.append(entry)
    return {"duplicates": duplicates, "orphans": orphans, "mismatched": mismatched}


REMEDIATION_BACKUP_DIRNAME = ".remediation"


def _is_remediation_entry(kind: str, name: str) -> bool:
    if kind == "onnxruntime":
        return (
            name in ("onnxruntime", "onnxruntime.libs", "onnxruntime_gpu.libs")
            or (
                name.startswith(("onnxruntime-", "onnxruntime_gpu-"))
                and name.endswith(DIST_INFO_SUFFIX)
            )
        )
    if kind == "opencv":
        return (
            name == "cv2"
            or name in (
                "opencv_python.libs",
                "opencv_python_headless.libs",
                "opencv_contrib_python.libs",
                "opencv_contrib_python_headless.libs",
            )
            or (
                name.startswith(
                    (
                        "opencv_python-",
                        "opencv_python_headless-",
                        "opencv_contrib_python-",
                        "opencv_contrib_python_headless-",
                    )
                )
                and name.endswith(DIST_INFO_SUFFIX)
            )
        )
    return False


def _remediation_top_entries(sp_dir: str, kind: str) -> set:
    if not sp_dir or not os.path.isdir(sp_dir):
        return set()
    names = os.listdir(sp_dir)
    matched = {n for n in names if _is_remediation_entry(kind, n)}
    dist_infos = {n for n in matched if n.endswith(DIST_INFO_SUFFIX)}
    if dist_infos:
        other_claimed = {
            rel.split("/")[0]
            for rel in paths_claimed_by_others(sp_dir, dist_infos)
            if rel
        }
        for d in dist_infos:
            for rel in distribution_files(sp_dir, d):
                top = rel.split("/")[0]
                if (
                    top
                    and top not in other_claimed
                    and os.path.exists(os.path.join(sp_dir, top))
                ):
                    matched.add(top)
    return matched


def snapshot_remediation_state(sp_dir: str, quarantine_dir: str, kind: str) -> None:
    """Save the pre-remediation state of kind's packages in sp_dir under
    quarantine_dir/.remediation/<kind>/ so a failed fallback or a later
    failed verification can undo pip's writes and .dist-info deletions."""
    if not sp_dir or not os.path.isdir(sp_dir) or not quarantine_dir:
        return
    slot_dir = os.path.join(quarantine_dir, REMEDIATION_BACKUP_DIRNAME, kind)
    if os.path.exists(slot_dir):
        return
    entries_dir = os.path.join(slot_dir, "entries")
    os.makedirs(entries_dir, exist_ok=True)
    before_names = sorted(os.listdir(sp_dir))
    with open(os.path.join(slot_dir, "before.json"), "w") as f:
        json.dump(before_names, f)
    for name in sorted(_remediation_top_entries(sp_dir, kind)):
        src = os.path.join(sp_dir, name)
        dst = os.path.join(entries_dir, name)
        if os.path.isdir(src) and not os.path.islink(src):
            shutil.copytree(src, dst, symlinks=True)
        else:
            shutil.copy2(src, dst, follow_symlinks=False)


def restore_remediation_state(
    sp_dir: str,
    quarantine_dir: str,
    kind: str = "",
    remove_backup: bool = True,
) -> None:
    """Restore pre-remediation snapshots saved by snapshot_remediation_state."""
    if not sp_dir or not os.path.isdir(sp_dir) or not quarantine_dir:
        return
    rem_root = os.path.join(quarantine_dir, REMEDIATION_BACKUP_DIRNAME)
    if not os.path.isdir(rem_root):
        return
    if kind:
        kinds = [kind]
    else:
        existing = os.listdir(rem_root)
        # Restore in reverse remediation order (opencv ran after onnxruntime).
        preferred = ["opencv", "onnxruntime"]
        kinds = [k for k in preferred if k in existing] + sorted(
            k for k in existing if k not in preferred
        )
    for k in kinds:
        slot_dir = os.path.join(rem_root, k)
        if not os.path.isdir(slot_dir):
            continue
        before_path = os.path.join(slot_dir, "before.json")
        before_set = None
        if os.path.exists(before_path):
            try:
                with open(before_path, "r") as f:
                    before_set = set(json.load(f))
            except (OSError, ValueError):
                before_set = None
        to_remove = set(_remediation_top_entries(sp_dir, k))
        if before_set is not None:
            for current_name in os.listdir(sp_dir):
                if current_name not in before_set:
                    to_remove.add(current_name)
        entries_dir = os.path.join(slot_dir, "entries")
        if os.path.isdir(entries_dir):
            to_remove.update(os.listdir(entries_dir))
        for name in sorted(to_remove):
            target = os.path.join(sp_dir, name)
            if os.path.isdir(target) and not os.path.islink(target):
                shutil.rmtree(target)
            elif os.path.exists(target) or os.path.islink(target):
                os.unlink(target)
        if os.path.isdir(entries_dir):
            for name in sorted(os.listdir(entries_dir)):
                src = os.path.join(entries_dir, name)
                dst = os.path.join(sp_dir, name)
                if remove_backup:
                    try:
                        os.replace(src, dst)
                    except OSError as e:
                        if getattr(e, "errno", None) != errno.EXDEV:
                            raise
                        shutil.move(src, dst)
                else:
                    if os.path.isdir(src) and not os.path.islink(src):
                        shutil.copytree(src, dst, symlinks=True)
                    else:
                        shutil.copy2(src, dst, follow_symlinks=False)
        if remove_backup:
            shutil.rmtree(slot_dir, ignore_errors=True)
    if remove_backup and not kind:
        shutil.rmtree(rem_root, ignore_errors=True)


def _format_proc_failure(proc, tool_name: str = "pip") -> str:
    output = (getattr(proc, "stderr", None) or "").strip() or (
        getattr(proc, "stdout", None) or ""
    ).strip()
    if output:
        return "\n".join(output.splitlines()[-6:])
    return f"{tool_name} exited with status {proc.returncode}"


def restore_superseded(sp_dir: str, quarantine_dir: str) -> None:
    """Put every quarantined version back where it came from."""
    if sp_dir:
        _displaced_onnx_dist_infos.pop(os.path.abspath(sp_dir), None)
    if not os.path.isdir(quarantine_dir):
        return
    for name in sorted(os.listdir(quarantine_dir)):
        if name == REMEDIATION_BACKUP_DIRNAME:
            continue
        holder = os.path.join(quarantine_dir, name)
        if not os.path.isdir(holder):
            continue
        for version in sorted(os.listdir(holder)):
            version_root = os.path.join(holder, version)
            if not os.path.isdir(version_root):
                continue
            for root, _dirs, files in os.walk(version_root):
                for entry in files:
                    rel = os.path.relpath(os.path.join(root, entry), version_root)
                    _relocate(version_root, sp_dir, rel)
    shutil.rmtree(quarantine_dir, ignore_errors=True)


def discard_placed_distributions(sp_dir: str, plan: list) -> None:
    """Remove the files this bundle placed, for the distributions it changed.

    Only distributions the plan actually touched are removed. One already
    present at the staged version never entered the plan, so a rollback cannot
    delete a version that was there before this install and is still correct.
    """
    placed_dist_infos = {item["dist_info"] for item in plan if item.get("dist_info")}
    shared = paths_claimed_by_others(sp_dir, placed_dist_infos)
    for item in plan:
        for rel in item["files"]:
            if rel in shared:
                continue
            target = os.path.join(sp_dir, rel)
            if os.path.isdir(target) and not os.path.islink(target):
                shutil.rmtree(target)
            elif os.path.exists(target) or os.path.islink(target):
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(target)
            _discard_stale_bytecode(sp_dir, rel)
            _prune_empty_parents(sp_dir, rel)
        dist_info = item.get("dist_info") or ""
        if dist_info:
            leftover = os.path.join(sp_dir, dist_info)
            if os.path.isdir(leftover):
                shutil.rmtree(leftover)


def rollback_reconciliation(sp_dir: str, plan: list, quarantine_dir: str) -> None:
    """Undo a merge: drop what this bundle placed, restore what it displaced."""
    restore_remediation_state(sp_dir, quarantine_dir)
    discard_placed_distributions(sp_dir, plan)
    restore_superseded(sp_dir, quarantine_dir)


def mark_venv_writing(marker_path: str, bundle_id: str) -> None:
    """Breadcrumb a destructive write to the shared venv.

    If the process dies while the marker exists, the next boot repairs it: the
    official image reseeds the venv from its baked base, and a native install
    has no base to reseed from, so it drops the interrupted bundle from the
    install ledger instead. That is the blunt fallback for a tear this
    installer could not undo itself.
    """
    with open(marker_path, "w") as f:
        json.dump({"bundleId": bundle_id, "startedAt": datetime.now(timezone.utc).isoformat()}, f)


def clear_venv_writing(marker_path: str) -> None:
    if os.path.exists(marker_path):
        os.unlink(marker_path)


def abandon_merge(sp_dir, plan, quarantine_dir, marker_path, bundle_id) -> None:
    """Put the venv back the way it was before this bundle was merged.

    A refused install must leave nothing behind: without this, a bundle that
    fails verification would keep the versions it displaced from the bundles
    that were already working, so one bad install would break tools that used
    to run. Runs under the crash breadcrumb, and deliberately leaves the
    breadcrumb in place if the rollback itself fails, so the next boot can
    repair what this installer could not: a reseed on the official image, or
    dropping the interrupted bundle on a native install.
    """
    if not sp_dir or (not plan and not (quarantine_dir and os.path.isdir(quarantine_dir))):
        return
    if marker_path:
        with contextlib.suppress(OSError):
            mark_venv_writing(marker_path, bundle_id)
    try:
        rollback_reconciliation(sp_dir, plan, quarantine_dir)
        if marker_path:
            clear_venv_writing(marker_path)
        sys.stderr.write("[install] rolled the venv back to its state before this bundle\n")
    except OSError as e:
        sys.stderr.write(
            f"[install] could not roll the venv back ({e}); the AI environment may need "
            f"repairing on next restart\n"
        )
    sys.stderr.flush()


# -- Fixups (NCCL wheel) --

def _wheel_dist_identity(wheel_path: str) -> tuple:
    """Return (canonical_name, version) for a .whl file."""
    filename = os.path.basename(wheel_path)
    stem = filename[: -len(".whl")] if filename.endswith(".whl") else filename
    parts = stem.split("-")
    fallback_name = canonical_dist_name(parts[0]) if parts and parts[0] else ""
    fallback_version = parts[1] if len(parts) > 1 else ""
    try:
        if zipfile.is_zipfile(wheel_path):
            with zipfile.ZipFile(wheel_path, "r") as zf:
                for member in zf.namelist():
                    top = member.split("/", 1)[0]
                    if top.endswith(DIST_INFO_SUFFIX):
                        name, sep, version = top[: -len(DIST_INFO_SUFFIX)].rpartition("-")
                        if sep and name:
                            return (canonical_dist_name(name), version)
    except (OSError, zipfile.BadZipFile):
        pass
    return (fallback_name, fallback_version)


def _wheel_member_files(wheel_path: str) -> list:
    """Return safe relative file paths inside a .whl zip archive."""
    members = []
    try:
        if zipfile.is_zipfile(wheel_path):
            with zipfile.ZipFile(wheel_path, "r") as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    rel = info.filename.strip().replace("\\", "/")
                    if not rel or rel.startswith("/") or ".." in rel.split("/"):
                        continue
                    members.append(rel)
    except (OSError, zipfile.BadZipFile):
        pass
    return members


def _collect_installed_dist_files(sp_dir: str, dist_info: str) -> list:
    """Return relative file paths owned by dist_info in sp_dir, including any
    unrecorded metadata files (such as INSTALLER or REQUESTED) inside dist_info."""
    files = [
        rel
        for rel in distribution_files(sp_dir, dist_info)
        if os.path.exists(os.path.join(sp_dir, rel)) or os.path.islink(os.path.join(sp_dir, rel))
    ]
    seen = set(files)
    dist_info_root = os.path.join(sp_dir, dist_info)
    if os.path.isdir(dist_info_root):
        for root, _dirs, entries in os.walk(dist_info_root):
            for entry in sorted(entries):
                rel = os.path.relpath(os.path.join(root, entry), sp_dir).replace("\\", "/")
                if rel not in seen:
                    seen.add(rel)
                    files.append(rel)
    return files


def apply_fixups(
    staging_dir: str,
    venv_path: str,
    site_packages_dir: str = "",
    reconciliation_plan=None,
    quarantine_dir: str = "",
    venv_writing_marker: str = "",
    bundle_id: str = "",
) -> str:
    """Install any wheels from fixups/ directory (local only, no network)."""
    fixups_dir = os.path.join(staging_dir, "fixups")
    if not os.path.isdir(fixups_dir):
        return site_packages_dir
    plan = reconciliation_plan if reconciliation_plan is not None else []
    if not quarantine_dir and venv_path:
        quarantine_dir = os.path.join(venv_path, ".superseded")
    baseline_dist_infos = None
    baseline_top_entries = None
    recorded_fixup_dist_infos = set()
    superseded_by_name = {}
    pre_absent_wheel_files = {}
    sync_failed = [False]

    def _sync_fixup_plan() -> None:
        if (
            not site_packages_dir
            or not os.path.isdir(site_packages_dir)
            or baseline_dist_infos is None
        ):
            return
        try:
            current_dists = list_distributions(site_packages_dir)
        except OSError as e:
            sync_failed[0] = True
            sys.stderr.write(
                f"[install] could not inspect site-packages after fixup ({e}); "
                f"the AI environment may need repairing on next restart\n"
            )
            sys.stderr.flush()
            return
        plan_by_name = {item["name"]: item for item in plan}
        for name in sorted(current_dists):
            for version, dist_info in sorted(current_dists[name]):
                if dist_info in baseline_dist_infos or dist_info in recorded_fixup_dist_infos:
                    continue
                files = _collect_installed_dist_files(site_packages_dir, dist_info)
                replaces = {rel.split("/")[0] for rel in files} | {dist_info}
                recorded_fixup_dist_infos.add(dist_info)
                if name in plan_by_name:
                    existing_item = plan_by_name[name]
                    old_dist_info = existing_item.get("dist_info") or ""
                    if old_dist_info and old_dist_info != dist_info:
                        old_di_path = os.path.join(site_packages_dir, old_dist_info)
                        if os.path.isdir(old_di_path):
                            shutil.rmtree(old_di_path)
                    merged_files = list(
                        dict.fromkeys(
                            [
                                rel
                                for rel in existing_item["files"]
                                if os.path.exists(os.path.join(site_packages_dir, rel))
                                or os.path.islink(os.path.join(site_packages_dir, rel))
                            ]
                            + files
                        )
                    )
                    existing_item["version"] = version
                    existing_item["dist_info"] = dist_info
                    existing_item["files"] = merged_files
                    existing_item["replaces"] = set(existing_item.get("replaces", set())) | replaces
                else:
                    item = {
                        "name": name,
                        "version": version,
                        "dist_info": dist_info,
                        "files": files,
                        "replaces": replaces,
                        "superseded": superseded_by_name.pop(name, []),
                    }
                    plan.append(item)
                    plan_by_name[name] = item
        for canon_name, candidate_rels in sorted(pre_absent_wheel_files.items()):
            existing_rels = [
                rel
                for rel in candidate_rels
                if os.path.exists(os.path.join(site_packages_dir, rel))
                or os.path.islink(os.path.join(site_packages_dir, rel))
            ]
            if not existing_rels:
                continue
            if canon_name in plan_by_name:
                existing_item = plan_by_name[canon_name]
                existing_item["files"] = list(
                    dict.fromkeys(existing_item["files"] + existing_rels)
                )
                existing_item["replaces"] = set(existing_item.get("replaces", set())) | {
                    rel.split("/")[0] for rel in existing_rels if rel
                }
            else:
                item = {
                    "name": canon_name,
                    "version": "",
                    "dist_info": "",
                    "files": existing_rels,
                    "replaces": {rel.split("/")[0] for rel in existing_rels if rel},
                    "superseded": superseded_by_name.pop(canon_name, []),
                }
                plan.append(item)
                plan_by_name[canon_name] = item
        if baseline_top_entries is not None:
            try:
                current_top = set(os.listdir(site_packages_dir)) - baseline_top_entries
            except OSError as e:
                sync_failed[0] = True
                sys.stderr.write(
                    f"[install] could not inspect site-packages after fixup ({e}); "
                    f"the AI environment may need repairing on next restart\n"
                )
                sys.stderr.flush()
                return
            covered_top = {
                rel.split("/")[0] for item in plan for rel in item["files"] if rel
            } | {item["dist_info"] for item in plan if item.get("dist_info")}
            for top in sorted(current_top - covered_top):
                plan.append(
                    {
                        "name": f"__fixup_unrecorded_{top}",
                        "version": "",
                        "dist_info": top if top.endswith(DIST_INFO_SUFFIX) else "",
                        "files": [top],
                        "replaces": {top},
                        "superseded": [],
                    }
                )

    def _abort(message: str) -> None:
        _sync_fixup_plan()
        shutil.rmtree(staging_dir, ignore_errors=True)
        had_rollback_work = bool(
            site_packages_dir
            and (plan or (quarantine_dir and os.path.isdir(quarantine_dir)))
        )
        abandon_merge(
            site_packages_dir, plan, quarantine_dir,
            venv_writing_marker, bundle_id,
        )
        if sync_failed[0] and venv_writing_marker:
            with contextlib.suppress(OSError):
                mark_venv_writing(venv_writing_marker, bundle_id)
        elif venv_writing_marker and not had_rollback_work:
            with contextlib.suppress(OSError):
                clear_venv_writing(venv_writing_marker)
        fail(message)

    try:
        wheels = sorted(
            f for f in os.listdir(fixups_dir)
            if f.endswith(".whl") and not f.startswith(".")
        )
    except OSError as e:
        _abort(f"Failed to read bundle fixups directory: {e}")
        return site_packages_dir
    if not wheels:
        return site_packages_dir
    python_path = os.path.join(venv_path, "bin", "python3")
    if not os.path.exists(python_path):
        _abort(
            f"Failed to install bundle fixups: the AI environment's Python interpreter "
            f"at {python_path} does not exist. Recreate the AI environment and retry."
        )
        return site_packages_dir
    if not site_packages_dir:
        if get_site_packages_dir is _default_get_site_packages_dir:
            site_packages_dir, sp_err = _probe_site_packages_dir(venv_path)
        else:
            site_packages_dir = get_site_packages_dir(venv_path)
            sp_err = ""
        if not site_packages_dir:
            _abort(
                sp_err
                or f"The AI environment at {venv_path} has no usable site-packages directory. "
                f"Recreate the AI environment and retry."
            )
            return ""
    if venv_writing_marker:
        try:
            mark_venv_writing(venv_writing_marker, bundle_id)
        except OSError as e:
            _abort(f"Failed to record venv write marker before installing fixups: {e}")
            return site_packages_dir
    if site_packages_dir and os.path.isdir(site_packages_dir):
        try:
            if not plan and quarantine_dir:
                shutil.rmtree(quarantine_dir, ignore_errors=True)
            pre_fixup_dists = list_distributions(site_packages_dir)
            plan_by_name = {item["name"]: item for item in plan}
            wheel_versions_by_name = {}
            wheel_members_by_name = {}
            for wheel in wheels:
                wheel_path = os.path.join(fixups_dir, wheel)
                canon_name, wheel_version = _wheel_dist_identity(wheel_path)
                if canon_name:
                    wheel_versions_by_name.setdefault(canon_name, []).append(wheel_version)
                    for rel in _wheel_member_files(wheel_path):
                        wheel_members_by_name.setdefault(canon_name, []).append(rel)
            quarantine_plan = []
            for canon_name, versions in sorted(wheel_versions_by_name.items()):
                if canon_name in plan_by_name:
                    existing_item = plan_by_name[canon_name]
                    prior_superseded = existing_item.get("superseded") or []
                    if prior_superseded and quarantine_dir:
                        quarantine_plan.append(
                            {
                                "name": canon_name,
                                "version": existing_item.get("version") or "",
                                "dist_info": existing_item.get("dist_info") or "",
                                "files": [],
                                "replaces": {
                                    rel.split("/")[0]
                                    for _v, d in prior_superseded
                                    for rel in distribution_files(site_packages_dir, d)
                                    if rel
                                },
                                "superseded": prior_superseded,
                            }
                        )
                    staged_di = existing_item.get("dist_info") or ""
                    if staged_di:
                        staged_di_path = os.path.join(site_packages_dir, staged_di)
                        if os.path.isdir(staged_di_path):
                            shutil.rmtree(staged_di_path)
                    continue
                non_empty_versions = {v for v in versions if v}
                existing = pre_fixup_dists.get(canon_name, [])
                superseded = [
                    copy
                    for copy in existing
                    if not non_empty_versions
                    or len(non_empty_versions) > 1
                    or copy[0] not in non_empty_versions
                ]
                if not superseded:
                    continue
                superseded_by_name[canon_name] = superseded
                target_version = versions[-1]
                if quarantine_dir:
                    quarantine_plan.append(
                        {
                            "name": canon_name,
                            "version": target_version,
                            "dist_info": f"{canon_name}-{target_version}{DIST_INFO_SUFFIX}",
                            "files": [],
                            "replaces": {
                                rel.split("/")[0]
                                for _v, d in superseded
                                for rel in distribution_files(site_packages_dir, d)
                                if rel
                            },
                            "superseded": superseded,
                        }
                    )
            if quarantine_plan and quarantine_dir:
                supersede_distributions(site_packages_dir, quarantine_plan, quarantine_dir)
            for canon_name, member_rels in wheel_members_by_name.items():
                pre_absent_wheel_files[canon_name] = [
                    rel
                    for rel in dict.fromkeys(member_rels)
                    if not os.path.exists(os.path.join(site_packages_dir, rel))
                    and not os.path.islink(os.path.join(site_packages_dir, rel))
                ]
            post_quarantine_dists = list_distributions(site_packages_dir)
            baseline_dist_infos = {
                dist_info
                for copies in post_quarantine_dists.values()
                for _ver, dist_info in copies
            }
            baseline_top_entries = set(os.listdir(site_packages_dir))
        except OSError as e:
            _abort(f"Failed to prepare bundle fixups: {e}")
            return site_packages_dir
    for wheel in wheels:
        pkg_name = wheel.split("-")[0]
        try:
            proc = subprocess.run(
                [python_path, "-m", "pip", "install", "--no-index",
                 f"--find-links={fixups_dir}", pkg_name],
                capture_output=True, text=True, errors="replace", timeout=60,
            )
        except subprocess.TimeoutExpired:
            _abort(
                f"Timed out while installing fixup wheel '{pkg_name}'. "
                f"Please retry the install."
            )
            return site_packages_dir
        except OSError as e:
            _abort(
                f"Failed to install fixup wheel '{pkg_name}': the AI environment's Python "
                f"interpreter at {python_path} could not be run ({e}). "
                f"Recreate the AI environment and retry."
            )
            return site_packages_dir
        if proc.returncode != 0:
            detail = (
                (proc.stderr or "").strip()
                or (proc.stdout or "").strip()
                or f"pip exited with status {proc.returncode}"
            )
            _abort(f"Failed to install fixup wheel '{pkg_name}': {detail}")
            return site_packages_dir
        _sync_fixup_plan()
        if sync_failed[0]:
            _abort("Failed to inspect site-packages after installing bundle fixups.")
            return site_packages_dir
    if venv_writing_marker:
        try:
            clear_venv_writing(venv_writing_marker)
        except OSError as e:
            _abort(f"Failed to clear venv write marker after installing fixups: {e}")
            return site_packages_dir
    return site_packages_dir


# -- installed.json management --

def read_installed(ai_dir: str) -> dict:
    """Read the current installed.json, returning empty structure if missing."""
    path = os.path.join(ai_dir, "installed.json")
    if not os.path.exists(path):
        return {"bundles": {}}
    try:
        with open(path, "r") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError, UnicodeDecodeError) as e:
        with contextlib.suppress(OSError):
            sys.stderr.write(f"[install] WARNING: Could not read installed.json ({e}); starting fresh and overwriting.\n")
            sys.stderr.flush()
        return {"bundles": {}}
    if not isinstance(data, dict) or not isinstance(data.get("bundles"), dict):
        with contextlib.suppress(OSError):
            sys.stderr.write("[install] WARNING: installed.json has invalid structure; starting fresh and overwriting.\n")
            sys.stderr.flush()
        return {"bundles": {}}
    return data


def write_installed_atomic(ai_dir: str, data: dict) -> None:
    """Write installed.json atomically (write .tmp then rename)."""
    path = os.path.join(ai_dir, "installed.json")
    tmp_path = path + ".tmp"
    try:
        with open(tmp_path, "w") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
        os.rename(tmp_path, path)
    except OSError:
        _unlink_quietly(tmp_path)
        raise


# -- Main --

def main() -> None:
    """Run the install with runtime-download restrictions lifted.

    In strict offline mode (SNAPOTTER_ALLOW_MODEL_DOWNLOAD=0) the sidecar
    runs with HF_HUB_OFFLINE/TRANSFORMERS_OFFLINE=1; a bundle install is an
    explicitly user-initiated download, so those flags are lifted here
    regardless. The previous values are restored in the finally block because
    this script can run in-process inside the long-lived dispatcher, where
    os.environ changes would otherwise leak into every later request.
    """
    saved = {key: os.environ.get(key) for key in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE")}
    os.environ["HF_HUB_OFFLINE"] = "0"
    os.environ["TRANSFORMERS_OFFLINE"] = "0"
    try:
        _install()
    except InstallCancelled:
        # A second cancel must not interrupt the cleanup; the server's SIGKILL
        # escalation still ends a cleanup that hangs.
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        if len(sys.argv) >= 4:
            remove_cancelled_install_files(
                os.path.dirname(sys.argv[3]),
                sys.argv[1],
                os.environ.get("SNAPOTTER_BUNDLE_LOCAL_PATH", ""),
            )
        fail(INSTALL_CANCELLED)
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def _install() -> None:
    if len(sys.argv) < 4:
        fail(
            f"Usage: {sys.argv[0]} <bundleId> <manifestPath> <modelsDir>\n"
            f"Got {len(sys.argv) - 1} argument(s)"
        )

    bundle_id = sys.argv[1]
    manifest_path = sys.argv[2]
    models_dir = sys.argv[3]
    ai_dir = os.path.dirname(models_dir)
    staging_base = os.path.join(ai_dir, "staging")
    venv_path = os.environ.get("PYTHON_VENV_PATH", os.path.join(ai_dir, "venv"))

    # -- Load manifest --
    emit_progress(0, "Reading manifest...")

    try:
        with open(manifest_path, "r") as f:
            manifest = json.load(f)
    except Exception as e:
        fail(f"Failed to read manifest: {e}")

    bundles = manifest.get("bundles", {})
    if bundle_id not in bundles:
        fail(f"Unknown bundle: {bundle_id}")

    bundle = bundles[bundle_id]
    archives = bundle.get("archives")
    if not archives:
        fail(f"Bundle '{bundle_id}' has no archives in manifest (v2 required)")

    # -- Detect architecture --
    arch = detect_arch()
    archive = archives.get(arch)
    if not archive:
        fail(f"No archive for architecture '{arch}' in bundle '{bundle_id}'")

    archive_file = archive["file"]
    expected_sha256 = archive["sha256"]
    compressed_size = archive.get("compressedSize", 0)
    extracted_size = archive.get("extractedSize", 0)

    # -- Check for local file override (testing / offline) --
    local_path = os.environ.get("SNAPOTTER_BUNDLE_LOCAL_PATH")

    if local_path:
        # Local mode: use the file directly, verify checksum
        emit_progress(5, "Using local bundle archive...")
        tar_path = local_path

        if not os.path.exists(tar_path):
            fail(f"Local bundle file not found: {tar_path}")

        # Verify checksum, with the same liveness frames and readable read
        # errors as the remote download path: the archive is just as large.
        emit_progress(10, "Verifying checksum...")
        try:
            actual_sha256 = file_sha256(
                tar_path,
                progress_cb=make_activity_reporter(10, "Verifying checksum..."),
            )
        except OSError as e:
            fail(
                f"Could not read the local bundle archive to verify it ({e}). "
                f"Check the storage behind SNAPOTTER_BUNDLE_LOCAL_PATH."
            )
        if actual_sha256 != expected_sha256:
            fail(
                f"SHA256 checksum mismatch for local file.\n"
                f"Expected: {expected_sha256}\n"
                f"Actual:   {actual_sha256}\n"
                f"This usually means the manifest and archive are out of sync."
            )
    else:
        # Remote mode: download from HuggingFace
        bundle_repo = manifest.get("bundleRepo", "SnapOtter/feature-bundles")

        # Disk space check (early sanity bail before a multi-GB download).
        # estimate_extracted covers the extractedSize:0 case so the budget can't
        # collapse to just the compressed size; the accurate guard is the
        # real-on-disk re-check just before the destructive venv write below.
        needed = needed_download_disk_bytes(
            ai_dir, bundle_id, arch, compressed_size, extracted_size
        )
        if needed > 0:
            detail = ""
            if compressed_size > 0 or extracted_size > 0:
                dl_gb = compressed_size / (1024 ** 3)
                ext_gb = estimate_extracted(compressed_size, extracted_size) / (1024 ** 3)
                detail = f"{dl_gb:.1f} GB download + {ext_gb:.1f} GB extracted during install"
            check_disk_space(ai_dir, needed, detail)

        # Download
        os.makedirs(staging_base, exist_ok=True)
        tar_path = os.path.join(staging_base, f"{bundle_id}-{arch}.tar.gz")

        emit_progress(2, f"Downloading {bundle.get('name', bundle_id)} bundle...")

        # Make sure the accelerated Xet client is importable in this venv, so a
        # drifted/upgraded venv doesn't silently fall back to slow urllib.
        ensure_hf_hub(venv_path)

        download_and_verify(
            bundle_repo, archive_file, tar_path, expected_sha256, compressed_size
        )

    # -- Extract to staging --
    staging_dir = os.path.join(ai_dir, f"staging-{bundle_id}")
    emit_progress(88, "Extracting packages and models...")

    try:
        if os.path.exists(staging_dir):
            shutil.rmtree(staging_dir)
        safe_extract(
            tar_path,
            staging_dir,
            progress_cb=make_activity_reporter(88, "Extracting packages and models..."),
        )
    except Exception as e:
        if os.path.exists(staging_dir):
            shutil.rmtree(staging_dir, ignore_errors=True)
        if isinstance(e, OSError) and getattr(e, "errno", None) == errno.ENOSPC:
            fail(
                "Ran out of disk space while extracting the bundle. "
                "Free up space and retry."
            )
        fail(f"Failed to extract archive: {e}")

    # Free the downloaded archive as soon as extraction finishes so it does not
    # sit on disk during the post-extract disk check and venv/models moves.
    if not local_path and os.path.exists(tar_path):
        _unlink_quietly(tar_path)

    # -- Read bundle.json from tar --
    bundle_json_path = os.path.join(staging_dir, "bundle.json")
    if not os.path.exists(bundle_json_path):
        shutil.rmtree(staging_dir, ignore_errors=True)
        fail("Archive is missing bundle.json")

    try:
        with open(bundle_json_path, "r") as f:
            bundle_meta = json.load(f)
    except Exception as e:
        shutil.rmtree(staging_dir, ignore_errors=True)
        fail(f"Invalid bundle.json: {e}")

    version = bundle_meta.get("version", manifest.get("imageVersion", "unknown"))
    model_ids = bundle_meta.get("models", [])

    # -- Disk re-check before the first destructive venv write --
    # The upfront check ran before the download and used an estimate; now the
    # payload is really on disk, so measure it and verify there's room to place
    # it before we start writing into the venv. Running here (after the
    # local/remote branches merge) also covers the offline-import path, which
    # skipped the upfront check entirely. Each budget is checked against the
    # filesystem the bytes actually land on: when the venv lives on a
    # different filesystem than staging, the site-packages payload is COPIED
    # onto the venv's disk, so that disk (not ai_dir's) must hold it. Models
    # stay under ai_dir either way, moving by rename.
    disk_floor = 1024 ** 3  # 1 GB for fixups / installed.json / slack
    staging_sp = os.path.join(staging_dir, "site-packages")
    if not same_filesystem(staging_dir, venv_path):
        sp_bytes = dir_size(staging_sp) if os.path.isdir(staging_sp) else 0
        check_disk_space(venv_path, sp_bytes + disk_floor)
    check_disk_space(ai_dir, disk_floor)

    # -- Move site-packages --
    # Everything from here on can write the venv: the site-packages merge,
    # fixups, fallback pip installs, rollback, and the smoke imports that load
    # what was just placed.
    if not acquire_venv_write_lock():
        shutil.rmtree(staging_dir, ignore_errors=True)
        fail(VENV_LOCK_REFUSED)
    emit_progress(92, "Installing packages...")
    has_staging_sp = os.path.isdir(staging_sp)
    smoke_imports = bundle.get("smokeImports") or []
    run_smoke = bool(smoke_imports) and os.environ.get("SNAPOTTER_SKIP_INSTALL_SMOKE") != "1"
    venv_python = os.path.join(venv_path, "bin", "python3")
    site_packages_dir = ""
    if has_staging_sp:
        if get_site_packages_dir is _default_get_site_packages_dir:
            site_packages_dir, sp_err = _probe_site_packages_dir(venv_path)
        else:
            site_packages_dir = get_site_packages_dir(venv_path)
            sp_err = ""
        if not site_packages_dir:
            shutil.rmtree(staging_dir, ignore_errors=True)
            fail(
                sp_err
                or f"The AI environment at {venv_path} has no usable site-packages directory. "
                f"Recreate the AI environment and retry."
            )
    if run_smoke and not os.path.exists(venv_python):
        shutil.rmtree(staging_dir, ignore_errors=True)
        fail(
            f"Installation verification failed: the AI environment's Python interpreter "
            f"at {venv_python} does not exist. Recreate the AI environment and retry."
        )
    venv_writing_marker = os.path.join(ai_dir, "venv.writing")
    # Superseded versions wait here until the install is verified. It sits inside
    # the venv so every move is a same-filesystem rename rather than a copy of
    # several GB, and outside site-packages so a quarantined dist-info cannot be
    # picked up by importlib.metadata while it waits.
    quarantine_dir = os.path.join(venv_path, ".superseded")
    reconciliation_plan = []

    try:
        if has_staging_sp:
            # Breadcrumb the destructive shared-venv write. If the process is
            # killed mid-move (OOM/SIGKILL/power loss), move_tree can leave the
            # venv torn, which breaks OTHER installed tools. The marker survives
            # the crash; on next boot recoverInterruptedInstalls sees it and
            # reseeds the venv back to a known-good base. We clear it the instant
            # the site-packages move completes, since the venv is consistent
            # again then (a later models-move failure can't tear the venv).
            mark_venv_writing(venv_writing_marker, bundle_id)
            shutil.rmtree(quarantine_dir, ignore_errors=True)
            reconciliation_plan = plan_bundle_merge(
                staging_sp,
                site_packages_dir,
                quarantine_dir,
                base_names=base_package_names(manifest),
            )
            supersede_distributions(site_packages_dir, reconciliation_plan, quarantine_dir)
            move_tree(
                staging_sp,
                site_packages_dir,
                progress_cb=make_move_reporter(92, "Installing packages..."),
                copy_activity_cb=make_copy_activity_reporter(92, "Installing packages..."),
            )
            clear_venv_writing(venv_writing_marker)
    except OSError as e:
        shutil.rmtree(staging_dir, ignore_errors=True)
        abandon_merge(
            site_packages_dir, reconciliation_plan, quarantine_dir,
            venv_writing_marker, bundle_id,
        )
        if getattr(e, "errno", None) == errno.ENOSPC:
            fail("Ran out of disk space while installing the bundle. Free up space and retry.")
        fail(f"Failed to install bundle files: {e}")

    # -- Apply fixups --
    emit_progress(93, "Finalizing...")
    site_packages_dir = (
        apply_fixups(
            staging_dir,
            venv_path,
            site_packages_dir,
            reconciliation_plan,
            quarantine_dir,
            venv_writing_marker,
            bundle_id,
        )
        or site_packages_dir
    )

    # -- Verify the bundle actually imports --
    # File-copy completion does NOT prove the bundle works: an incomplete
    # extraction or an ABI mismatch (e.g. a numpy/torch/protobuf skew) can leave
    # every file present yet the module unimportable, so the tool "installs" but
    # fails at first use. Import the bundle's key native libraries in the venv
    # now; if that fails, refuse to mark the bundle installed so the user gets a
    # clear retry instead of a silently broken tool.
    if run_smoke:
        emit_progress(94, "Verifying installation...")
        if not os.path.exists(venv_python):
            shutil.rmtree(staging_dir, ignore_errors=True)
            abandon_merge(
                site_packages_dir, reconciliation_plan, quarantine_dir,
                venv_writing_marker, bundle_id,
            )
            fail(
                f"Installation verification failed: the AI environment's Python interpreter "
                f"at {venv_python} does not exist. Recreate the AI environment and retry."
            )
        import_stmt = "\n".join(f"import {mod}" for mod in smoke_imports)
        fallback_errors = []

        def _abort_remediation(message: str) -> None:
            shutil.rmtree(staging_dir, ignore_errors=True)
            had_rollback_work = bool(
                site_packages_dir
                and (
                    reconciliation_plan
                    or (quarantine_dir and os.path.isdir(quarantine_dir))
                )
            )
            abandon_merge(
                site_packages_dir, reconciliation_plan, quarantine_dir,
                venv_writing_marker, bundle_id,
            )
            if venv_writing_marker and not had_rollback_work:
                with contextlib.suppress(OSError):
                    clear_venv_writing(venv_writing_marker)
            fail(message)

        def _ensure_remediation_sp() -> str:
            nonlocal site_packages_dir
            if not site_packages_dir:
                if get_site_packages_dir is _default_get_site_packages_dir:
                    site_packages_dir, sp_err = _probe_site_packages_dir(venv_path)
                else:
                    site_packages_dir = get_site_packages_dir(venv_path)
                    sp_err = ""
                if not site_packages_dir:
                    _abort_remediation(
                        sp_err
                        or f"The AI environment at {venv_path} has no usable site-packages directory. "
                        f"Recreate the AI environment and retry."
                    )
            return site_packages_dir

        def _cleanup_failed_snapshot_slot(kind: str) -> None:
            rem_root = os.path.join(quarantine_dir, REMEDIATION_BACKUP_DIRNAME)
            shutil.rmtree(os.path.join(rem_root, kind), ignore_errors=True)
            for d in (rem_root, quarantine_dir):
                with contextlib.suppress(OSError):
                    os.rmdir(d)

        def _restore_after_failed_fallback(sp_dir: str, kind: str) -> None:
            try:
                restore_remediation_state(
                    sp_dir, quarantine_dir, kind, remove_backup=False
                )
            except OSError as restore_err:
                fallback_errors.append(
                    f"Failed to restore pre-fallback {kind} state ({restore_err})."
                )
                extra = "\n\n" + "\n\n".join(fallback_errors)
                _abort_remediation(
                    f"Fallback {kind} installation failed and the AI environment "
                    f"could not be restored ({restore_err}).{extra}"
                )

        def _run_smoke_import():
            try:
                return subprocess.run(
                    [venv_python, "-c", import_stmt],
                    capture_output=True,
                    text=True,
                    errors="replace",
                    timeout=300,
                )
            except subprocess.TimeoutExpired:
                shutil.rmtree(staging_dir, ignore_errors=True)
                abandon_merge(
                    site_packages_dir, reconciliation_plan, quarantine_dir,
                    venv_writing_marker, bundle_id,
                )
                extra = ("\n\n" + "\n\n".join(fallback_errors)) if fallback_errors else ""
                fail(f"Installation verification timed out. Please retry the install.{extra}")
            except OSError as e:
                shutil.rmtree(staging_dir, ignore_errors=True)
                abandon_merge(
                    site_packages_dir, reconciliation_plan, quarantine_dir,
                    venv_writing_marker, bundle_id,
                )
                extra = ("\n\n" + "\n\n".join(fallback_errors)) if fallback_errors else ""
                fail(
                    f"Installation verification failed: the AI environment's Python interpreter "
                    f"at {venv_python} could not be run ({e}). Recreate the AI environment and retry.{extra}"
                )

        proc = _run_smoke_import()

        # Auto-remediation for native linux/LXC users without CUDA libraries
        if proc.returncode != 0 and "onnxruntime" in smoke_imports:
            stderr_output = (proc.stderr or "")
            # onnxruntime-gpu on CPU-only Debian/Ubuntu fails to load its C extensions
            # resulting in missing attributes or missing libcudart/libcudnn errors.
            if ("AttributeError" in stderr_output and "SessionOptions" in stderr_output) or "libcudart" in stderr_output or "libcudnn" in stderr_output:
                emit_progress(94, "CUDA libraries missing on host; falling back to CPU onnxruntime...")
                sp_for_cleanup = _ensure_remediation_sp()
                try:
                    mark_venv_writing(venv_writing_marker, bundle_id)
                except OSError as e:
                    _abort_remediation(
                        f"Failed to record venv write marker before onnxruntime fallback: {e}"
                    )
                try:
                    snapshot_remediation_state(sp_for_cleanup, quarantine_dir, "onnxruntime")
                except OSError as e:
                    _cleanup_failed_snapshot_slot("onnxruntime")
                    if getattr(e, "errno", None) == errno.ENOSPC:
                        _abort_remediation(
                            "Ran out of disk space while preparing onnxruntime fallback. "
                            "Free up space and retry."
                        )
                    _abort_remediation(f"Failed to prepare onnxruntime fallback: {e}")

                fix_cmd = [venv_python, "-m", "pip", "install", "--no-cache-dir", "--force-reinstall", "--no-deps", "onnxruntime==1.20.1"]
                fix_proc = None
                try:
                    fix_proc = subprocess.run(fix_cmd, capture_output=True, text=True, errors="replace", timeout=120)
                except subprocess.TimeoutExpired:
                    emit_progress(94, "Fallback onnxruntime installation failed")
                    fallback_errors.append(
                        "Fallback onnxruntime==1.20.1 installation timed out after 120s."
                    )
                    _restore_after_failed_fallback(sp_for_cleanup, "onnxruntime")
                except OSError as e:
                    emit_progress(94, "Fallback onnxruntime installation failed")
                    fallback_errors.append(
                        f"Fallback onnxruntime==1.20.1 installation could not be run ({e})."
                    )
                    _restore_after_failed_fallback(sp_for_cleanup, "onnxruntime")

                if fix_proc is not None:
                    if fix_proc.returncode == 0:
                        try:
                            if sp_for_cleanup and os.path.isdir(sp_for_cleanup):
                                for name in os.listdir(sp_for_cleanup):
                                    if name.startswith("onnxruntime_gpu-") and name.endswith(".dist-info"):
                                        shutil.rmtree(os.path.join(sp_for_cleanup, name), ignore_errors=True)
                        except OSError as e:
                            _abort_remediation(
                                f"Failed to clean up onnxruntime metadata after fallback: {e}"
                            )
                    else:
                        emit_progress(94, "Fallback onnxruntime installation failed")
                        pip_detail = _format_proc_failure(fix_proc, "pip")
                        fallback_errors.append(
                            f"Fallback onnxruntime==1.20.1 installation failed:\n{pip_detail}"
                        )
                        _restore_after_failed_fallback(sp_for_cleanup, "onnxruntime")

                try:
                    clear_venv_writing(venv_writing_marker)
                except OSError as e:
                    _abort_remediation(
                        f"Failed to clear venv write marker after onnxruntime fallback: {e}"
                    )

                # Re-run smoke test after fallback
                prev_stderr = proc.stderr or ""
                proc = _run_smoke_import()
                if proc.returncode != 0 and not (proc.stderr or "").strip():
                    proc.stderr = prev_stderr

        # Auto-remediation for broken cv2 (OpenCV conflict)
        if proc.returncode != 0:
            stderr_output = (proc.stderr or "")
            # The bundle might contain conflicting cv2 binaries due to mediapipe vs rembg requirements
            if "libpng16" in stderr_output or "libGL.so" in stderr_output or "cv2.abi3.so" in stderr_output:
                emit_progress(94, "OpenCV conflict detected; applying headless fallback...")
                sp_for_cleanup = _ensure_remediation_sp()
                try:
                    mark_venv_writing(venv_writing_marker, bundle_id)
                except OSError as e:
                    _abort_remediation(
                        f"Failed to record venv write marker before opencv fallback: {e}"
                    )
                try:
                    snapshot_remediation_state(sp_for_cleanup, quarantine_dir, "opencv")
                except OSError as e:
                    _cleanup_failed_snapshot_slot("opencv")
                    if getattr(e, "errno", None) == errno.ENOSPC:
                        _abort_remediation(
                            "Ran out of disk space while preparing opencv fallback. "
                            "Free up space and retry."
                        )
                    _abort_remediation(f"Failed to prepare opencv fallback: {e}")

                fix_cmd = [venv_python, "-m", "pip", "install", "--no-cache-dir", "--force-reinstall", "--no-deps", "opencv-contrib-python-headless==4.10.0.84"]
                fix_proc = None
                try:
                    fix_proc = subprocess.run(fix_cmd, capture_output=True, text=True, errors="replace", timeout=120)
                except subprocess.TimeoutExpired:
                    emit_progress(94, "Fallback opencv installation failed")
                    fallback_errors.append(
                        "Fallback opencv-contrib-python-headless==4.10.0.84 installation timed out after 120s."
                    )
                    _restore_after_failed_fallback(sp_for_cleanup, "opencv")
                except OSError as e:
                    emit_progress(94, "Fallback opencv installation failed")
                    fallback_errors.append(
                        f"Fallback opencv-contrib-python-headless==4.10.0.84 installation could not be run ({e})."
                    )
                    _restore_after_failed_fallback(sp_for_cleanup, "opencv")

                if fix_proc is not None:
                    if fix_proc.returncode == 0:
                        # Clean up other opencv dist-info to prevent pip from getting confused
                        clean_cmd = [venv_python, "-c",
                            "import os, shutil, site; "
                            "bad = [(sp, n) for sp in site.getsitepackages() if os.path.exists(sp) "
                            "for n in os.listdir(sp) if n.startswith(('opencv_python-', 'opencv_contrib_python-')) and not n.startswith('opencv_contrib_python_headless-') and n.endswith('.dist-info')]; "
                            "for sp, n in bad: shutil.rmtree(os.path.join(sp, n), ignore_errors=True)"
                        ]
                        try:
                            clean_proc = subprocess.run(clean_cmd, capture_output=True, text=True, errors="replace", timeout=60)
                            if clean_proc.returncode != 0:
                                clean_detail = _format_proc_failure(clean_proc, "python3")
                                fallback_errors.append(
                                    f"Fallback opencv metadata cleanup failed:\n{clean_detail}"
                                )
                        except subprocess.TimeoutExpired:
                            fallback_errors.append(
                                "Fallback opencv metadata cleanup timed out after 60s."
                            )
                        except OSError as e:
                            fallback_errors.append(
                                f"Fallback opencv metadata cleanup could not be run ({e})."
                            )
                        try:
                            if sp_for_cleanup and os.path.isdir(sp_for_cleanup):
                                for name in os.listdir(sp_for_cleanup):
                                    if (
                                        name.startswith(("opencv_python-", "opencv_contrib_python-"))
                                        and not name.startswith("opencv_contrib_python_headless-")
                                        and name.endswith(".dist-info")
                                    ):
                                        shutil.rmtree(os.path.join(sp_for_cleanup, name), ignore_errors=True)
                        except OSError as e:
                            _abort_remediation(
                                f"Failed to clean up opencv metadata after fallback: {e}"
                            )
                    else:
                        emit_progress(94, "Fallback opencv installation failed")
                        pip_detail = _format_proc_failure(fix_proc, "pip")
                        fallback_errors.append(
                            f"Fallback opencv-contrib-python-headless==4.10.0.84 installation failed:\n{pip_detail}"
                        )
                        _restore_after_failed_fallback(sp_for_cleanup, "opencv")

                try:
                    clear_venv_writing(venv_writing_marker)
                except OSError as e:
                    _abort_remediation(
                        f"Failed to clear venv write marker after opencv fallback: {e}"
                    )

                # Re-run smoke test after fallback
                prev_stderr = proc.stderr or ""
                proc = _run_smoke_import()
                if proc.returncode != 0 and not (proc.stderr or "").strip():
                    proc.stderr = prev_stderr

        if proc.returncode != 0:
            shutil.rmtree(staging_dir, ignore_errors=True)
            abandon_merge(
                site_packages_dir, reconciliation_plan, quarantine_dir,
                venv_writing_marker, bundle_id,
            )
            tail = "\n".join((proc.stderr or "").strip().splitlines()[-6:])
            fallback_note = ""
            if fallback_errors:
                fallback_note = "\n\n".join(fallback_errors) + "\n\n"
            bundle_py = str(bundle_meta.get("pythonVersion", "")).strip()
            bundle_py_mm = ".".join(bundle_py.split(".")[:2]) if "." in bundle_py else ""
            venv_py_mm = _venv_python_major_minor(venv_python)
            mismatch_note = ""
            if bundle_py_mm and venv_py_mm and bundle_py_mm != venv_py_mm:
                mismatch_note = (
                    f"Bundle requires Python {bundle_py_mm}, but the AI venv at "
                    f"{venv_path} is running Python {venv_py_mm}.\n\n"
                )
            if can_reseed_venv():
                recovery_hint = (
                    "This usually means an interrupted or corrupted install. Retry the "
                    "install; if it keeps failing, use Settings > AI Features > Reset AI "
                    "Environment, then reinstall."
                )
            else:
                recovery_hint = (
                    "This usually means an interrupted install or a host Python/base-package "
                    f"mismatch in {venv_path}. Retry the install, or rebuild {venv_path} "
                    "with the Python version and basePackages from docker/feature-manifest.json."
                )
            fail(
                "Installation verification failed: the bundle installed but its "
                "libraries could not be loaded, so the tool would not work.\n"
                f"{tail}\n\n"
                f"{fallback_note}{mismatch_note}{recovery_hint}"
            )

    # -- Move models --
    emit_progress(95, "Installing models...")
    staging_models = os.path.join(staging_dir, "models")
    try:
        if os.path.isdir(staging_models):
            os.makedirs(models_dir, exist_ok=True)
            # Model bundles are a handful of multi-GB files, so report every
            # entry; the byte reporter covers the inside of each copy.
            move_tree(
                staging_models,
                models_dir,
                progress_cb=make_move_reporter(95, "Installing models...", every=1),
                copy_activity_cb=make_copy_activity_reporter(95, "Installing models..."),
            )
    except OSError as e:
        shutil.rmtree(staging_dir, ignore_errors=True)
        abandon_merge(
            site_packages_dir, reconciliation_plan, quarantine_dir,
            venv_writing_marker, bundle_id,
        )
        if getattr(e, "errno", None) == errno.ENOSPC:
            fail("Ran out of disk space while installing the bundle. Free up space and retry.")
        fail(f"Failed to install bundle files: {e}")

    # -- Write installed.json --
    emit_progress(98, "Recording installation...")
    installed = read_installed(ai_dir)
    installed["bundles"][bundle_id] = {
        "version": version,
        "installedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "models": model_ids,
    }
    try:
        write_installed_atomic(ai_dir, installed)
    except OSError as e:
        shutil.rmtree(staging_dir, ignore_errors=True)
        abandon_merge(
            site_packages_dir, reconciliation_plan, quarantine_dir,
            venv_writing_marker, bundle_id,
        )
        fail(f"Failed to record installation: {e}")

    # -- Cleanup --
    # The install is recorded, so the versions this bundle displaced are never
    # coming back and their quarantine copy is just disk.
    shutil.rmtree(quarantine_dir, ignore_errors=True)
    # Earlier installs of the published bundles relabelled base packages
    # (#4740); put the base venv's metadata back where the files prove it.
    if site_packages_dir:
        try:
            repair_metadata_from_base(
                site_packages_dir,
                base_site_packages_for(
                    site_packages_dir,
                    venv_path,
                    os.environ.get("SNAPOTTER_BASE_VENV_PATH", "/opt/venv"),
                ),
            )
        except OSError as e:
            sys.stderr.write(f"[install] could not repair package metadata: {e}\n")
            sys.stderr.flush()
    if os.path.exists(staging_dir):
        shutil.rmtree(staging_dir, ignore_errors=True)
    # Clean up downloaded tar (but not if local override)
    if not local_path and os.path.exists(tar_path):
        _unlink_quietly(tar_path)

    # -- Done --
    emit_progress(100, "Complete")

    result = {
        "success": True,
        "bundleId": bundle_id,
        "version": version,
        "models": model_ids,
    }
    print(json.dumps(result))


if __name__ == "__main__":
    # Only as a script: signal handlers can only be set from the main thread,
    # and an in-process caller keeps its own SIGINT handling.
    signal.signal(signal.SIGINT, _on_cancel_signal)
    main()
