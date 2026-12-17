"""Accurate OCR on the remote AI worker (issue #6351).

Accurate OCR does not run through the dispatcher. It runs in an immutable
runtime generation under ``<ai data dir>/v3`` with its own venv, behind the
JSON-lines protocol of ``ocr_runtime_entrypoint.py``. This module lets
``remote_server.py`` advertise that runtime in ``/v1/capabilities`` and serve
``POST /v1/ocr`` from it.

Everything the child is started from comes off the active descriptor on this
host's own disk, validated again before every request. A caller picks a script
and its settings, never a path: the server stages the inputs and
``pdfOutputDir`` is always a directory the server created.

The descriptor checks mirror ``packages/ai/src/runtime-state.ts`` and the
child handling mirrors ``packages/ai/src/ocr-runtime-dispatcher.ts``. What the
standard library cannot do is left out, see ``read_active_ocr_runtime``.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import selectors
import stat
import struct
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Sequence

try:
    import fcntl
except ImportError:
    # Windows has no fcntl. The v3 runtime is Linux-only, so the worker still
    # starts there and reports Accurate OCR as unavailable.
    fcntl = None  # type: ignore[assignment]
    install_runtime = None  # type: ignore[assignment]
else:
    # install_runtime needs fcntl itself. Where fcntl exists, a failure to
    # import it is a broken worker install and must not pass for "no runtime".
    import install_runtime

FAMILY = "ocr"
PROTOCOL_VERSION = 1
QUALITIES = ("balanced", "best")
SCRIPTS = ("ocr", "ocr_pdf")
# The settings ocr_runtime.py reads, minus pdfOutputDir: that one is a path, so
# the server sets it and a caller's value never reaches the child.
SETTING_KEYS = ("quality", "language", "enhance", "maxPages", "includeLines")

ACTIVE_DESCRIPTOR_MAX_BYTES = 65_536
MAX_STDOUT_BYTES = 8 * 1024 * 1024
MAX_STDERR_BYTES = 1024 * 1024
MAX_CHILD_REQUEST_BYTES = 64 * 1024
MAX_OUTPUT_TEXT_BYTES = 1_000_000
MAX_SEARCHABLE_PDF_BYTES = 64 * 1024 * 1024
MAX_INPUT_SIDE = 40_000
DEFAULT_MAX_INPUT_PIXELS = 40_000_000
DEFAULT_MAX_PDF_PAGES = 50
DEFAULT_TIMEOUT_S = 600.0
MIN_TIMEOUT_S = 1.0
MAX_TIMEOUT_S = 24 * 60 * 60.0
DEFAULT_IDLE_TIMEOUT_S = 600.0
DEFAULT_MAX_QUEUE = 8
TERMINATION_GRACE_S = 1.0
POLL_INTERVAL_S = 0.25
SHARED_STATE_DIRECTORY_MODE = 0o2770
SHARED_STATE_FILE_MODE = 0o660
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

_DIGEST_CACHE_MAX_ENTRIES = 512
_digest_cache: dict[str, tuple[tuple[int, ...], str]] = {}
_digest_cache_lock = threading.Lock()


class OcrRuntimeUnavailable(Exception):
    """This host has no Accurate OCR runtime it can run right now."""

    def __init__(self, reason: str, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason
        self.detail = detail


class OcrRequestError(Exception):
    """A request the worker refuses, mapped to an HTTP 4xx JSON response."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class OcrRuntimeTimeout(Exception):
    pass


class OcrRuntimeCanceled(Exception):
    pass


class OcrRuntimeCrashed(Exception):
    pass


class _ChildGone(Exception):
    """The child's pipes closed before it sent any byte of a response."""


@dataclass(frozen=True)
class ActiveOcrRuntime:
    generation: str
    descriptor_sha256: str
    artifact_version: str
    artifact_sha256: str
    target: str
    runtime_root: str
    python_path: str
    entrypoint: str
    qualities: tuple[str, ...]
    providers: tuple[str, ...]
    models: tuple[tuple[str, str], ...]
    searchable_pdf: bool
    snapotter_version: str


@dataclass(frozen=True)
class OcrRequestPlan:
    script: str
    settings: dict[str, Any]
    image_slot: str | None
    pages: tuple[tuple[int, str, int | float | None], ...]
    pdf_output: bool
    timeout_s: float


@dataclass(frozen=True)
class OcrRunResult:
    envelope: dict[str, Any]
    runtime: ActiveOcrRuntime


def _warn(message: str) -> None:
    flattened = "".join(ch if ch.isprintable() else " " for ch in message)[:2_000]
    print(
        json.dumps({"level": "warn", "component": "remote-ocr", "message": flattened}),
        file=sys.stderr,
        flush=True,
    )


def _invalid(detail: str) -> OcrRuntimeUnavailable:
    return OcrRuntimeUnavailable("invalid-runtime", detail)


def _compact_json(value: Any) -> str:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_non_empty_string(value: Any) -> bool:
    return isinstance(value, str) and value != ""


def _is_safe_component(value: Any) -> bool:
    return isinstance(value, str) and install_runtime.SAFE_COMPONENT.fullmatch(value) is not None


def _is_sha256(value: Any) -> bool:
    return isinstance(value, str) and install_runtime.SHA256.fullmatch(value) is not None


