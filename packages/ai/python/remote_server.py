"""Remote HTTP server wrapping the AI sidecar dispatcher (issue #189).

Exposes the "ai" dispatcher profile over HTTP using Python's standard library
so heavy ML inference can run on a separate GPU workstation while loaded
models stay cached across requests in-process.

Endpoints:
    GET  /livez            - Minimal unauthenticated liveness check
    GET  /v1/capabilities  - Installed AI bundles, GPU frameworks, memory, and
                             the Accurate OCR runtime when one is active
    POST /v1/run           - Execute an allowed AI script on staged inputs
    POST /v1/ocr           - Run Accurate OCR in this host's own runtime generation
"""

from __future__ import annotations

import argparse
import contextlib
import hmac
import ipaddress
import json
import logging
import os
import select
import signal
import socket
import struct
import sys
import tempfile
import threading
import time
import traceback
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dispatcher  # noqa: E402
import gpu  # noqa: E402
import remote_ocr  # noqa: E402
import session_cache  # noqa: E402
import worker_log  # noqa: E402

BINARY_FRAME_CONTENT_TYPE = "application/x-snapotter-ai-v1"
DEFAULT_PORT = 13590
DEFAULT_MAX_REQUEST_BYTES = 512 * 1024 * 1024
# Requests allowed to wait behind the one Accurate OCR request that runs at a
# time. 0 is unlimited.
DEFAULT_MAX_OCR_QUEUE = remote_ocr.DEFAULT_MAX_QUEUE
MAX_HEADER_BYTES = 1024 * 1024
# How long one read of a request may wait for the client. It also closes a
# kept-alive connection that sits idle, so it has to stay above the 5 seconds
# Node's default HTTP agent, which the API calls through, keeps an idle socket:
# the client must be the one to drop a connection first, or a request could go
# out on one the worker closed.
DEFAULT_READ_TIMEOUT_S = 30.0
# Responses are written in chunks with the socket timeout re-armed for each
# one. That bounds a client that stops reading without cutting off a slow
# reader after a single timeout that covered the whole result.
RESPONSE_WRITE_CHUNK_BYTES = 1024 * 1024
# Bodies up to this size are read before a refusal goes out, so the connection
# can be kept alive. Larger ones get a lingering close after the refusal: the
# worker half-closes its write side, then discards arriving bytes until the
# client has read the answer or these caps run out. Reading a large upload in
# full would hand a refused sender the work the refusal avoids, while closing
# with it unread resets the connection before the client sees the status.
UNREAD_BODY_DRAIN_LIMIT_BYTES = 4 * 1024 * 1024
LINGER_TOTAL_S = 30.0
LINGER_IDLE_S = 5.0
# A request body must keep delivering bytes to earn more read time. Each
# read_timeout_s window allows this many bytes, so a client that drips a byte
# before every timeout runs out of budget, while an honest large upload on a
# slow link keeps going as long as it sustains this average.
MIN_READ_PROGRESS_BYTES = 64 * 1024

# A bundle is advertised unless every script it serves is local-only: those
# bundles are not counted as installed remotely, so the main server never sees a
# remote worker as holding them. upscale_video shares upscale-enhance with the
# remote-served upscale script, so that bundle stays advertised.
_AI_BUNDLE_IDS = frozenset(
    bundle
    for bundle in dispatcher.TOOL_BUNDLE_MAP.values()
    if any(
        script not in dispatcher.AI_LOCAL_ONLY_SCRIPTS
        for script, owner in dispatcher.TOOL_BUNDLE_MAP.items()
        if owner == bundle
    )
)
_EXEC_LOCK = threading.Lock()

# What this server advertises and runs: the AI scripts minus the local-only ones
# (upscale_video works on a directory of frames the wire format cannot carry).
_REMOTE_ALLOWED_SCRIPTS = dispatcher.AI_ALLOWED_SCRIPTS - dispatcher.AI_LOCAL_ONLY_SCRIPTS

# Threads running a captured tool, plus threads they start while it runs. The
# capture swaps fd 2 and sys.stderr process-wide, so writers off this set must
# be routed to the worker's own log instead.
_CAPTURE_OWNERS_LOCK = threading.Lock()
_CAPTURE_OWNED_THREADS: set[threading.Thread] = set()
_ORIGINAL_THREAD_START = threading.Thread.start

# A GPU probe imports native libraries that can write straight to fd 2, so it
# must not overlap a capture. The probe holds this lock, and a capture takes it
# only long enough to set the active flag; /v1/capabilities serves the last
# result while a capture is active.
_GPU_STATUS_LOCK = threading.RLock()
_GPU_CAPTURE_ACTIVE = False
_LAST_GPU_STATUS: tuple[bool, dict[str, bool]] | None = None

# Literal allowlists ensure neither script names nor staged file extensions carry
# request-derived taint into filesystem paths.
_CANONICAL_AI_SCRIPTS: tuple[str, ...] = (
    "alt_text",
    "colorize",
    "detect_faces",
    "enhance_faces",
    "face_landmarks",
    "gif_remove_bg",
    "inpaint",
    "inpaint_hq",
    "noise_removal",
    "outpaint",
    "red_eye_removal",
    "remove_bg",
    "restore",
    "transcribe",
    "upscale",
)

_ALLOWED_STAGE_EXTENSIONS: tuple[str, ...] = (
    ".aac",
    ".avi",
    ".bin",
    ".bmp",
    ".flac",
    ".gif",
    ".heic",
    ".heif",
    ".jpeg",
    ".jpg",
    ".json",
    ".m4a",
    ".mkv",
    ".mov",
    ".mp3",
    ".mp4",
    ".ogg",
    ".opus",
    ".pdf",
    ".png",
    ".svg",
    ".tif",
    ".tiff",
    ".txt",
    ".wav",
    ".webm",
    ".webp",
)


def _canonical_extension(filename: str) -> str:
    _, raw_ext = os.path.splitext(filename)
    lowered = raw_ext.lower()
    for allowed_ext in _ALLOWED_STAGE_EXTENSIONS:
        if lowered == allowed_ext:
            return allowed_ext
    return ""


class RemoteProtocolError(Exception):
    """Client error mapped to an HTTP 4xx JSON response."""

    def __init__(self, status: int, code: str, message: str, **extra: Any) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.extra = extra


def is_loopback_host(host: str) -> bool:
    cleaned = (host or "").strip().lower()
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    if cleaned == "localhost":
        return True
    try:
        return ipaddress.ip_address(cleaned).is_loopback
    except ValueError:
        return False


