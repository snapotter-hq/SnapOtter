"""
Persistent Python sidecar dispatcher.

Runs as a long-lived process. Reads JSON requests from stdin (one per line),
dispatches to the appropriate AI handler, writes JSON responses to stdout.
Progress emissions continue via stderr (unchanged from the standalone scripts).

Request format:  {"id": "uuid", "script": "remove_bg", "args": [...]}
Response format: {"id": "uuid", "stdout": "...", "exitCode": 0}

Pre-imports heavy libraries at startup to eliminate cold-start latency.

Security boundary
-----------------
Scripts run in the dispatcher process space via dynamic module loading (exec()).
There is NO process-level isolation between scripts. The security boundary is the
ALLOWED_SCRIPTS allowlist below -- only filenames present in that set can be
loaded and executed. The allowlist is validated against a strict regex that
forbids path separators, dots (except the .py suffix added internally), and
non-alphanumeric characters other than underscores.
"""
import _thread
import re
import sys
import json
import gc
import io
import os
import tempfile
import threading
import traceback

import session_cache
from sidecar_errors import build_error_envelope


# ── Optional OpenTelemetry tracing (enterprise only) ─────────────
_tracer = None
_tracer_provider = None

def _init_tracing():
    """Initialize OTel tracing if OTEL_EXPORTER_OTLP_ENDPOINT is set."""
    global _tracer, _tracer_provider
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
    if not endpoint:
        return
    try:
        from opentelemetry import trace as otel_trace
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.sdk.resources import Resource

        resource = Resource.create({"service.name": "snapotter-sidecar"})
        _tracer_provider = TracerProvider(resource=resource)
        _tracer_provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
        otel_trace.set_tracer_provider(_tracer_provider)
        _tracer = otel_trace.get_tracer("snapotter-sidecar")
    except ImportError:
        pass


# ── Script allowlist ───────────────────────────────────────────────────
# Only these script names (without .py) may be dispatched. This is the
# primary security gate -- no path traversal, no arbitrary file execution.
ALLOWED_SCRIPTS = {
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
    "stem_separation",
    "transcribe",
    "upscale",
    "upscale_video",
}

AI_ALLOWED_SCRIPTS = frozenset(ALLOWED_SCRIPTS)

# Scripts that never go to a remote AI worker, whose wire format carries one
# input and one output file: upscale_video works on a directory of frames and
# stem_separation writes several stems. bridge.ts mirrors this set.
AI_LOCAL_ONLY_SCRIPTS = frozenset({"stem_separation", "upscale_video"})

# Strict pattern: lowercase alphanumeric and underscores only.
# No path separators, no dots, no spaces, no special characters.
_SCRIPT_NAME_RE = re.compile(r"^[a-z0-9_]+$")

# ── Dispatcher profiles ───────────────────────────────────────────────
# The "ai" profile (default) uses ALLOWED_SCRIPTS for the full AI tool set
# and pre-imports heavy ML libraries. The "docs" profile replaces the
# allowlist with a lean set of document-processing scripts and skips all
# heavy AI imports so the instance starts fast.

DISPATCHER_PROFILE = os.environ.get("DISPATCHER_PROFILE", "ai")

DOCS_SCRIPTS = {
    "doc_pagecount",
    "doc_health",
    "doc_flatten",
    "doc_form",
    "doc_redact",
    "doc_text",
    "doc_markdown",
    "doc_tables",
    "doc_to_word",
    "doc_metadata",
    "doc_html_pdf",
    "doc_sign",
    "doc_annotate",
    "doc_scrub_meta",
    "doc_extract_images",
    "doc_unlock_office",
    "font_convert",
    "doc_editor_inspect",
    "doc_editor_apply",
    "doc_editor_sign",
    "doc_editor_sigs",
    "doc_editor_ocr",
}

if DISPATCHER_PROFILE == "docs":
    ALLOWED_SCRIPTS = DOCS_SCRIPTS