def _is_pinned_file(value: Any) -> bool:
    return (
        isinstance(value, dict)
        and _is_non_empty_string(value.get("path"))
        and _is_sha256(value.get("sha256"))
        and _is_int(value.get("size"))
        and value["size"] > 0
    )


def _host_target() -> str | None:
    if install_runtime is None:
        return None
    return install_runtime._expected_target(install_runtime.HostInfo())


def _walk(root: Path, relative: str, label: str, *, missing_ok: bool = False) -> Path | None:
    """Resolve ``relative`` under ``root`` a component at a time, refusing symlinks."""
    current = root
    parts = relative.split("/")
    for index, part in enumerate(parts):
        current = current / part
        try:
            info = os.lstat(current)
        except FileNotFoundError:
            if missing_ok:
                return None
            raise _invalid(f"{label} is missing") from None
        except OSError as error:
            raise _invalid(f"{label} could not be inspected: {error.strerror or error}") from None
        last = index == len(parts) - 1
        if stat.S_ISLNK(info.st_mode):
            raise _invalid(f"{label} runs through a symlink")
        if not last and not stat.S_ISDIR(info.st_mode):
            raise _invalid(f"{label} runs through something that is not a directory")
        if last and not stat.S_ISREG(info.st_mode):
            raise _invalid(f"{label} is not a regular file")
    return current


def _read_state(v3_root: Path, relative: str, label: str, max_bytes: int) -> bytes | None:
    path = _walk(v3_root, relative, label, missing_ok=True)
    if path is None:
        return None
    try:
        return install_runtime._read_optional_state_file(path, label, max_bytes)
    except install_runtime.InstallError as error:
        raise _invalid(str(error)) from None


def _parse_object(raw: bytes, label: str) -> dict[str, Any]:
    try:
        value = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise _invalid(f"{label} is not valid JSON") from None
    if not isinstance(value, dict):
        raise _invalid(f"{label} is not a JSON object")
    return value


def _check_activation_marker(
    v3_root: Path, raw_descriptor: bytes, descriptor: dict[str, Any]
) -> None:
    label = f"activation marker rollback/{FAMILY}.json"
    raw = _read_state(
        v3_root, f"rollback/{FAMILY}.json", label, install_runtime.ACTIVATION_STATE_MAX_BYTES
    )
    if raw is None:
        raise _invalid(f"{label} is missing")
    marker = _parse_object(raw, label)
    generation = marker.get("activatedGeneration")
    digest = marker.get("activatedDescriptorSha256")
    try:
        canonical = install_runtime._canonical_json(marker)
    except (TypeError, ValueError):
        canonical = b""
    if (
        raw != canonical
        or not _is_int(marker.get("schemaVersion"))
        or marker["schemaVersion"] != 1
        or marker.get("family") != FAMILY
        or not _is_safe_component(generation)
        or not _is_sha256(digest)
    ):
        raise _invalid(f"{label} is not a canonical {FAMILY} marker")
    # The installer writes a pending marker before it swaps the descriptor, so
    # an install in flight never serves requests from a half-activated runtime.
    if marker.get("status") != "committed":
        raise _invalid(f"{label} is not committed (an install is running or was interrupted)")
    if (
        descriptor.get("family") != FAMILY
        or descriptor.get("generation") != generation
        or hashlib.sha256(raw_descriptor).hexdigest() != digest
    ):
        raise _invalid(f"{label} vouches for a different descriptor than active/{FAMILY}.json")


def _file_identity(info: os.stat_result) -> tuple[int, ...]:
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_nlink,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def _verify_pinned_file(path: Path, sha256: str, size: int, label: str) -> None:
    """Check a file against its pinned size and digest, hashing it once per identity."""
    try:
        info = os.lstat(path)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size != size:
            raise _invalid(f"{label} does not match its pinned size or is not a private file")
        identity = _file_identity(info)
        key = str(path)
        with _digest_cache_lock:
            cached = _digest_cache.get(key)
        if cached is not None and cached[0] == identity:
            digest = cached[1]
        else:
            digest = install_runtime._hash_file(path)
            if _file_identity(os.lstat(path)) != identity:
                raise _invalid(f"{label} changed while it was verified")
            with _digest_cache_lock:
                if len(_digest_cache) >= _DIGEST_CACHE_MAX_ENTRIES:
                    _digest_cache.clear()
                _digest_cache[key] = (identity, digest)
    except OSError as error:
        raise _invalid(f"{label} could not be verified: {error.strerror or error}") from None
    if digest != sha256:
        raise _invalid(f"{label} does not match its pinned digest")


def _resolve_runtime_file(v3_root: Path, prefix: str, relative: Any, label: str) -> Path:
    if (
        not _is_non_empty_string(relative)
        or relative.startswith("/")
        or "\\" in relative
        or "\x00" in relative
        or any(part in ("", ".", "..") for part in relative.split("/"))
        or not relative.startswith(prefix + "/")
    ):
        raise _invalid(f"{label} is not a path inside the active generation")
    resolved = _walk(v3_root, relative, label)
    assert resolved is not None
    return resolved