def sanitize_filename(name: Any) -> str:
    """Validate that a wire filename is a plain basename with no traversal."""
    if not isinstance(name, str) or not name or len(name) > 255:
        raise RemoteProtocolError(400, "invalid_filename", "Filename must be a non-empty basename")
    if name in (".", "..") or "/" in name or "\\" in name or "\x00" in name:
        raise RemoteProtocolError(
            400, "invalid_filename", "Filename must not contain path separators or traversal"
        )
    if os.path.isabs(name) or os.path.basename(name) != name:
        raise RemoteProtocolError(400, "invalid_filename", "Filename must be a plain basename")
    if any(ord(ch) < 32 for ch in name):
        raise RemoteProtocolError(
            400, "invalid_filename", "Filename must not contain control characters"
        )
    return name


def _ensure_within_directory(base_dir: str, candidate_path: str) -> str:
    real_base = os.path.realpath(base_dir)
    real_candidate = os.path.realpath(candidate_path)
    if not real_candidate.startswith(real_base + os.sep):
        raise RemoteProtocolError(
            400, "invalid_filename", "Resolved file path escaped the staging directory"
        )
    return real_candidate


def _read_installed_ai_bundles(installed_path: str) -> dict[str, dict[str, Any]]:
    try:
        with open(installed_path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return {}
    if not isinstance(data, dict):
        return {}
    raw_bundles = data.get("bundles")
    if not isinstance(raw_bundles, dict):
        return {}
    result: dict[str, dict[str, Any]] = {}
    for bundle_id, meta in raw_bundles.items():
        if bundle_id not in _AI_BUNDLE_IDS:
            continue
        entry: dict[str, Any] = {}
        if isinstance(meta, dict):
            if isinstance(meta.get("version"), str):
                entry["version"] = meta["version"]
            if isinstance(meta.get("models"), list):
                entry["models"] = [m for m in meta["models"] if isinstance(m, str)]
        result[bundle_id] = entry
    return result


def _probe_host_memory() -> dict[str, int | None]:
    total_bytes: int | None = None
    avail_bytes: int | None = None

    try:
        with open("/proc/meminfo", encoding="utf-8") as f:
            for line in f:
                parts = line.split()
                if len(parts) >= 2 and parts[0] == "MemTotal:":
                    total_bytes = int(parts[1]) * 1024
                elif len(parts) >= 2 and parts[0] == "MemAvailable:":
                    avail_bytes = int(parts[1]) * 1024
    except (OSError, ValueError):
        pass

    if total_bytes is None:
        try:
            page_size = os.sysconf("SC_PAGE_SIZE")
            phys_pages = os.sysconf("SC_PHYS_PAGES")
            if isinstance(page_size, int) and isinstance(phys_pages, int) and page_size > 0 and phys_pages > 0:
                total_bytes = page_size * phys_pages
        except (AttributeError, OSError, ValueError):
            pass

    try:
        with open("/sys/fs/cgroup/memory.max", encoding="utf-8") as f:
            raw_max = f.read().strip()
        if raw_max and raw_max != "max":
            cg_max = int(raw_max)
            if 0 < cg_max < (1 << 60):
                if total_bytes is None or cg_max < total_bytes:
                    total_bytes = cg_max
                try:
                    with open("/sys/fs/cgroup/memory.current", encoding="utf-8") as cf:
                        cg_cur = int(cf.read().strip())
                    cg_avail = max(0, cg_max - max(0, cg_cur))
                    if avail_bytes is None or cg_avail < avail_bytes:
                        avail_bytes = cg_avail
                except (OSError, ValueError):
                    pass
    except (OSError, ValueError):
        pass

    if avail_bytes is None and total_bytes is not None:
        avail_bytes = total_bytes

    return {"totalBytes": total_bytes, "availableBytes": avail_bytes}


def _warn(message: str) -> None:
    worker_log.write(json.dumps({"warning": f"[remote_server] {message}"}) + "\n")


def _probe_gpu_status() -> tuple[bool, dict[str, bool]]:
    global _LAST_GPU_STATUS
    with _GPU_STATUS_LOCK:
        gpu_avail = False
        frameworks = {"torch": False, "onnx": False, "ctranslate2": False}
        try:
            gpu_avail = bool(gpu.gpu_available())
            probed = gpu.gpu_frameworks_available()
            if isinstance(probed, dict):
                frameworks = {
                    "torch": bool(probed.get("torch")),
                    "onnx": bool(probed.get("onnx")),
                    "ctranslate2": bool(probed.get("ctranslate2")),
                }
        except Exception as exc:
            _warn(f"GPU detection failed: {exc}")
        _LAST_GPU_STATUS = (gpu_avail, dict(frameworks))
        return gpu_avail, frameworks


def _gpu_status_for_capabilities() -> tuple[bool, dict[str, bool]]:
    with _GPU_STATUS_LOCK:
        if _GPU_CAPTURE_ACTIVE:
            if _LAST_GPU_STATUS is None:
                return False, {"torch": False, "onnx": False, "ctranslate2": False}
            gpu_avail, frameworks = _LAST_GPU_STATUS
            return gpu_avail, dict(frameworks)
        return _probe_gpu_status()


def _is_capture_owned_thread(thread: threading.Thread | None) -> bool:
    if thread is None:
        return False
    with _CAPTURE_OWNERS_LOCK:
        return thread in _CAPTURE_OWNED_THREADS


def _start_thread_inheriting_capture(self: threading.Thread, *args: Any, **kwargs: Any) -> None:
    """Mark threads started by a tool as part of the tool's capture."""
    with _CAPTURE_OWNERS_LOCK:
        parent_owned = threading.current_thread() in _CAPTURE_OWNED_THREADS
        if parent_owned:
            _CAPTURE_OWNED_THREADS.add(self)
    try:
        _ORIGINAL_THREAD_START(self, *args, **kwargs)
    except BaseException:
        if parent_owned:
            with _CAPTURE_OWNERS_LOCK:
                _CAPTURE_OWNED_THREADS.discard(self)
        raise


def _route_warning(
    message: Any,
    category: type[Warning],
    filename: str,
    lineno: int,
    file: Any = None,
    line: str | None = None,
) -> None:
    """Send warnings from threads outside the tool to the worker log."""
    target = sys.stderr if file is None else file
    if target is None:
        return
    text = warnings.formatwarning(message, category, filename, lineno, line)
    try:
        if target is sys.stderr and not _is_capture_owned_thread(threading.current_thread()):
            worker_log.write(text)
            return
        target.write(text)
    except OSError:
        pass


class _WorkerLastResort(logging.Handler):
    """logging.lastResort that keeps non-tool records off the capture pipe."""

    def __init__(self) -> None:
        super().__init__(logging.WARNING)

    def emit(self, record: logging.LogRecord) -> None:
        try:
            text = self.format(record) + "\n"
        except Exception:
            return
        if _is_capture_owned_thread(threading.current_thread()):
            stream = sys.stderr
            if stream is None:
                return
            try:
                stream.write(text)
                stream.flush()
            except Exception:
                pass
            return
        try:
            worker_log.write(text)
        except Exception:
            pass


def _install_runtime_hooks() -> None:
    warnings.showwarning = _route_warning
    logging.lastResort = _WorkerLastResort()
    threading.excepthook = _log_thread_exception
    threading.Thread.start = _start_thread_inheriting_capture


@contextlib.contextmanager
def _stderr_capture_owner() -> Any:
    global _GPU_CAPTURE_ACTIVE
    with _CAPTURE_OWNERS_LOCK:
        _CAPTURE_OWNED_THREADS.clear()
        _CAPTURE_OWNED_THREADS.add(threading.current_thread())
    with _GPU_STATUS_LOCK:
        _GPU_CAPTURE_ACTIVE = True
    try:
        yield
    finally:
        with _GPU_STATUS_LOCK:
            _GPU_CAPTURE_ACTIVE = False
        with _CAPTURE_OWNERS_LOCK:
            _CAPTURE_OWNED_THREADS.clear()


def _run_ai_script_capturing_stderr(
    script_name: str,
    args: list[str],
    installed_path: str,
    otel_headers: dict[str, str] | None = None,
) -> tuple[str, str, int]:
    """Run an AI dispatcher script under the process-wide execution lock."""
    with _EXEC_LOCK, _stderr_capture_owner():
        read_fd, write_fd = os.pipe()
        real_stderr_fd = os.dup(2)
        old_sys_stderr = sys.stderr
        os.dup2(write_fd, 2)
        os.close(write_fd)
        sys.stderr = os.fdopen(2, "w", closefd=False)

        captured_err: list[str] = []

        def _drain_stderr() -> None:
            with os.fdopen(read_fd, "rb") as reader:
                while True:
                    chunk = reader.read(8192)
                    if not chunk:
                        break
                    try:
                        os.write(real_stderr_fd, chunk)
                    except OSError:
                        pass
                    captured_err.append(chunk.decode("utf-8", errors="replace"))

        drain_thread = threading.Thread(target=_drain_stderr, daemon=True)
        drain_thread.start()

        prev_allowed = dispatcher.ALLOWED_SCRIPTS
        prev_installed_path = dispatcher.INSTALLED_PATH
        stdout_output = ""
        exit_code = 1
        try:
            dispatcher.ALLOWED_SCRIPTS = set(_REMOTE_ALLOWED_SCRIPTS)
            dispatcher.INSTALLED_PATH = installed_path

            otel_ctx = None
            if otel_headers and dispatcher._tracer:
                try:
                    from opentelemetry.trace.propagation.tracecontext import (
                        TraceContextTextMapPropagator,
                    )

                    otel_ctx = TraceContextTextMapPropagator().extract(carrier=otel_headers)
                except Exception:
                    otel_ctx = None

            if otel_ctx and dispatcher._tracer:
                from opentelemetry import context as otel_context
                from opentelemetry.trace import StatusCode

                token = otel_context.attach(otel_ctx)
                span = dispatcher._tracer.start_span(f"sidecar.{script_name}", context=otel_ctx)
                try:
                    stdout_output, exit_code = dispatcher._run_script_main(script_name, args)
                    if exit_code != 0:
                        span.set_status(StatusCode.ERROR, f"exit code {exit_code}")
                except Exception as exc:
                    span.set_status(StatusCode.ERROR, str(exc))
                    span.record_exception(exc)
                    raise
                finally:
                    span.end()
                    otel_context.detach(token)
                    if dispatcher._tracer_provider:
                        try:
                            dispatcher._tracer_provider.force_flush()
                        except Exception:
                            pass
            else:
                stdout_output, exit_code = dispatcher._run_script_main(script_name, args)
        except Exception as exc:
            stdout_output = json.dumps(
                {"success": False, "error": str(exc).strip() or type(exc).__name__}
            )
            exit_code = 1
        finally:
            dispatcher.ALLOWED_SCRIPTS = prev_allowed
            dispatcher.INSTALLED_PATH = prev_installed_path
            try:
                sys.stderr.flush()
            except OSError:
                pass
            os.dup2(real_stderr_fd, 2)
            os.close(real_stderr_fd)
            sys.stderr = old_sys_stderr
            drain_thread.join(timeout=10)
            dispatcher._cleanup_after_request()

        return stdout_output, "".join(captured_err).strip(), exit_code


class RemoteAiHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        *,
        expected_token: str,
        max_request_bytes: int,
        installed_path: str,
        read_timeout_s: float = DEFAULT_READ_TIMEOUT_S,
        max_ocr_queue: int = DEFAULT_MAX_OCR_QUEUE,
    ) -> None:
        host = server_address[0]
        if ":" in host and not host.startswith("["):
            self.address_family = socket.AF_INET6
        self.expected_token = expected_token
        self.max_request_bytes = max_request_bytes
        self.installed_path = installed_path
        self.read_timeout_s = read_timeout_s
        # installed.json sits at the top of the AI data dir, beside v3/.
        self.ocr_worker = remote_ocr.OcrWorker(
            os.path.dirname(os.path.abspath(installed_path)), max_queue=max_ocr_queue
        )
        super().__init__(server_address, handler_cls)

    def server_close(self) -> None:
        super().server_close()
        self.ocr_worker.close()

    def handle_error(self, request: Any, client_address: Any) -> None:
        # The base class traceback goes to sys.stderr, which is a running
        # tool's capture pipe while one is held. Keep it on the worker log.
        worker_log.write(
            f"Exception occurred during processing of request from {client_address}\n"
            + traceback.format_exc()
        )