INSTALLED_PATH = os.path.join(os.environ.get("DATA_DIR", "/data"), "ai", "installed.json")
MODELS_DIR = os.path.join(os.environ.get("DATA_DIR", "/data"), "ai", "models")

TOOL_BUNDLE_MAP = {
    "alt_text": "blip-image-captioning",
    "remove_bg": "background-removal",
    "gif_remove_bg": "background-removal",
    "detect_faces": "face-detection",
    "face_landmarks": "face-detection",
    "red_eye_removal": "face-detection",
    "inpaint": "object-eraser-colorize",
    "inpaint_hq": "inpaint-hq",
    "outpaint": "object-eraser-colorize",
    "colorize": "object-eraser-colorize",
    "upscale": "upscale-enhance",
    "upscale_video": "upscale-enhance",
    "enhance_faces": "upscale-enhance",
    "noise_removal": "upscale-enhance",
    "restore": "photo-restoration",
    "transcribe": "transcription",
    "stem_separation": "stem-separation",
}


def _get_installed_bundles():
    try:
        with open(INSTALLED_PATH, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return set()
    if isinstance(data, dict) and isinstance(data.get("bundles"), dict):
        return set(data["bundles"].keys())
    return set()


def emit_progress(percent, stage):
    """Emit structured progress to stderr."""
    print(json.dumps({"progress": percent, "stage": stage}), file=sys.stderr, flush=True)


# ── AI profile environment setup ────────────────────────────────────
# Heavy ML frameworks (torch, torchvision, mediapipe, rembg, PIL, numpy) are
# imported lazily by each script on first use so a dispatcher running one tool
# does not hold every installed framework in memory (#2707).

available_modules = {}

if DISPATCHER_PROFILE == "ai" and os.path.isdir(MODELS_DIR):
    # Point rembg at the bundled model directory if it exists.
    os.environ.setdefault("U2NET_HOME", os.path.join(MODELS_DIR, "rembg"))


# ── Script handlers ─────────────────────────────────────────────────
# Each handler sets sys.argv and calls the script's main() function,
# capturing stdout. The scripts remain unchanged.


# Scripts that load their ONNX sessions through session_cache.
_SESSION_CACHE_SCRIPTS = frozenset(
    {"colorize", "gif_remove_bg", "inpaint", "outpaint", "remove_bg", "restore", "upscale_video"}
)

CANCEL_POLL_INTERVAL_S = 0.05
_CANCEL_FILE_RE = re.compile(
    r"^snapotter-ai-cancel-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.flag$"
)


def _is_valid_cancel_file(path):
    """Only accept the bridge's own sentinel in the process temp directory."""
    if not isinstance(path, str) or not path:
        return False
    if not _CANCEL_FILE_RE.fullmatch(os.path.basename(path)):
        return False
    return os.path.realpath(os.path.dirname(path)) == os.path.realpath(tempfile.gettempdir())


def _watch_cancel_file(cancel_file, stop_event, active_guard, script_active):
    """Turn a cancel sentinel into KeyboardInterrupt on the main thread.

    Dispatched scripts run one at a time in the main thread, so a background
    watcher lets a user cancel stop the current script at its next Python
    boundary (for example a frame or tile) without killing the shared process.
    The lock keeps an interrupt from landing after the script finished and
    while the request's cleanup is restoring fds.
    """
    while not stop_event.is_set():
        if os.path.exists(cancel_file):
            try:
                os.remove(cancel_file)
            except OSError:
                pass
            with active_guard:
                if script_active[0]:
                    _thread.interrupt_main()
            return
        if stop_event.wait(CANCEL_POLL_INTERVAL_S):
            return


def _run_script_main(script_name, args, cancel_file=None):
    """
    Import and run a script's main() function, capturing its stdout output.

    Since some scripts (like remove_bg.py) manipulate file descriptors directly
    (os.dup2), we use a pipe at the fd level rather than StringIO.

    A drain thread reads the pipe concurrently to prevent deadlock when
    scripts produce more than 64 KB of stdout (e.g. ONNX runtime logging).
    """
    import threading

    # ── Security gate: validate script name against allowlist ──
    if not _SCRIPT_NAME_RE.match(script_name):
        return (json.dumps({
            "success": False,
            "error": "invalid_script_name",
            "message": f"Script name contains invalid characters: {script_name!r}"
        }), 1)

    if script_name not in ALLOWED_SCRIPTS:
        return (json.dumps({
            "success": False,
            "error": "script_not_allowed",
            "message": f"Script '{script_name}' is not in the allowed scripts list"
        }), 1)

    script_dir = os.path.dirname(os.path.abspath(__file__))

    # ── Feature gate: reject scripts whose bundle is not installed ──
    bundle_id = TOOL_BUNDLE_MAP.get(script_name)
    if bundle_id:
        installed = _get_installed_bundles()
        if bundle_id not in installed:
            return (json.dumps({
                "success": False,
                "error": "feature_not_installed",
                "feature": bundle_id,
                "message": f"Feature bundle '{bundle_id}' is not installed"
            }), 1)

    # Save original state
    old_argv = sys.argv

    # Create a pipe to capture stdout at the fd level
    read_fd, write_fd = os.pipe()

    # Save the real stdout fd
    real_stdout_fd = os.dup(1)

    # Redirect fd 1 to our pipe's write end
    os.dup2(write_fd, 1)
    os.close(write_fd)
    # Keep a handle to the capture pipe so a cancel can point fd 1 back at it
    # even when the script redirected stdout and never restored it.
    capture_stdout_fd = os.dup(1)

    # ── Isolate the request stream ──
    # Scripts run in this process and may start helpers of their own. Anything
    # reading fd 0 would take the next request line out of the pipe, or block
    # on it waiting for one, and the request loop below would then wait forever
    # for input that a script already consumed (#5800). Point stdin at the null
    # device for the run so every reader sees EOF instead. The text wrapper is
    # swapped too: its buffer can hold request bytes the loop read ahead.
    saved_stdin_fd = os.dup(0)
    devnull_fd = os.open(os.devnull, os.O_RDONLY)
    os.dup2(devnull_fd, 0)
    os.close(devnull_fd)
    old_sys_stdin = sys.stdin
    isolated_stdin = open(os.devnull, "r")
    sys.stdin = isolated_stdin

    # Also redirect sys.stdout to the same fd
    old_sys_stdout = sys.stdout
    sys.stdout = os.fdopen(1, "w", closefd=False)

    # Drain the pipe in a background thread so the pipe buffer never fills.
    captured_chunks = []

    def _drain():
        with os.fdopen(read_fd, "r") as f:
            while True:
                chunk = f.read(8192)
                if not chunk:
                    break
                captured_chunks.append(chunk)

    drain_thread = threading.Thread(target=_drain, daemon=True)
    drain_thread.start()

    watcher_stop = threading.Event()
    cancel_guard = threading.Lock()
    script_active = [False]
    watcher = None

    def deactivate_script():
        with cancel_guard:
            script_active[0] = False

    exit_code = 0
    if script_name not in _SESSION_CACHE_SCRIPTS:
        # Cached sessions hold up to 40% of VRAM; another GPU tool gets the
        # card to itself instead of competing with models it never asked for.
        session_cache.evict_all(f"running {script_name}")
    session_cache.request_started()
    try:
        if isinstance(cancel_file, str) and cancel_file:
            if os.path.exists(cancel_file):
                try:
                    os.remove(cancel_file)
                except OSError:
                    pass
                raise KeyboardInterrupt
            script_active[0] = True
            watcher = threading.Thread(
                target=_watch_cancel_file,
                args=(cancel_file, watcher_stop, cancel_guard, script_active),
                daemon=True,
            )
            watcher.start()
        sys.argv = ["script.py"] + args

        # Load and run the script (resolve and verify containment in script_dir)
        real_script_dir = os.path.realpath(script_dir)
        script_path = os.path.realpath(os.path.join(real_script_dir, script_name + ".py"))
        if not script_path.startswith(real_script_dir + os.sep):
            raise ValueError(f"Script path escaped dispatcher directory: {script_name!r}")

        module_globals = {"__name__": "__main__", "__file__": script_path}

        with open(script_path) as f:
            code = compile(f.read(), script_path, "exec")

        # Run the compiled script in its own namespace
        exec(code, module_globals)  # noqa: S102 - trusted internal scripts only
        deactivate_script()

    except SystemExit as e:
        deactivate_script()
        exit_code = e.code if isinstance(e.code, int) else 1
    except KeyboardInterrupt:
        deactivate_script()
        # Scripts like remove_bg.py redirect fd 1 to stderr and only restore it
        # on their normal exit path. Point fd 1 back at the response pipe before
        # writing the canceled envelope so the dispatcher does not read an empty
        # stdout and count the cancel as a script failure.
        try:
            sys.stdout.flush()
        except Exception:
            pass
        os.dup2(capture_stdout_fd, 1)
        sys.stdout = os.fdopen(1, "w", closefd=False)
        # A leading newline keeps any partial script output on its own line so
        # the failure classifier still sees the canceled envelope as the last
        # line and does not count the cancel as a script failure.
        sys.stdout.write(
            "\n" + json.dumps({"success": False, "error": "canceled"}) + "\n"
        )
        sys.stdout.flush()
        exit_code = 1
    except Exception as e:
        deactivate_script()
        # Log full traceback to stderr for local diagnostics (unchanged).
        traceback.print_exc(file=sys.stderr)
        info = build_error_envelope(e)
        # Keep `error` as the redacted string for back-compatible consumers;
        # add `errorInfo` (type + our frames) for the structured Sentry path.
        sys.stdout.write(
            json.dumps({"success": False, "error": info["message"], "errorInfo": info}) + "\n"
        )
        sys.stdout.flush()
        exit_code = 1
    finally:
        deactivate_script()
        watcher_stop.set()
        if watcher is not None:
            watcher.join(timeout=1)
        session_cache.request_finished()

        # Flush before restoring
        sys.stdout.flush()

        # Restore stdout fd (closes the pipe write end, unblocking the drain thread)
        os.dup2(real_stdout_fd, 1)
        os.close(real_stdout_fd)
        os.close(capture_stdout_fd)

        # Restore sys.stdout
        sys.stdout = old_sys_stdout

        # Restore sys.argv
        sys.argv = old_argv

        # Restore the request stream last, once the script's output is flushed:
        # a script that reads stdin during its final write still sees the null
        # device, and fd 0 points back at the request pipe for the next line.
        sys.stdin = old_sys_stdin
        os.dup2(saved_stdin_fd, 0)
        os.close(saved_stdin_fd)
        isolated_stdin.close()

    drain_thread.join(timeout=10)
    captured = "".join(captured_chunks)

    return captured.strip(), exit_code


# ── Main loop ───────────────────────────────────────────────────────


def _env_non_negative_int(name, default):
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        val = int(float(raw))
        return val if val >= 0 else default
    except (ValueError, OverflowError):
        return default


MAX_REQUESTS = _env_non_negative_int("DISPATCHER_MAX_REQUESTS", 50)
MAX_CONSECUTIVE_FAILURES = _env_non_negative_int("DISPATCHER_MAX_CONSECUTIVE_FAILURES", 3)

_CUDA_POISON_RE = re.compile(
    r"cuda\s+(?:failure|error|driver)|cudaerror|cudnn_status|"
    r"cublas_status_(?:not_initialized|internal_error|execution_failed)|"
    r"device-side\s+assert|illegal\s+memory\s+access|unspecified\s+launch\s+failure",
    re.IGNORECASE,
)

# Every ONNX Runtime error carries one of these wrappers, including an arena
# allocation failure, which leaves the CUDA context usable: the failed
# session's memory comes back once it is dropped. So the wrapper alone only
# counts as poison when the error isn't an allocation failure; the specific
# CUDA signatures above count whatever else the output says (#4744).
_ORT_WRAPPER_RE = re.compile(r"ort_runtime_exception|onnxruntimeerror", re.IGNORECASE)
_ALLOC_FAILURE_RE = re.compile(r"failed to allocate memory|out of memory", re.IGNORECASE)

_PRE_EXEC_GATE_ERRORS = frozenset(
    {"invalid_script_name", "script_not_allowed", "feature_not_installed"}
)


def _extract_failure_detail(stdout_output, exit_code):
    """Return (outcome, detail) where outcome is 'failed', 'succeeded', or 'ignored'."""
    text = (stdout_output or "").strip()
    if text:
        for candidate in (text, text.splitlines()[-1].strip()):
            if not candidate.startswith("{"):
                continue
            try:
                parsed = json.loads(candidate)
            except (json.JSONDecodeError, ValueError):
                continue
            if isinstance(parsed, dict):
                err_val = parsed.get("error")
                if err_val == "canceled" or err_val in _PRE_EXEC_GATE_ERRORS:
                    return "ignored", ""
                err_str = str(err_val or "").strip()
                info = parsed.get("errorInfo")
                info_type = (
                    str(info.get("type") or "").strip() if isinstance(info, dict) else ""
                )
                detail = f"{info_type}: {err_str}".strip(": ") or text
                if (
                    exit_code != 0
                    or parsed.get("success") is False
                    or (bool(err_str) and parsed.get("success") is not True)
                ):
                    return "failed", detail
                return "succeeded", ""
    if exit_code != 0:
        return "failed", text
    return "succeeded", ""


def _is_cuda_poison_error(detail):
    """Whether an error string indicates a poisoned CUDA or ONNX Runtime context."""
    detail = detail or ""
    if _CUDA_POISON_RE.search(detail):
        return True
    return bool(_ORT_WRAPPER_RE.search(detail)) and not _ALLOC_FAILURE_RE.search(detail)


def _should_recycle_after_request(
    stdout_output,
    exit_code,
    consecutive_failures,
    request_count,
    max_requests=None,
    max_consecutive_failures=None,
):
    """Return (consecutive_failures, recycle_reason) after a request completes."""
    if max_requests is None:
        max_requests = MAX_REQUESTS
    if max_consecutive_failures is None:
        max_consecutive_failures = MAX_CONSECUTIVE_FAILURES

    outcome, detail = _extract_failure_detail(stdout_output, exit_code)
    if outcome == "failed":
        consecutive_failures += 1
        if _is_cuda_poison_error(detail):
            return consecutive_failures, "cuda_error"
        if max_consecutive_failures > 0 and consecutive_failures >= max_consecutive_failures:
            return consecutive_failures, "consecutive_failures"
    elif outcome == "succeeded":
        consecutive_failures = 0

    if max_requests > 0 and request_count >= max_requests:
        return consecutive_failures, "max_requests"
    return consecutive_failures, None


def _cleanup_after_request():
    """Free unreferenced objects and GPU memory after each request."""
    gc.collect()
    # Only empty CUDA cache if torch was already loaded by a script (#2707).
    torch = sys.modules.get("torch")
    if torch is None:
        return
    try:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception as e:
        print(json.dumps({"warning": f"[dispatcher] GPU cache cleanup failed: {e}"}), file=sys.stderr, flush=True)


def main():
    os.environ[session_cache.DISPATCHER_ENV] = "1"
    # Signal readiness with GPU status
    gpu = False
    gpu_frameworks = {"torch": False, "onnx": False, "ctranslate2": False}
    try:
        from gpu import gpu_available, gpu_frameworks_available
        gpu = gpu_available()
        gpu_frameworks = gpu_frameworks_available()
    except Exception as e:
        print(json.dumps({"warning": f"[dispatcher] GPU detection failed: {e}"}), file=sys.stderr, flush=True)
    print(
        json.dumps({"ready": True, "gpu": gpu, "gpuFrameworks": gpu_frameworks}),
        file=sys.stderr,
        flush=True,
    )
    print(f"[dispatcher] Ready. GPU: {gpu}. Max requests: {MAX_REQUESTS}. Modules: {list(available_modules.keys())}", file=sys.stderr, flush=True)

    session_cache.start_idle_reaper()
    _init_tracing()

    request_count = 0
    consecutive_failures = 0

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue

        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            continue

        request_id = request.get("id", "unknown")
        script_name = request.get("script", "")
        args = request.get("args", [])
        cancel_file = request.pop("_cancelFile", None)
        if not _is_valid_cancel_file(cancel_file):
            cancel_file = None

        otel_data = request.pop("_otel", None)
        otel_ctx = None
        if otel_data and _tracer:
            from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
            from opentelemetry import context as otel_context
            propagator = TraceContextTextMapPropagator()
            otel_ctx = propagator.extract(carrier=otel_data)

        try:
            if otel_ctx and _tracer:
                from opentelemetry import trace as otel_trace
                from opentelemetry.trace import StatusCode
                from opentelemetry import context as otel_context
                token = otel_context.attach(otel_ctx)
                span = _tracer.start_span(f"sidecar.{script_name}", context=otel_ctx)
                try:
                    if cancel_file is not None:
                        stdout_output, exit_code = _run_script_main(
                            script_name, args, cancel_file
                        )
                    else:
                        stdout_output, exit_code = _run_script_main(script_name, args)
                    if exit_code != 0:
                        span.set_status(StatusCode.ERROR, f"exit code {exit_code}")
                except Exception as exc:
                    span.set_status(StatusCode.ERROR, str(exc))
                    span.record_exception(exc)
                    raise
                finally:
                    span.end()
                    otel_context.detach(token)
                    try:
                        _tracer_provider.force_flush()
                    except Exception:
                        pass
            else:
                if cancel_file is not None:
                    stdout_output, exit_code = _run_script_main(script_name, args, cancel_file)
                else:
                    stdout_output, exit_code = _run_script_main(script_name, args)
            response = {
                "id": request_id,
                "stdout": stdout_output,
                "exitCode": exit_code,
            }
        except KeyboardInterrupt:
            response = {
                "id": request_id,
                "stdout": json.dumps({"success": False, "error": "canceled"}),
                "exitCode": 1,
            }
        except Exception as e:
            response = {
                "id": request_id,
                "stdout": json.dumps({"success": False, "error": str(e).strip() or type(e).__name__}),
                "exitCode": 1,
            }

        # Write response as a single JSON line to stdout
        sys.stdout.write(json.dumps(response) + "\n")
        sys.stdout.flush()

        request_count += 1
        consecutive_failures, recycle_reason = _should_recycle_after_request(
            response.get("stdout", ""),
            response.get("exitCode", 1),
            consecutive_failures,
            request_count,
        )

        if recycle_reason == "cuda_error":
            print(
                "[dispatcher] CUDA/ORT runtime failure detected, shutting down for restart",
                file=sys.stderr,
                flush=True,
            )
            break
        if recycle_reason == "consecutive_failures":
            print(
                f"[dispatcher] Reached consecutive script failure limit ({MAX_CONSECUTIVE_FAILURES}), shutting down for restart",
                file=sys.stderr,
                flush=True,
            )
            break
        if recycle_reason == "max_requests":
            print(f"[dispatcher] Reached max requests ({MAX_REQUESTS}), shutting down for restart",
                  file=sys.stderr, flush=True)
            break

        _cleanup_after_request()

    if _tracer_provider:
        try:
            _tracer_provider.shutdown()
        except Exception:
            pass


if __name__ == "__main__":
    main()