def _validate_descriptor(
    v3_root: Path, raw: bytes, descriptor: dict[str, Any], target: str
) -> ActiveOcrRuntime:
    malformed = _invalid("active OCR descriptor is malformed")
    generation = descriptor.get("generation")
    artifact = descriptor.get("artifact")
    runtime = descriptor.get("runtime")
    compatibility = descriptor.get("compatibility")
    capabilities = descriptor.get("capabilities")
    health = descriptor.get("health")
    if (
        not _is_int(descriptor.get("schemaVersion"))
        or descriptor["schemaVersion"] != 1
        or descriptor.get("family") != FAMILY
        or descriptor.get("status") != "ready"
        or not _is_safe_component(generation)
        or not all(
            isinstance(section, dict)
            for section in (artifact, runtime, compatibility, capabilities, health)
        )
    ):
        raise malformed

    if (
        artifact.get("target") != target
        or artifact.get("platform") != "linux"
        or artifact.get("arch") != target.split("-")[1]
    ):
        raise _invalid(f"active OCR runtime was not built for this host ({target})")
    if (
        not _is_int(compatibility.get("protocolVersion"))
        or compatibility["protocolVersion"] != PROTOCOL_VERSION
    ):
        raise _invalid("active OCR runtime speaks a different worker protocol")
    snapotter_version = compatibility.get("snapotterVersion")
    if health.get("status") != "healthy":
        raise _invalid("active OCR runtime is not marked healthy")

    qualities = capabilities.get("qualities")
    providers = capabilities.get("providers")
    searchable_pdf = capabilities.get("searchablePdf", False)
    models = artifact.get("models")
    model_files = artifact.get("modelFiles")
    signed_index = artifact.get("signedIndex")
    integrity = runtime.get("integrityFiles")
    if (
        not _is_non_empty_string(snapotter_version)
        or not _is_non_empty_string(artifact.get("version"))
        or not _is_sha256(artifact.get("sha256"))
        or not isinstance(qualities, list)
        or len(qualities) != len(QUALITIES)
        or set(map(str, qualities)) != set(QUALITIES)
        or not isinstance(providers, list)
        or not providers
        or not all(_is_non_empty_string(provider) for provider in providers)
        or len(set(providers)) != len(providers)
        or not isinstance(searchable_pdf, bool)
        or not isinstance(models, dict)
        or not models
        or not all(_is_safe_component(key) and _is_sha256(models[key]) for key in models)
        or not isinstance(model_files, dict)
        or set(model_files) != set(models)
        or not all(
            _is_pinned_file(model_files[key]) and model_files[key]["sha256"] == models[key]
            for key in models
        )
        or len({model_files[key]["path"] for key in models}) != len(models)
        or not _is_pinned_file(signed_index)
        or signed_index["path"] != f"indexes/{signed_index['sha256']}.json"
        or signed_index["size"] > install_runtime.INDEX_MAX_BYTES
        or not isinstance(integrity, dict)
        or set(integrity) != {"adapter", "entrypoint", "python"}
        or not all(_is_pinned_file(entry) for entry in integrity.values())
        or integrity["python"]["path"] != runtime.get("pythonPath")
        or integrity["entrypoint"]["path"] != runtime.get("entrypoint")
    ):
        raise malformed

    index_path = _walk(v3_root, signed_index["path"], "signed OCR index")
    assert index_path is not None
    _verify_pinned_file(
        index_path, signed_index["sha256"], signed_index["size"], "signed OCR index"
    )

    prefix = f"runtimes/{FAMILY}/{target}/{generation}"
    resolved: dict[str, Path] = {}
    for name in ("python", "entrypoint", "adapter"):
        entry = integrity[name]
        label = f"OCR runtime {name}"
        resolved[name] = _resolve_runtime_file(v3_root, prefix, entry["path"], label)
        _verify_pinned_file(resolved[name], entry["sha256"], entry["size"], label)
    for model_id in sorted(models):
        entry = model_files[model_id]
        label = f"OCR model {model_id}"
        if not entry["path"].startswith(prefix + "/models/"):
            raise _invalid(f"{label} is outside the generation's models directory")
        model_path = _resolve_runtime_file(v3_root, prefix, entry["path"], label)
        _verify_pinned_file(model_path, entry["sha256"], entry["size"], label)

    return ActiveOcrRuntime(
        generation=generation,
        descriptor_sha256=hashlib.sha256(raw).hexdigest(),
        artifact_version=artifact["version"],
        artifact_sha256=artifact["sha256"],
        target=target,
        runtime_root=str(v3_root / "runtimes" / FAMILY / target / generation),
        python_path=str(resolved["python"]),
        entrypoint=str(resolved["entrypoint"]),
        qualities=QUALITIES,
        providers=tuple(providers),
        models=tuple(sorted(models.items())),
        searchable_pdf=searchable_pdf,
        snapotter_version=snapotter_version,
    )