def _socket_readable(sock: socket.socket, timeout_s: float = 0.0) -> bool:
    # select() refuses any descriptor numbered 1024 or above, which a worker
    # holding many connections reaches on its own; poll() has no such limit.
    if hasattr(select, "poll"):
        poller = select.poll()
        poller.register(sock, select.POLLIN)
        timeout_ms = max(1, int(timeout_s * 1000)) if timeout_s > 0 else 0
        return bool(poller.poll(timeout_ms))
    readable, _, _ = select.select([sock], [], [], timeout_s)
    return bool(readable)


class _HeadReadDeadline:
    """Wall-clock deadline for reading one request line and its headers.

    The stdlib reads the head line by line with no deadline hook, and a
    per-read timeout resets on every byte. When the deadline fires, shutting
    the socket down wakes the blocked read. Each request gets its own state
    object so a timer that fires late cannot touch the next request on a
    kept-alive connection.
    """

    def __init__(self, connection: socket.socket, timeout_s: float) -> None:
        self._connection = connection
        self._timeout_s = timeout_s
        self._lock = threading.Lock()
        self._active = True
        self._fired = False
        self._timer: threading.Timer | None = None

    def start(self) -> None:
        timer = threading.Timer(self._timeout_s, self._on_deadline)
        timer.daemon = True
        self._timer = timer
        timer.start()

    def cancel(self) -> bool:
        with self._lock:
            self._active = False
            fired = self._fired
            timer = self._timer
        if timer is not None:
            timer.cancel()
        return fired

    def _on_deadline(self) -> None:
        with self._lock:
            if not self._active:
                return
            self._fired = True
            try:
                # Wakes a read blocked in the stdlib and stops any error page
                # from being written for a request the client never finished.
                self._connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


class _BodyReadBudget:
    """Wall-clock budget for reading a request body or draining one.

    A socket timeout is per read, so a client that drips bytes before each
    timeout can hold a handler thread forever. Every read_timeout_s window
    grants MIN_READ_PROGRESS_BYTES of body, and bytes received grant the next
    window. A steady upload keeps going; a drip runs out of time.
    """

    def __init__(self, connection: socket.socket, timeout_s: float) -> None:
        self._connection = connection
        self._timeout_s = timeout_s
        self._deadline = time.monotonic() + timeout_s
        self._progress = 0

    def arm(self) -> None:
        remaining_s = self._deadline - time.monotonic()
        if remaining_s <= 0:
            raise TimeoutError("request body read deadline exceeded")
        self._connection.settimeout(remaining_s)

    def record(self, count: int) -> None:
        self._progress += count
        while self._progress >= MIN_READ_PROGRESS_BYTES:
            self._progress -= MIN_READ_PROGRESS_BYTES
            # Restart the window from now rather than banking the unused time,
            # so a fast burst followed by silence still times out after one
            # read_timeout_s.
            self._deadline = time.monotonic() + self._timeout_s


def _read_exact(
    rfile: Any, count: int, *, budget: _BodyReadBudget | None = None
) -> bytes:
    chunks: list[bytes] = []
    remaining = count
    # read1 returns after one raw read instead of looping inside the buffered
    # reader until the whole count arrives, so the budget is checked between
    # every recv a slow client feeds us.
    read_chunk = getattr(rfile, "read1", None) or rfile.read
    while remaining > 0:
        if budget is not None:
            budget.arm()
        piece = read_chunk(min(remaining, 65536))
        if not piece:
            raise RemoteProtocolError(400, "truncated_body", "Request body ended prematurely")
        if budget is not None:
            budget.record(len(piece))
        chunks.append(piece)
        remaining -= len(piece)
    return b"".join(chunks)


def _validate_script_name(script_name: Any) -> str:
    if not isinstance(script_name, str) or not dispatcher._SCRIPT_NAME_RE.match(script_name):
        raise RemoteProtocolError(
            400,
            "invalid_script_name",
            f"Script name contains invalid characters: {script_name!r}",
            success=False,
        )
    if script_name in dispatcher.AI_LOCAL_ONLY_SCRIPTS:
        raise RemoteProtocolError(
            400,
            "script_local_only",
            f"Script '{script_name}' runs only on the host that owns the files and is not served remotely",
            success=False,
        )
    for canonical in _CANONICAL_AI_SCRIPTS:
        if script_name == canonical and canonical in _REMOTE_ALLOWED_SCRIPTS:
            return canonical
    raise RemoteProtocolError(
        400,
        "script_not_allowed",
        f"Script '{script_name}' is not in the allowed AI scripts list",
        success=False,
    )


class RemoteAiRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Suppress default per-request stderr access log spam (including headers/paths);
        # structured errors and warnings go through the worker's private log instead.
        return

    @property
    def _ai_server(self) -> RemoteAiHTTPServer:
        return self.server  # type: ignore[return-value]

    def handle_one_request(self) -> None:
        # Armed here and not once per connection, because a request that
        # reaches its work phase turns the timeout off and a kept-alive
        # connection needs it back. The base class hangs up when the request
        # line or the headers time out; _read_body answers for a body.
        self.connection.settimeout(self._ai_server.read_timeout_s)
        self._linger_remaining = 0
        self._abandoned_write = False
        self._request_body_budget: _BodyReadBudget | None = None
        # A per-read timeout resets on every byte, so a client dripping its
        # request line or headers would never hit it. The watchdog bounds the
        # whole head phase and is canceled once parse_request returns.
        self._head_deadline = _HeadReadDeadline(
            self.connection, self._ai_server.read_timeout_s
        )
        self._head_deadline.start()
        try:
            super().handle_one_request()
        except (ConnectionError, TimeoutError):
            # The client hung up or stopped reading partway through. Nobody is
            # left to answer.
            self.close_connection = True
            return
        finally:
            self._cancel_head_deadline()
        pending = self._linger_remaining
        self._linger_remaining = 0
        if pending:
            self._linger_close(pending)

    def _cancel_head_deadline(self) -> bool:
        deadline = getattr(self, "_head_deadline", None)
        if deadline is None:
            return False
        return deadline.cancel()

    def parse_request(self) -> bool:
        parsed = super().parse_request()
        if self._cancel_head_deadline():
            # A partial head at EOF can still parse as a request; drop it
            # instead of dispatching to do_GET or do_POST.
            self.close_connection = True
            return False
        return parsed

    def _linger_close(self, remaining: int) -> None:
        try:
            self.wfile.flush()
        except OSError:
            return
        try:
            # Half-close so the client can read the refusal and sees EOF after
            # it instead of a reset while it is still writing the body.
            self.connection.shutdown(socket.SHUT_WR)
        except OSError:
            return
        total_deadline = time.monotonic() + LINGER_TOTAL_S
        idle_deadline = time.monotonic() + LINGER_IDLE_S
        while remaining > 0:
            wait_s = min(total_deadline, idle_deadline) - time.monotonic()
            if wait_s <= 0:
                break
            if not _socket_readable(self.connection, wait_s):
                break
            try:
                piece = self.connection.recv(min(remaining, 65536))
            except OSError:
                break
            if not piece:
                break
            remaining -= len(piece)
            idle_deadline = time.monotonic() + LINGER_IDLE_S

    def _stop_read_timeout(self) -> None:
        # The work holds the socket silent for minutes, so keep the read
        # timeout off while it runs. The response writers arm a per-chunk
        # timeout of their own so a client that stops reading is still dropped.
        self._cancel_head_deadline()
        self._request_body_budget = None
        self.connection.settimeout(None)

    def _write_chunked(self, data: bytes) -> bool:
        timeout_s = self._ai_server.read_timeout_s
        for offset in range(0, len(data), RESPONSE_WRITE_CHUNK_BYTES):
            try:
                self.connection.settimeout(timeout_s)
                self.wfile.write(data[offset : offset + RESPONSE_WRITE_CHUNK_BYTES])
            except TimeoutError:
                self._abandon_timed_out_write()
                return False
        return True

    def _abandon_timed_out_write(self) -> None:
        self.close_connection = True
        # A client that is not reading the answer will not read a lingering
        # refusal either, so do not hold the thread to drain its upload.
        self._abandoned_write = True
        self._linger_remaining = 0

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        try:
            self.connection.settimeout(self._ai_server.read_timeout_s)
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            if self.close_connection:
                # Told up front, the client's connection pool drops the socket
                # instead of sending its next request into one being closed.
                self.send_header("Connection", "close")
            self.end_headers()
        except TimeoutError:
            self._abandon_timed_out_write()
            return
        self._write_chunked(raw)

    def _send_binary_frame(self, header_obj: dict[str, Any], blobs: list[bytes]) -> None:
        header_bytes = json.dumps(header_obj).encode("utf-8")
        total_len = 4 + len(header_bytes) + sum(len(b) for b in blobs)
        try:
            self.connection.settimeout(self._ai_server.read_timeout_s)
            self.send_response(200)
            self.send_header("Content-Type", BINARY_FRAME_CONTENT_TYPE)
            self.send_header("Content-Length", str(total_len))
            self.end_headers()
        except TimeoutError:
            self._abandon_timed_out_write()
            return
        if not self._write_chunked(struct.pack(">I", len(header_bytes))):
            return
        if not self._write_chunked(header_bytes):
            return
        for blob in blobs:
            if not self._write_chunked(blob):
                return

    def _require_auth(self, *, unread_body: int = 0) -> bool:
        expected = self._ai_server.expected_token
        if not expected:
            return True
        auth_header = self.headers.get("Authorization", "")
        scheme, _, presented = auth_header.partition(" ")
        if (
            scheme == "Bearer"
            and presented
            and hmac.compare_digest(presented.encode("utf-8"), expected.encode("utf-8"))
        ):
            return True
        if unread_body > UNREAD_BODY_DRAIN_LIMIT_BYTES:
            # The answer closes this connection; saying so up front keeps the
            # client from writing on into a socket that is about to close.
            self.close_connection = True
        self._send_json(
            401, {"error": "unauthorized", "message": "Missing or invalid Bearer token"}
        )
        return False

    def _drain_unread_body(self, remaining: int, *, whole: bool = False) -> None:
        # Drain small unread payloads so HTTP clients on Windows/macOS always
        # read our 4xx JSON response instead of seeing a TCP reset on write.
        # A failure on the worker's own side reads the upload to its end
        # whatever its size: that client passed the token and the size limit,
        # and a reset would look to it like the worker had gone away.
        # A refusal leaves a large upload to the bounded lingering close after
        # the answer is written.
        if remaining <= 0 or getattr(self, "_abandoned_write", False):
            return
        if not whole and remaining > UNREAD_BODY_DRAIN_LIMIT_BYTES:
            self.close_connection = True
            self._linger_remaining = remaining
            return
        try:
            budget = self._body_budget()
            read_chunk = getattr(self.rfile, "read1", None) or self.rfile.read
            while remaining > 0:
                budget.arm()
                piece = read_chunk(min(remaining, 65536))
                if not piece:
                    break
                budget.record(len(piece))
                remaining -= len(piece)
        except Exception:
            pass
        if remaining > 0:
            self.close_connection = True

    def _body_budget(self) -> _BodyReadBudget:
        budget = getattr(self, "_request_body_budget", None)
        if budget is None:
            budget = _BodyReadBudget(self.connection, self._ai_server.read_timeout_s)
            self._request_body_budget = budget
        return budget

    def _read_body(self, count: int) -> bytes:
        try:
            data = _read_exact(self.rfile, count, budget=self._body_budget())
        except TimeoutError as exc:
            # The stream refuses every read after one that timed out, so the
            # connection cannot carry another request.
            self.close_connection = True
            raise RemoteProtocolError(
                408, "request_timeout", "Timed out waiting for the request body"
            ) from exc
        self._body_bytes_read += len(data)
        return data

    def _read_frame_header(self, content_length: int) -> tuple[dict[str, Any], int]:
        if content_length < 4:
            raise RemoteProtocolError(400, "malformed_frame", "Frame shorter than header prefix")
        (header_len,) = struct.unpack(">I", self._read_body(4))
        if header_len <= 0 or header_len > MAX_HEADER_BYTES or 4 + header_len > content_length:
            raise RemoteProtocolError(400, "malformed_frame", "Invalid frame header length")

        header_raw = self._read_body(header_len)
        try:
            header = json.loads(header_raw.decode("utf-8"))
        except (ValueError, RecursionError) as exc:
            # ValueError covers bad UTF-8, bad JSON and an integer literal past
            # the interpreter's digit limit; deep nesting raises RecursionError.
            raise RemoteProtocolError(400, "malformed_frame", "Invalid frame JSON") from exc

        if not isinstance(header, dict):
            raise RemoteProtocolError(400, "malformed_frame", "Frame header must be an object")
        return header, header_len

    def _parse_file_specs(
        self, raw_files: list[Any], header_len: int, content_length: int
    ) -> list[tuple[str, str, int]]:
        file_specs: list[tuple[str, str, int]] = []
        seen_slots: set[str] = set()
        expected_blob_bytes = 0
        for entry in raw_files:
            if not isinstance(entry, dict):
                raise RemoteProtocolError(400, "malformed_frame", "File entry must be an object")
            slot = entry.get("slot")
            if not isinstance(slot, str) or not dispatcher._SCRIPT_NAME_RE.match(slot):
                raise RemoteProtocolError(400, "malformed_frame", "Invalid file slot identifier")
            if slot in seen_slots:
                raise RemoteProtocolError(400, "malformed_frame", f"Duplicate file slot: {slot}")
            seen_slots.add(slot)
            fname = sanitize_filename(entry.get("filename"))
            size = entry.get("size")
            if not isinstance(size, int) or size < 0:
                raise RemoteProtocolError(400, "malformed_frame", "Invalid file byte size")
            expected_blob_bytes += size
            file_specs.append((slot, fname, size))

        if 4 + header_len + expected_blob_bytes != content_length:
            raise RemoteProtocolError(
                400, "malformed_frame", "Frame file sizes do not match Content-Length"
            )
        return file_specs

    def _stage_file(self, dest_path: str, size: int) -> None:
        remaining = size
        with open(dest_path, "wb") as out_f:
            while remaining > 0:
                chunk = self._read_body(min(remaining, 65536))
                out_f.write(chunk)
                remaining -= len(chunk)

    def _client_gone(self) -> bool:
        # The request body is fully read by the time OCR runs, so a readable
        # socket that yields nothing means the peer closed it. Bytes of a
        # pipelined next request are peeked at and left alone.
        try:
            if not _socket_readable(self.connection):
                return False
            return self.connection.recv(1, socket.MSG_PEEK) == b""
        except (OSError, ValueError):
            return True

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/livez":
            self._send_json(200, {"status": "ok"})
            return

        if path == "/v1/capabilities":
            if not self._require_auth():
                return
            bundles = _read_installed_ai_bundles(self._ai_server.installed_path)
            gpu_avail, gpu_frameworks = _gpu_status_for_capabilities()
            self._send_json(
                200,
                {
                    "protocolVersion": 1,
                    "profile": "ai",
                    "bundles": bundles,
                    "installedBundles": sorted(bundles.keys()),
                    "allowedScripts": sorted(_REMOTE_ALLOWED_SCRIPTS),
                    "gpu": gpu_avail,
                    "gpuFrameworks": gpu_frameworks,
                    "memory": _probe_host_memory(),
                    "ocrRuntime": self._ai_server.ocr_worker.capability(),
                },
            )
            return

        self._send_json(404, {"error": "not_found", "message": "Unknown endpoint"})

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        raw_len = self.headers.get("Content-Length")
        content_length = 0
        if raw_len is not None:
            try:
                content_length = int(raw_len)
            except ValueError:
                content_length = -1

        if path not in ("/v1/run", "/v1/ocr"):
            if content_length < 0 or self.headers.get("Transfer-Encoding") is not None:
                self.close_connection = True
            elif content_length > 0:
                self._drain_unread_body(content_length)
            self._send_json(404, {"error": "not_found", "message": "Unknown endpoint"})
            return

        if not self._require_auth(unread_body=max(0, content_length)):
            self._drain_unread_body(max(0, content_length))
            return

        if raw_len is None or content_length < 0:
            self.close_connection = True
            self._send_json(
                400, {"error": "invalid_content_length", "message": "Valid Content-Length required"}
            )
            return

        if content_length > self._ai_server.max_request_bytes:
            self._drain_unread_body(content_length)
            self._send_json(
                413,
                {
                    "error": "payload_too_large",
                    "message": f"Request exceeds {self._ai_server.max_request_bytes} byte limit",
                },
            )
            return

        content_type = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if content_type != BINARY_FRAME_CONTENT_TYPE:
            self._drain_unread_body(content_length)
            self._send_json(
                415,
                {
                    "error": "unsupported_media_type",
                    "message": f"Expected Content-Type {BINARY_FRAME_CONTENT_TYPE}",
                },
            )
            return

        self._body_bytes_read = 0
        if path == "/v1/ocr":
            self._handle_ocr(content_length)
            return

        responding = False
        try:
            header, header_len = self._read_frame_header(content_length)

            script_name = _validate_script_name(header.get("script"))

            raw_args = header.get("args")
            raw_files = header.get("files", [])
            if not isinstance(raw_args, list) or not isinstance(raw_files, list):
                raise RemoteProtocolError(400, "malformed_frame", "args and files must be arrays")

            file_specs = self._parse_file_specs(raw_files, header_len, content_length)
            seen_slots = {slot for slot, _, _ in file_specs}

            # Validate all arg descriptors BEFORE staging any files to disk.
            validated_args: list[dict[str, Any]] = []
            output_slots: list[tuple[str, str]] = []
            for item in raw_args:
                if not isinstance(item, dict):
                    raise RemoteProtocolError(400, "malformed_frame", "Arg entry must be an object")
                kind = item.get("kind")
                if kind == "literal":
                    val = item.get("value")
                    if not isinstance(val, str):
                        raise RemoteProtocolError(
                            400, "malformed_frame", "Literal arg value must be a string"
                        )
                    validated_args.append({"kind": "literal", "value": val})
                elif kind == "input":
                    slot = item.get("slot")
                    fname = sanitize_filename(item.get("filename"))
                    if not isinstance(slot, str) or slot not in seen_slots:
                        raise RemoteProtocolError(
                            400, "malformed_frame", f"Input arg references unknown slot: {slot!r}"
                        )
                    validated_args.append({"kind": "input", "slot": slot, "filename": fname})
                elif kind == "output":
                    slot = item.get("slot")
                    fname = sanitize_filename(item.get("filename"))
                    if not isinstance(slot, str) or not dispatcher._SCRIPT_NAME_RE.match(slot):
                        raise RemoteProtocolError(400, "malformed_frame", "Invalid output slot")
                    output_slots.append((slot, fname))
                    validated_args.append({"kind": "output", "slot": slot, "filename": fname})
                elif kind == "json_with_inputs":
                    obj = item.get("object")
                    rewrites = item.get("inputFields", {})
                    if not isinstance(obj, dict) or not isinstance(rewrites, dict):
                        raise RemoteProtocolError(
                            400, "malformed_frame", "Invalid json_with_inputs descriptor"
                        )
                    for field_name, slot in rewrites.items():
                        if not isinstance(field_name, str) or not isinstance(slot, str) or slot not in seen_slots:
                            raise RemoteProtocolError(
                                400, "malformed_frame", "json_with_inputs references unknown slot"
                            )
                    validated_args.append(
                        {"kind": "json_with_inputs", "object": dict(obj), "inputFields": rewrites}
                    )
                else:
                    raise RemoteProtocolError(400, "malformed_frame", f"Unknown arg kind: {kind!r}")

            with tempfile.TemporaryDirectory(prefix="snapotter-remote-ai-") as temp_root:
                in_root = os.path.join(temp_root, "in")
                out_root = os.path.join(temp_root, "out")
                os.makedirs(in_root, mode=0o700, exist_ok=True)
                os.makedirs(out_root, mode=0o700, exist_ok=True)

                staged_inputs: dict[str, str] = {}
                for idx, (slot, fname, size) in enumerate(file_specs):
                    safe_ext = _canonical_extension(fname)
                    dest_path = _ensure_within_directory(
                        in_root, os.path.join(in_root, f"input_{idx}{safe_ext}")
                    )
                    self._stage_file(dest_path, size)
                    staged_inputs[slot] = dest_path

                script_args: list[str] = []
                out_stem_map: dict[str, str] = {}
                out_idx = 0
                primary_out_slot = output_slots[0][0] if output_slots else "out_0"
                for arg_item in validated_args:
                    kind = arg_item["kind"]
                    if kind == "literal":
                        script_args.append(arg_item["value"])
                    elif kind == "input":
                        script_args.append(staged_inputs[arg_item["slot"]])
                    elif kind == "output":
                        safe_out_ext = _canonical_extension(arg_item["filename"])
                        stage_stem = f"output_{out_idx}"
                        out_idx += 1
                        out_stem_map[stage_stem] = os.path.splitext(arg_item["filename"])[0]
                        out_path = _ensure_within_directory(
                            out_root, os.path.join(out_root, f"{stage_stem}{safe_out_ext}")
                        )
                        script_args.append(out_path)
                    elif kind == "json_with_inputs":
                        patched = dict(arg_item["object"])
                        for field_name, slot in arg_item["inputFields"].items():
                            patched[field_name] = staged_inputs[slot]
                        script_args.append(json.dumps(patched))

                otel_headers: dict[str, str] = {}
                if self.headers.get("traceparent"):
                    otel_headers["traceparent"] = self.headers["traceparent"]
                if self.headers.get("tracestate"):
                    otel_headers["tracestate"] = self.headers["tracestate"]

                self._stop_read_timeout()
                stdout_str, stderr_str, exit_code = _run_ai_script_capturing_stderr(
                    script_name,
                    script_args,
                    self._ai_server.installed_path,
                    otel_headers or None,
                )

                outputs_meta: list[dict[str, Any]] = []
                output_blobs: list[bytes] = []
                real_out_root = os.path.realpath(out_root)
                for generated_name in sorted(os.listdir(real_out_root)):
                    candidate = os.path.realpath(os.path.join(real_out_root, generated_name))
                    if not candidate.startswith(real_out_root + os.sep):
                        continue
                    if os.path.islink(candidate) or not os.path.isfile(candidate):
                        continue
                    with open(candidate, "rb") as f:
                        blob = f.read()
                    gen_stem, gen_ext = os.path.splitext(generated_name)
                    logical_stem = out_stem_map.get(gen_stem, gen_stem)
                    wire_filename = sanitize_filename(f"{logical_stem}{gen_ext}")
                    outputs_meta.append(
                        {
                            "slot": primary_out_slot,
                            "filename": wire_filename,
                            "size": len(blob),
                        }
                    )
                    output_blobs.append(blob)

            # Temp directory is already cleaned up before response bytes leave the server.
            responding = True
            self._send_binary_frame(
                {
                    "stdout": stdout_str,
                    "stderr": stderr_str,
                    "exitCode": exit_code,
                    "outputs": outputs_meta,
                },
                output_blobs,
            )
        except RemoteProtocolError as err:
            self._drain_unread_body(max(0, content_length - self._body_bytes_read))
            self._send_json(
                err.status,
                {"error": err.code, "message": err.message, **err.extra},
            )
        except Exception as err:
            if responding or isinstance(err, ConnectionError):
                raise
            # A full disk while staging, or a bug, would otherwise drop the
            # connection with no status, and the API reads that as the whole
            # worker being unreachable.
            _warn(f"/v1/run failed: {type(err).__name__}: {err}")
            self._drain_unread_body(content_length - self._body_bytes_read, whole=True)
            self._send_json(
                500,
                {"error": "run_internal", "message": "The request failed on the worker"},
            )

    def _handle_ocr(self, content_length: int) -> None:
        worker = self._ai_server.ocr_worker
        if not worker.admit():
            self.close_connection = True
            self._send_json(
                503,
                {
                    "error": "ocr_busy",
                    "message": "The worker's Accurate OCR queue is full",
                },
            )
            # The refusal goes out before the upload is read, so a full queue
            # does not wait on the body. Discard what is left only after that,
            # keep the socket open until the client can read the answer instead
            # of losing it to a TCP reset, and cap large uploads with the
            # bounded lingering close rather than reading to Content-Length.
            self._drain_unread_body(content_length)
            return
        try:
            self._serve_ocr(worker, content_length)
        finally:
            worker.release()

    def _serve_ocr(self, worker: remote_ocr.OcrWorker, content_length: int) -> None:
        responding = False
        try:
            header, header_len = self._read_frame_header(content_length)
            raw_files = header.get("files", [])
            if not isinstance(raw_files, list):
                raise RemoteProtocolError(400, "malformed_frame", "files must be an array")
            file_specs = self._parse_file_specs(raw_files, header_len, content_length)

            # The same two limits the API enforces at ingress, read from this
            # host's own environment: a worker is reachable by anything that
            # holds its token, not only by an API that already checked.
            plan = remote_ocr.plan_request(
                header,
                [slot for slot, _, _ in file_specs],
                max_pages=dispatcher._env_non_negative_int(
                    "MAX_OCR_PDF_PAGES", remote_ocr.DEFAULT_MAX_PDF_PAGES
                ),
            )
            max_pixels = dispatcher._env_non_negative_int(
                "MAX_OCR_INPUT_PIXELS", remote_ocr.DEFAULT_MAX_INPUT_PIXELS
            )
            worker.ensure_available()

            with tempfile.TemporaryDirectory(prefix="snapotter-remote-ocr-") as temp_root:
                in_root = os.path.join(temp_root, "in")
                out_root = os.path.join(temp_root, "out")
                os.makedirs(in_root, mode=0o700, exist_ok=True)
                os.makedirs(out_root, mode=0o700, exist_ok=True)

                staged_inputs: dict[str, str] = {}
                for idx, (slot, _fname, size) in enumerate(file_specs):
                    dest_path = os.path.join(in_root, f"input_{idx}.png")
                    self._stage_file(dest_path, size)
                    staged_inputs[slot] = dest_path
                for dest_path in staged_inputs.values():
                    remote_ocr.check_staged_png(dest_path, max_pixels=max_pixels)

                self._stop_read_timeout()
                run = worker.run(
                    plan.script,
                    remote_ocr.child_args(plan, staged_inputs, out_root),
                    timeout_s=plan.timeout_s,
                    cancelled=self._client_gone,
                )
                frame_header: dict[str, Any] = {
                    "ok": run.envelope["ok"],
                    "runtime": remote_ocr.runtime_summary(run.runtime),
                }
                blobs: list[bytes] = []
                if run.envelope["ok"]:
                    result_json, pdf_pages = remote_ocr.collect_result(
                        plan, run.envelope["result"], out_root
                    )
                    frame_header["resultSize"] = len(result_json)
                    frame_header["pdfPages"] = [
                        {"page": page, "size": len(blob)} for page, blob in pdf_pages
                    ]
                    blobs = [result_json, *(blob for _, blob in pdf_pages)]
                else:
                    frame_header["error"] = {
                        "code": run.envelope["error"]["code"],
                        "message": run.envelope["error"]["message"],
                    }

            # Temp directory is already cleaned up before response bytes leave the server.
            responding = True
            self._send_binary_frame(frame_header, blobs)
        except (RemoteProtocolError, remote_ocr.OcrRequestError) as err:
            self._drain_unread_body(max(0, content_length - self._body_bytes_read))
            self._send_json(err.status, {"error": err.code, "message": err.message})
        except remote_ocr.OcrRuntimeUnavailable as err:
            # The caller only learns the reason token, so the detail (a file
            # that no longer matches its pin, a held generation lock) goes here.
            remote_ocr._warn(f"Accurate OCR request refused ({err.reason}): {err.detail}")
            self._drain_unread_body(max(0, content_length - self._body_bytes_read))
            self._send_json(
                409,
                {
                    "error": "ocr_runtime_unavailable",
                    "reason": err.reason,
                    "message": "Accurate OCR runtime is not available on this worker",
                },
            )
        except remote_ocr.OcrRuntimeTimeout:
            remote_ocr._warn("Accurate OCR request did not finish before its deadline")
            self._send_json(
                504,
                {
                    "error": "ocr_runtime_timeout",
                    "message": "Accurate OCR did not finish before the request deadline",
                },
            )
        except remote_ocr.OcrRuntimeCrashed as err:
            remote_ocr._warn(f"Accurate OCR request failed: {err}")
            self._send_json(500, {"error": "ocr_runtime_crashed", "message": str(err)[:400]})
        except remote_ocr.OcrRuntimeCanceled:
            self.close_connection = True
        except Exception as err:
            if responding or isinstance(err, ConnectionError):
                raise
            # A full disk while staging, or a bug, would otherwise drop the
            # connection with no status, and the API reads that as the whole
            # worker being unreachable.
            remote_ocr._warn(f"Accurate OCR request failed: {type(err).__name__}: {err}")
            self._drain_unread_body(content_length - self._body_bytes_read, whole=True)
            self._send_json(
                500,
                {"error": "ocr_internal", "message": "Accurate OCR request failed on the worker"},
            )