def read_active_ocr_runtime(ai_dir: str | os.PathLike[str]) -> ActiveOcrRuntime:
    """Validate the committed Accurate OCR runtime on this host, read-only.

    Raises ``OcrRuntimeUnavailable`` when there is none to run. It creates
    nothing and never takes the installer's mutation lock, so a capability
    probe cannot disturb an install.

    Left to the installer, which ran them before it committed this generation:
    the Ed25519 signature on the index, the signed payload tree, and the signed
    minimum-memory requirement. None has a standard-library verifier. The files
    the child is started from and every model are still pinned by digest in the
    descriptor, and the descriptor by the committed activation marker.
    """
    target = _host_target()
    if target is None:
        raise OcrRuntimeUnavailable(
            "unsupported-host", "Accurate OCR has no runtime for this platform"
        )
    v3_root = Path(os.path.abspath(os.fspath(ai_dir))) / "v3"
    try:
        info = os.lstat(v3_root)
    except FileNotFoundError:
        raise OcrRuntimeUnavailable("not-installed", "no v3 runtime state on this host") from None
    except OSError as error:
        raise _invalid(f"v3 runtime state could not be inspected: {error.strerror}") from None
    if not stat.S_ISDIR(info.st_mode):
        raise _invalid("v3 runtime state is not a plain directory")

    label = f"active descriptor active/{FAMILY}.json"
    raw = _read_state(v3_root, f"active/{FAMILY}.json", label, ACTIVE_DESCRIPTOR_MAX_BYTES)
    if raw is None:
        raise OcrRuntimeUnavailable("not-installed", "no Accurate OCR runtime is active")
    descriptor = _parse_object(raw, label)
    _check_activation_marker(v3_root, raw, descriptor)
    return _validate_descriptor(v3_root, raw, descriptor, target)


def capability_block(runtime: ActiveOcrRuntime) -> dict[str, Any]:
    return {
        "available": True,
        "protocolVersion": PROTOCOL_VERSION,
        "generation": runtime.generation,
        "artifactVersion": runtime.artifact_version,
        "target": runtime.target,
        "qualities": list(runtime.qualities),
        "providers": list(runtime.providers),
        "models": [model_id for model_id, _ in runtime.models],
        "searchablePdf": runtime.searchable_pdf,
        "snapotterVersion": runtime.snapotter_version,
    }


def runtime_summary(runtime: ActiveOcrRuntime) -> dict[str, Any]:
    return {
        "generation": runtime.generation,
        "artifactVersion": runtime.artifact_version,
        "target": runtime.target,
        "providers": list(runtime.providers),
        "models": dict(runtime.models),
    }


def _lock_identity(fd: int, path: Path) -> tuple[int, int]:
    opened = os.fstat(fd)
    linked = os.lstat(path)
    if (
        not stat.S_ISREG(opened.st_mode)
        or opened.st_nlink != 1
        or not stat.S_ISREG(linked.st_mode)
        or linked.st_nlink != 1
        or (opened.st_dev, opened.st_ino) != (linked.st_dev, linked.st_ino)
    ):
        raise _invalid("OCR generation lock file is not a private regular file")
    return opened.st_dev, opened.st_ino


def _acquire_generation_read_lock(v3_root: Path, generation: str) -> int:
    """Take the shared lock that keeps the installer from collecting a generation.

    ``install_runtime.recover_and_gc`` removes a generation only while it holds
    this lock exclusively, so a child that inherits the descriptor keeps its
    files on disk for as long as it runs.
    """
    try:
        directory = v3_root
        for component in ("locks", "generations", FAMILY):
            directory = directory / component
            try:
                os.mkdir(directory, SHARED_STATE_DIRECTORY_MODE)
            except FileExistsError:
                pass
            else:
                os.chmod(directory, SHARED_STATE_DIRECTORY_MODE)
            if not stat.S_ISDIR(os.lstat(directory).st_mode):
                raise _invalid("OCR generation lock path is not a plain directory")
        path = directory / f"{generation}.lock"
        fd = os.open(
            path,
            os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC,
            SHARED_STATE_FILE_MODE,
        )
    except OSError as error:
        raise _invalid(
            f"OCR generation lock could not be opened: {error.strerror or error}"
        ) from None
    try:
        identity = _lock_identity(fd, path)
        mode = stat.S_IMODE(os.fstat(fd).st_mode)
        if mode != SHARED_STATE_FILE_MODE:
            try:
                os.fchmod(fd, SHARED_STATE_FILE_MODE)
            except PermissionError:
                # Another account in the shared group created it. That is fine
                # as long as nobody outside the group can touch it.
                if mode & 0o007:
                    raise _invalid("OCR generation lock file is open to other users") from None
        try:
            fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            raise _invalid("OCR runtime generation is locked by an install or cleanup") from None
        if _lock_identity(fd, path) != identity:
            raise _invalid("OCR generation lock file changed while it was locked")
        return fd
    except OSError as error:
        os.close(fd)
        raise _invalid(
            f"OCR generation lock could not be taken: {error.strerror or error}"
        ) from None
    except BaseException:
        os.close(fd)
        raise


def _child_env(runtime: ActiveOcrRuntime) -> dict[str, str]:
    """The whole environment of the child, as buildRuntimeEnv builds it in TypeScript."""
    return {
        "LANG": "C.UTF-8",
        "HF_HUB_OFFLINE": "1",
        "NO_PROXY": "*",
        "PIP_NO_INDEX": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONUNBUFFERED": "1",
        "PYTHONNOUSERSITE": "1",
        "SNAPOTTER_ALLOW_MODEL_DOWNLOAD": "0",
        "SNAPOTTER_NETWORK_DISABLED": "1",
        "SNAPOTTER_OCR_ARTIFACT_SHA256": runtime.artifact_sha256,
        "SNAPOTTER_OCR_ARTIFACT_VERSION": runtime.artifact_version,
        "SNAPOTTER_OCR_GENERATION": runtime.generation,
        "SNAPOTTER_OCR_MODELS_JSON": _compact_json(dict(runtime.models)),
        "SNAPOTTER_OCR_PROTOCOL_VERSION": str(PROTOCOL_VERSION),
        "SNAPOTTER_OCR_PROVIDERS_JSON": _compact_json(list(runtime.providers)),
        "SNAPOTTER_OCR_RUNTIME_TARGET": runtime.target,
        "SNAPOTTER_RUNTIME_ROOT": runtime.runtime_root,
        "TRANSFORMERS_OFFLINE": "1",
        "no_proxy": "*",
    }


def idle_timeout_s(env: dict[str, str] | os._Environ[str] | None = None) -> float:
    """AI_SIDECAR_IDLE_TIMEOUT in seconds, read the way sidecar-idle.ts reads it."""
    raw = (os.environ if env is None else env).get("AI_SIDECAR_IDLE_TIMEOUT", "").strip()
    if not raw:
        return DEFAULT_IDLE_TIMEOUT_S
    try:
        seconds = float(raw)
    except ValueError:
        return DEFAULT_IDLE_TIMEOUT_S
    if not math.isfinite(seconds) or seconds < 0:
        return DEFAULT_IDLE_TIMEOUT_S
    return seconds


def _parse_envelope(raw: bytes, request_id: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise OcrRuntimeCrashed("Accurate OCR runtime returned a malformed JSON response") from None
    if (
        not isinstance(parsed, dict)
        or not _is_int(parsed.get("protocolVersion"))
        or parsed["protocolVersion"] != PROTOCOL_VERSION
        or parsed.get("requestId") != request_id
        or not isinstance(parsed.get("ok"), bool)
    ):
        raise OcrRuntimeCrashed("Accurate OCR runtime returned a mismatched response envelope")
    if parsed["ok"]:
        if "result" not in parsed:
            raise OcrRuntimeCrashed("Accurate OCR runtime returned a malformed success response")
        return parsed
    error = parsed.get("error")
    if (
        not isinstance(error, dict)
        or not _is_non_empty_string(error.get("code"))
        or not _is_non_empty_string(error.get("message"))
    ):
        raise OcrRuntimeCrashed("Accurate OCR runtime returned a malformed error response")
    return parsed


class _StderrTail:
    """Drains the child's stderr so it can never block on a full pipe."""

    def __init__(self, stream: Any) -> None:
        self._stream = stream
        self._lock = threading.Lock()
        self._buffer = bytearray()
        self._thread = threading.Thread(target=self._drain, name="ocr-stderr", daemon=True)
        self._thread.start()

    def _drain(self) -> None:
        try:
            while True:
                chunk = self._stream.read(65536)
                if not chunk:
                    return
                with self._lock:
                    self._buffer += chunk
                    overflow = len(self._buffer) - MAX_STDERR_BYTES
                    if overflow > 0:
                        del self._buffer[:overflow]
        except (OSError, ValueError):
            return

    def reset(self) -> None:
        with self._lock:
            self._buffer.clear()

    def tail(self, limit: int = 2_000) -> str:
        with self._lock:
            text = self._buffer.decode("utf-8", "replace").strip()
        return text[-limit:]

    def join(self) -> None:
        self._thread.join(TERMINATION_GRACE_S)


@dataclass
class _Child:
    runtime: ActiveOcrRuntime
    process: subprocess.Popen[bytes]
    lock_fd: int
    stderr: _StderrTail


def _wait_slice(deadline: float, cancelled: Callable[[], bool] | None) -> float:
    if cancelled is not None and cancelled():
        raise OcrRuntimeCanceled("the client went away")
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise OcrRuntimeTimeout("Accurate OCR did not finish in time")
    return min(POLL_INTERVAL_S, remaining)


class OcrWorker:
    """One persistent Accurate OCR child for the worker, started on first use.

    Requests run one at a time, as they do in the API's own dispatcher. The
    child is reused until it idles out, crashes, misses a deadline, or the
    active runtime changes underneath it.
    """

    def __init__(
        self, ai_dir: str | os.PathLike[str], *, max_queue: int = DEFAULT_MAX_QUEUE
    ) -> None:
        self._ai_dir = os.path.abspath(os.fspath(ai_dir))
        self._lock = threading.Lock()
        self._child: _Child | None = None
        self._idle_timer: threading.Timer | None = None
        self._epoch = 0
        self._closed = False
        self._last_warning: str | None = None
        # One running request plus max_queue waiting requests. 0 is unlimited.
        self._max_queue = max(0, max_queue)
        self._admission_lock = threading.Lock()
        self._admitted = 0

    def admit(self) -> bool:
        """Reserve a queue slot for a request before its body is staged."""
        with self._admission_lock:
            if self._max_queue > 0 and self._admitted >= self._max_queue + 1:
                return False
            self._admitted += 1
            return True

    def release(self) -> None:
        """Free a slot reserved by ``admit``, once the request stops waiting or running."""
        with self._admission_lock:
            if self._admitted == 0:
                _warn("Accurate OCR admission accounting underflowed")
                return
            self._admitted -= 1

    def capability(self) -> dict[str, Any]:
        try:
            runtime = read_active_ocr_runtime(self._ai_dir)
        except OcrRuntimeUnavailable as error:
            # A host that never installed the pack is the common case and not
            # worth a log line; a pack that is there and unusable is.
            if error.reason == "invalid-runtime" and error.detail != self._last_warning:
                self._last_warning = error.detail
                _warn(f"Accurate OCR runtime is not usable: {error.detail}")
            return {"available": False, "reason": error.reason}
        except Exception as error:
            # This block rides along in /v1/capabilities. Letting an unforeseen
            # failure out would take the feature bundles' answer down with it.
            detail = f"{type(error).__name__}: {error}"
            if detail != self._last_warning:
                self._last_warning = detail
                _warn(f"Accurate OCR runtime could not be inspected: {detail}")
            return {"available": False, "reason": "probe-failed"}
        self._last_warning = None
        return capability_block(runtime)

    def ensure_available(self) -> None:
        """Raise ``OcrRuntimeUnavailable`` now, before an upload is staged for nothing."""
        read_active_ocr_runtime(self._ai_dir)

    def run(
        self,
        script: str,
        args: Sequence[str],
        *,
        timeout_s: float,
        cancelled: Callable[[], bool] | None = None,
    ) -> OcrRunResult:
        deadline = time.monotonic() + timeout_s
        request_id = uuid.uuid4().hex
        line = (
            _compact_json(
                {
                    "protocolVersion": PROTOCOL_VERSION,
                    "requestId": request_id,
                    "script": script,
                    "args": list(args),
                }
            ).encode("utf-8")
            + b"\n"
        )
        if len(line) > MAX_CHILD_REQUEST_BYTES:
            raise OcrRequestError(
                413,
                "ocr_request_too_large",
                f"OCR request exceeds the runtime's {MAX_CHILD_REQUEST_BYTES} byte limit",
            )

        # Waiting for the request ahead counts against this one's deadline.
        while not self._lock.acquire(timeout=_wait_slice(deadline, cancelled)):
            pass
        try:
            self._epoch += 1
            if self._idle_timer is not None:
                self._idle_timer.cancel()
                self._idle_timer = None
            for attempt in range(2):
                if self._closed:
                    raise _invalid("the worker is shutting down")
                child, fresh = self._ensure_child()
                try:
                    child.stderr.reset()
                    self._write(child, line, deadline, cancelled)
                    raw = self._read_line(child, deadline, cancelled)
                    return OcrRunResult(_parse_envelope(raw, request_id), child.runtime)
                except _ChildGone:
                    code = self._stop_child()
                    # A child that died while idle is replaced once. One that
                    # dies on its first request would only die again.
                    if fresh or attempt == 1 or self._closed:
                        raise OcrRuntimeCrashed(
                            f"Accurate OCR runtime exited with code {code}"
                        ) from None
                except (OcrRuntimeTimeout, OcrRuntimeCanceled, OcrRuntimeCrashed):
                    self._stop_child()
                    raise
            raise OcrRuntimeCrashed("Accurate OCR runtime could not be started")
        finally:
            self._schedule_idle_stop()
            self._lock.release()

    def close(self) -> None:
        self._closed = True
        child = self._child
        if child is not None:
            # Killed before the lock is taken, so a request in flight sees its
            # pipe close and returns instead of holding shutdown to a deadline.
            try:
                child.process.kill()
            except OSError:
                pass
        if self._lock.acquire(timeout=5):
            try:
                self._stop_child()
            finally:
                self._lock.release()

    def _ensure_child(self) -> tuple[_Child, bool]:
        runtime = read_active_ocr_runtime(self._ai_dir)
        child = self._child
        if child is not None:
            if child.runtime == runtime and child.process.poll() is None:
                return child, False
            self._stop_child()

        v3_root = Path(self._ai_dir) / "v3"
        for _attempt in range(2):
            lock_fd = _acquire_generation_read_lock(v3_root, runtime.generation)
            try:
                # The descriptor was read before the lock was held. Reading it
                # again proves cleanup did not collect this generation between.
                confirmed = read_active_ocr_runtime(self._ai_dir)
                if confirmed != runtime:
                    runtime = confirmed
                    os.close(lock_fd)
                    continue
                process = subprocess.Popen(
                    [runtime.python_path, runtime.entrypoint],
                    cwd=os.path.dirname(runtime.entrypoint),
                    env=_child_env(runtime),
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    bufsize=0,
                    close_fds=True,
                    pass_fds=(lock_fd,),
                )
            except OSError as error:
                os.close(lock_fd)
                raise _invalid(
                    f"Accurate OCR runtime could not be started: {error.strerror or error}"
                ) from None
            except BaseException:
                os.close(lock_fd)
                raise
            assert process.stdin and process.stdout and process.stderr
            self._child = _Child(runtime, process, lock_fd, _StderrTail(process.stderr))
            try:
                os.set_blocking(process.stdin.fileno(), False)
                os.set_blocking(process.stdout.fileno(), False)
            except BaseException:
                self._stop_child()
                raise
            return self._child, True
        raise _invalid("the active OCR runtime changed while it was being locked")

    def _stop_child(self) -> int | None:
        child = self._child
        if child is None:
            return None
        self._child = None
        process = child.process
        if process.poll() is None:
            try:
                process.terminate()
                process.wait(TERMINATION_GRACE_S)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
            except OSError:
                pass
        code = process.poll()
        child.stderr.join()
        tail = child.stderr.tail()
        if code not in (0, None, -15) and tail:
            _warn(f"Accurate OCR runtime exited with code {code}: {tail}")
        for stream in (process.stdin, process.stdout, process.stderr):
            try:
                if stream is not None:
                    stream.close()
            except OSError:
                pass
        try:
            os.close(child.lock_fd)
        except OSError:
            pass
        return code

    def _schedule_idle_stop(self) -> None:
        self._epoch += 1
        idle = idle_timeout_s()
        if self._child is None or idle <= 0 or self._closed:
            return
        timer = threading.Timer(idle, self._idle_stop, args=(self._epoch,))
        timer.daemon = True
        timer.start()
        self._idle_timer = timer

    def _idle_stop(self, epoch: int) -> None:
        if not self._lock.acquire(blocking=False):
            return
        try:
            if epoch == self._epoch:
                self._stop_child()
        finally:
            self._lock.release()

    @staticmethod
    def _write(
        child: _Child, line: bytes, deadline: float, cancelled: Callable[[], bool] | None
    ) -> None:
        assert child.process.stdin is not None
        fd = child.process.stdin.fileno()
        view = memoryview(line)
        with selectors.DefaultSelector() as selector:
            selector.register(fd, selectors.EVENT_WRITE)
            while view:
                if not selector.select(_wait_slice(deadline, cancelled)):
                    continue
                try:
                    written = os.write(fd, view)
                except BlockingIOError:
                    continue
                except OSError:
                    raise _ChildGone() from None
                view = view[written:]

    @staticmethod
    def _read_line(
        child: _Child, deadline: float, cancelled: Callable[[], bool] | None
    ) -> bytes:
        assert child.process.stdout is not None
        fd = child.process.stdout.fileno()
        buffer = bytearray()
        with selectors.DefaultSelector() as selector:
            selector.register(fd, selectors.EVENT_READ)
            while True:
                if not selector.select(_wait_slice(deadline, cancelled)):
                    continue
                try:
                    chunk = os.read(fd, 65536)
                except BlockingIOError:
                    continue
                except OSError:
                    chunk = b""
                if not chunk:
                    if not buffer:
                        raise _ChildGone()
                    raise OcrRuntimeCrashed(
                        "Accurate OCR runtime exited in the middle of a response"
                    )
                newline = chunk.find(b"\n")
                if newline < 0:
                    buffer += chunk
                    if len(buffer) > MAX_STDOUT_BYTES:
                        raise OcrRuntimeCrashed(
                            f"Accurate OCR runtime stdout exceeded {MAX_STDOUT_BYTES} bytes"
                        )
                    continue
                buffer += chunk[:newline]
                if len(buffer) + 1 > MAX_STDOUT_BYTES:
                    raise OcrRuntimeCrashed(
                        f"Accurate OCR runtime stdout exceeded {MAX_STDOUT_BYTES} bytes"
                    )
                if newline + 1 != len(chunk):
                    raise OcrRuntimeCrashed("Accurate OCR runtime returned more than one response")
                return bytes(buffer)


def _bad_request(message: str) -> OcrRequestError:
    return OcrRequestError(400, "malformed_frame", message)


def _is_finite_number(raw: Any) -> bool:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return False
    try:
        return math.isfinite(raw)
    except OverflowError:
        # JSON allows an integer too large for a float.
        return False


def _timeout_s(raw: Any) -> float:
    if raw is None:
        return DEFAULT_TIMEOUT_S
    if not _is_finite_number(raw):
        raise _bad_request("timeoutMs must be a number")
    return min(MAX_TIMEOUT_S, max(MIN_TIMEOUT_S, raw / 1000))


def _effective_max_pages(requested: Any, worker_max: int) -> int | None:
    """The page cap the child enforces: the stricter of the caller's and this host's.

    0 means unlimited on both sides, and an absent value falls to the child's
    own default.
    """
    if requested is not None and (not _is_int(requested) or requested < 0):
        raise _bad_request("settings.maxPages must be a non-negative integer")
    if worker_max <= 0:
        return requested
    if not requested:
        return worker_max
    return min(requested, worker_max)


def plan_request(header: dict[str, Any], slots: Sequence[str], *, max_pages: int) -> OcrRequestPlan:
    """Turn a ``/v1/ocr`` frame header into what the child will be asked to do."""
    script = header.get("script")
    if not isinstance(script, str) or script not in SCRIPTS:
        raise OcrRequestError(400, "script_not_allowed", "Script must be ocr or ocr_pdf")
    raw_settings = header.get("settings", {})
    if not isinstance(raw_settings, dict):
        raise _bad_request("settings must be an object")
    settings = {key: raw_settings[key] for key in SETTING_KEYS if key in raw_settings}
    timeout_s = _timeout_s(header.get("timeoutMs"))

    if script == "ocr":
        if len(slots) != 1 or header.get("input") != slots[0]:
            raise _bad_request("ocr takes exactly one input file")
        return OcrRequestPlan(script, settings, slots[0], (), False, timeout_s)

    raw_pages = header.get("pages")
    if not isinstance(raw_pages, list) or not raw_pages:
        raise _bad_request("ocr_pdf needs a non-empty pages array")
    if max_pages > 0 and len(raw_pages) > max_pages:
        raise OcrRequestError(
            413, "ocr_too_many_pages", f"This worker accepts at most {max_pages} pages per request"
        )
    pages: list[tuple[int, str, int | float | None]] = []
    seen_pages: set[int] = set()
    seen_slots: set[str] = set()
    for entry in raw_pages:
        if not isinstance(entry, dict):
            raise _bad_request("Page entry must be an object")
        page = entry.get("page")
        slot = entry.get("slot")
        dpi = entry.get("dpi")
        if not _is_int(page) or page < 1 or page in seen_pages:
            raise _bad_request("Page numbers must be unique positive integers")
        if not isinstance(slot, str) or slot not in slots or slot in seen_slots:
            raise _bad_request("Each page must name its own uploaded file")
        if dpi is not None and (not _is_finite_number(dpi) or dpi <= 0):
            raise _bad_request("Page dpi must be a positive number")
        seen_pages.add(page)
        seen_slots.add(slot)
        pages.append((page, slot, dpi))
    if len(seen_slots) != len(slots):
        raise _bad_request("Every uploaded file must be a page")

    pdf_output = header.get("pdfOutput", False)
    if not isinstance(pdf_output, bool):
        raise _bad_request("pdfOutput must be a boolean")
    effective_max = _effective_max_pages(settings.get("maxPages"), max_pages)
    if effective_max is not None:
        settings["maxPages"] = effective_max
    return OcrRequestPlan(script, settings, None, tuple(pages), pdf_output, timeout_s)


def check_staged_png(path: str, *, max_pixels: int) -> tuple[int, int]:
    """Refuse a staged input the API would never have sent.

    The API converts every Accurate OCR input to PNG and caps its pixels at
    ingress. A worker reachable by anyone holding the token applies the same
    cap from its own environment, reading only the PNG header to do it.
    """
    with open(path, "rb") as handle:
        head = handle.read(24)
    if len(head) < 24 or head[:8] != PNG_SIGNATURE or head[12:16] != b"IHDR":
        raise OcrRequestError(400, "ocr_input_not_png", "Accurate OCR inputs must be PNG images")
    width, height = struct.unpack(">II", head[16:24])
    if width == 0 or height == 0:
        raise OcrRequestError(400, "ocr_input_not_png", "Accurate OCR input has no pixels")
    if (
        width > MAX_INPUT_SIDE
        or height > MAX_INPUT_SIDE
        or (max_pixels > 0 and width * height > max_pixels)
    ):
        raise OcrRequestError(
            413,
            "ocr_input_too_large",
            f"Accurate OCR input is {width}x{height} pixels, over this worker's limit",
        )
    return width, height


def child_args(plan: OcrRequestPlan, staged: dict[str, str], out_root: str) -> list[str]:
    settings = dict(plan.settings)
    if plan.script == "ocr":
        assert plan.image_slot is not None
        return [staged[plan.image_slot], _compact_json(settings)]
    if plan.pdf_output:
        settings["pdfOutputDir"] = out_root
    pages = []
    for page, slot, dpi in plan.pages:
        entry: dict[str, Any] = {"page": page, "path": staged[slot]}
        if dpi is not None:
            entry["dpi"] = dpi
        pages.append(entry)
    return [_compact_json(pages), _compact_json(settings)]


def _read_pdf_pages(
    plan: OcrRequestPlan, raw_pages: Any, out_root: str
) -> list[tuple[int, bytes]]:
    malformed = OcrRuntimeCrashed("Accurate OCR runtime returned malformed searchable PDF pages")
    if not isinstance(raw_pages, list):
        raise malformed
    planned = {page for page, _, _ in plan.pages}
    real_root = os.path.realpath(out_root)
    seen: set[int] = set()
    total = 0
    pages: list[tuple[int, bytes]] = []
    for entry in raw_pages:
        if not isinstance(entry, dict):
            raise malformed
        page = entry.get("page")
        path = entry.get("path")
        if not _is_int(page) or page not in planned or page in seen or not isinstance(path, str):
            raise malformed
        seen.add(page)
        candidate = os.path.realpath(path)
        try:
            info = os.lstat(candidate)
        except OSError:
            raise malformed from None
        if not candidate.startswith(real_root + os.sep) or not stat.S_ISREG(info.st_mode):
            raise malformed
        total += info.st_size
        if total > MAX_SEARCHABLE_PDF_BYTES:
            raise OcrRuntimeCrashed("Searchable PDF pages exceed the 64 MiB safety limit")
        with open(candidate, "rb") as handle:
            pages.append((page, handle.read(MAX_SEARCHABLE_PDF_BYTES + 1)))
    if sum(len(blob) for _, blob in pages) > MAX_SEARCHABLE_PDF_BYTES:
        raise OcrRuntimeCrashed("Searchable PDF pages exceed the 64 MiB safety limit")
    return pages


def collect_result(
    plan: OcrRequestPlan, result: Any, out_root: str
) -> tuple[bytes, list[tuple[int, bytes]]]:
    """Split a child result into its JSON and the page PDFs it wrote.

    ``pdfPages`` carries paths on this host. They are read here and dropped
    from the JSON, so the caller gets bytes and never a worker path.
    """
    pdf_pages: list[tuple[int, bytes]] = []
    if isinstance(result, dict):
        text = result.get("text")
        if isinstance(text, str) and len(text.encode("utf-8", "replace")) > MAX_OUTPUT_TEXT_BYTES:
            raise OcrRuntimeCrashed(
                f"Accurate OCR output exceeds the {MAX_OUTPUT_TEXT_BYTES} byte safety limit"
            )
        raw_pages = result.pop("pdfPages", None)
        if plan.pdf_output and raw_pages is not None:
            pdf_pages = _read_pdf_pages(plan, raw_pages, out_root)
    return _compact_json(result).encode("utf-8", "replace"), pdf_pages