def create_remote_server(
    host: str = "127.0.0.1",
    port: int = DEFAULT_PORT,
    token: str | None = None,
    max_request_bytes: int | None = None,
    installed_path: str | None = None,
    read_timeout_s: float = DEFAULT_READ_TIMEOUT_S,
    max_ocr_queue: int | None = None,
) -> RemoteAiHTTPServer:
    cleaned_token = (token if token is not None else os.environ.get("AI_REMOTE_TOKEN", "")).strip()
    if not is_loopback_host(host) and not cleaned_token:
        raise ValueError(
            "AI_REMOTE_TOKEN must be set when binding remote_server to a non-loopback address"
        )
    max_bytes = (
        max_request_bytes
        if max_request_bytes is not None
        else dispatcher._env_non_negative_int("AI_REMOTE_MAX_REQUEST_BYTES", DEFAULT_MAX_REQUEST_BYTES)
    )
    if max_bytes <= 0:
        max_bytes = DEFAULT_MAX_REQUEST_BYTES
    max_queue = (
        max_ocr_queue
        if max_ocr_queue is not None and max_ocr_queue >= 0
        else dispatcher._env_non_negative_int(
            "AI_REMOTE_MAX_OCR_QUEUE", DEFAULT_MAX_OCR_QUEUE
        )
    )

    resolved_installed = installed_path or os.path.join(
        os.environ.get("DATA_DIR", "/data"), "ai", "installed.json"
    )
    models_dir = os.path.join(os.environ.get("DATA_DIR", "/data"), "ai", "models")
    if os.path.isdir(models_dir):
        os.environ.setdefault("U2NET_HOME", os.path.join(models_dir, "rembg"))

    global _LAST_GPU_STATUS
    with _GPU_STATUS_LOCK:
        _LAST_GPU_STATUS = None

    return RemoteAiHTTPServer(
        (host, port),
        RemoteAiRequestHandler,
        expected_token=cleaned_token,
        max_request_bytes=max_bytes,
        installed_path=resolved_installed,
        read_timeout_s=read_timeout_s,
        max_ocr_queue=max_queue,
    )


def _log_thread_exception(args: threading.ExceptHookArgs) -> None:
    """Route an uncaught thread exception by whether the thread is the tool's.

    The default hook prints to sys.stderr, which is a running tool's capture
    pipe. A crash in the OCR warmup or another worker request must stay on the
    worker's own log, while a thread the running tool started belongs to that
    tool's stderr.
    """
    if args.exc_type is SystemExit:
        return
    thread = args.thread if args.thread is not None else threading.current_thread()
    if _is_capture_owned_thread(thread):
        threading.__excepthook__(args)
        return
    name = args.thread.name if args.thread is not None else "unknown"
    trace = traceback.format_exception(args.exc_type, args.exc_value, args.exc_traceback)
    worker_log.write(f"Exception in thread {name}:\n" + "".join(trace))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SnapOtter remote AI sidecar server")
    parser.add_argument(
        "--host",
        default=os.environ.get("AI_REMOTE_HOST", "127.0.0.1"),
        help="Bind address (default: AI_REMOTE_HOST or 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("AI_REMOTE_PORT", str(DEFAULT_PORT))),
        help=f"Bind port (default: AI_REMOTE_PORT or {DEFAULT_PORT})",
    )
    parsed = parser.parse_args(argv)

    _install_runtime_hooks()
    session_cache.start_idle_reaper()
    dispatcher._init_tracing()
    server = create_remote_server(host=parsed.host, port=parsed.port)
    bound_host, bound_port = server.server_address[:2]
    gpu_avail, gpu_frameworks = _probe_gpu_status()
    # Validating the OCR runtime hashes its models once; do it before a client asks.
    threading.Thread(target=server.ocr_worker.capability, name="ocr-warmup", daemon=True).start()

    worker_log.write(
        json.dumps(
            {
                "ready": True,
                "host": bound_host,
                "port": bound_port,
                "gpu": gpu_avail,
                "gpuFrameworks": gpu_frameworks,
            }
        )
        + "\n"
    )

    def _handle_stop(_signum: int, _frame: Any) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)

    try:
        server.serve_forever()
    finally:
        server.server_close()
        if dispatcher._tracer_provider:
            try:
                dispatcher._tracer_provider.shutdown()
            except Exception:
                pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
