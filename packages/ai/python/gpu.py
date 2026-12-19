"""Runtime GPU/CUDA detection utility."""
import errno
import functools
import json
import os
import subprocess
import sys
import threading

import worker_log


_OOM_MARKERS = (
    "out of memory",
    "not enough memory",
    "can't allocate memory",
    "cannot allocate memory",
    "[errno 12]",
    "unable to allocate",
    "failed to allocate",
    "cudaerrormemoryallocation",
    "cublas_status_alloc_failed",
    "bad_alloc",
    "memoryerror",
)
_HOST_OOM_MARKERS = (
    "not enough memory",
    "can't allocate memory",
    "cannot allocate memory",
    "[errno 12]",
    "unable to allocate",
    "bad_alloc",
    "memoryerror",
)
_MODEL_LOAD_ERROR_MARKERS = (
    "invalidprotobuf",
    "invalid_protobuf",
    "protobuf parsing failed",
    "invalidgraph",
    "invalid_graph",
    "no_suchfile",
    "nosuchfile",
    "file doesn't exist",
    "modelproto does not have a graph",
    "checksum",
    "hash of downloaded file",
    "does not match the known hash",
    "snapotter_allow_model_download",
)


def _is_oom(err):
    if isinstance(err, MemoryError):
        return True
    if isinstance(err, OSError) and err.errno == errno.ENOMEM:
        return True
    m = str(err).lower()
    return any(s in m for s in _OOM_MARKERS)


def _is_host_oom(err):
    if isinstance(err, MemoryError):
        return True
    if isinstance(err, OSError) and err.errno == errno.ENOMEM:
        return True
    m = str(err).lower()
    if any(s in m for s in _HOST_OOM_MARKERS):
        return True
    return "defaultcpuallocator" in m and _is_oom(err)


def _is_model_load_error(err):
    if isinstance(err, EOFError):
        return True
    if isinstance(err, OSError):
        return err.errno != errno.ENOMEM
    m = f"{type(err).__name__} {err}".lower()
    return any(s in m for s in _MODEL_LOAD_ERROR_MARKERS)


def emit_info(msg):
    """Emit an informational JSON message to stderr for the bridge to capture."""
    print(json.dumps({"info": msg}), file=sys.stderr, flush=True)


# True on a thread while it probes for the readiness payload, which no tool
# asked for.
_readiness_probe = threading.local()


def _log(line):
    """Write a probe diagnostic to the process's own log.

    Not sys.stderr: the remote worker points that at a running tool's capture
    pipe, and it probes for /v1/capabilities while another request's tool
    holds it.
    """
    worker_log.write(line + "\n")


def _nvidia_smi_gpu_name():
    """Return GPU name from nvidia-smi, or None if unavailable."""
    try:
        result = subprocess.run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
            capture_output=True, text=True, timeout=5,
        )
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        pass
    return None


def _cuda_driver_usable():
    """True if the NVIDIA CUDA driver actually initializes on this host.

    This is what torch and onnxruntime do internally to bind CUDA: map libcuda
    (the driver library a container receives when launched with GPU access) and
    call cuInit(0), which succeeds only when a real, usable driver is present.
    Unlike nvidia-smi, it does not depend on the CLI binary being on PATH, so a
    GPU exposed with only the `compute` capability (no `utility`, hence no
    nvidia-smi) is still detected. On a CPU-only host libcuda is absent or
    cuInit fails, so this returns False.
    """
    import ctypes

    for soname in ("libcuda.so.1", "libcuda.so"):
        try:
            lib = ctypes.CDLL(soname)
        except OSError:
            continue
        try:
            return lib.cuInit(0) == 0  # 0 == CUDA_SUCCESS
        except (AttributeError, OSError):
            return False
    return False


def gpu_disabled_by_env():
    """True when the environment forces GPU use off.

    SNAPOTTER_GPU=0/false/no, or CUDA_VISIBLE_DEVICES set to ""/-1/none.
    Values are stripped so a stray space from a Compose list entry or
    `docker run -e` reads the same as in Node (gpuDisabledByEnv in
    packages/shared/src/gpu-devices.ts).
    """
    override = os.environ.get("SNAPOTTER_GPU")
    if override is not None and override.strip().lower() in ("0", "false", "no"):
        return True
    visible = os.environ.get("CUDA_VISIBLE_DEVICES")
    if visible is None:
        return False
    visible = visible.strip()
    return visible == "" or visible == "-1" or visible.lower() == "none"


_NVIDIA_DEVICE_NODES = ("/dev/nvidiactl", "/dev/nvidia0")
_WSL_NVIDIA_MARKERS = (
    "/usr/lib/wsl/lib/libcuda.so.1",
    "/usr/lib/x86_64-linux-gnu/libcuda.so.1",
    "/usr/bin/nvidia-smi",
)

GPU_REQUIRED_CODE = "GPU_REQUIRED"
GPU_REQUIRED_MESSAGE = (
    "GPU acceleration is required (AI_REQUIRE_GPU=1), but CUDA is not available. "
    "Fix the GPU driver or CUDA libraries, or unset AI_REQUIRE_GPU, then try again."
)
GPU_FALLBACK_WARNING = (
    "[gpu] CUDA was expected on this host, but the AI sidecar is running on CPU. "
    "Check the NVIDIA driver and CUDA libraries."
)


class GpuRequiredError(RuntimeError):
    """Strict GPU mode refused a CPU run because CUDA is unusable."""

    code = GPU_REQUIRED_CODE

    def __init__(self, message=None):
        super().__init__(f"{GPU_REQUIRED_CODE}: {message or GPU_REQUIRED_MESSAGE}")


def _env_truthy(name):
    raw = os.environ.get(name)
    if raw is None:
        return False
    return raw.strip().lower() in ("1", "true", "yes", "on")


def gpu_required_by_env():
    """True when AI_REQUIRE_GPU opts into failing CPU runs instead of falling back."""
    return _env_truthy("AI_REQUIRE_GPU")


def ensure_execution_allowed(device):
    """Raise GPU_REQUIRED before a CPU run when strict GPU mode is enabled."""
    if device == "cpu" and gpu_required_by_env():
        raise GpuRequiredError()


def _nvidia_device_visible():
    """Filesystem-only GPU presence check, mirroring nvidiaDeviceVisible in Node."""
    if any(os.path.exists(path) for path in _NVIDIA_DEVICE_NODES):
        return True
    return os.path.exists("/dev/dxg") and any(
        os.path.exists(path) for path in _WSL_NVIDIA_MARKERS
    )


def gpu_expected():
    """Whether a GPU is expected for this sidecar's AI work.

    Includes hosts where CUDA is currently unusable but the hardware or operator
    requirement says the job should be running on the GPU.
    """
    if gpu_required_by_env():
        return True
    if gpu_disabled_by_env():
        return False
    if gpu_available():
        return True
    return _nvidia_device_visible()


_runtime_state = {"device": None, "gpuExpected": False, "gpuFallback": False}
_last_reported_runtime = None
_fallback_warning_emitted = False


def reset_runtime_state():
    """Clear the per-process runtime device state (used between tests)."""
    global _last_reported_runtime, _fallback_warning_emitted
    _runtime_state.update({"device": None, "gpuExpected": False, "gpuFallback": False})
    _last_reported_runtime = None
    _fallback_warning_emitted = False


def last_execution_device():
    """Device the sidecar last actually ran on ("cuda" or "cpu"), else None."""
    return _runtime_state["device"]


def record_execution_device(device):
    """Record the device a session or job actually runs on and surface fallback.

    Emits a structured runtime event for the Node health status, logs one warning
    when a GPU was expected but the run is on CPU, and refuses the run with
    GPU_REQUIRED when AI_REQUIRE_GPU is enabled.
    """
    global _last_reported_runtime, _fallback_warning_emitted
    if device not in ("cuda", "cpu"):
        return
    ensure_execution_allowed(device)
    expected = device == "cuda" or gpu_expected()
    fallback = device == "cpu" and expected
    state = {"device": device, "gpuExpected": expected, "gpuFallback": fallback}
    _runtime_state.update(state)
    if _last_reported_runtime != state:
        _last_reported_runtime = state
        print(json.dumps({"runtime": state}), file=sys.stderr, flush=True)
    if fallback and not _fallback_warning_emitted:
        _fallback_warning_emitted = True
        print(json.dumps({"warning": GPU_FALLBACK_WARNING}), file=sys.stderr, flush=True)


@functools.lru_cache(maxsize=1)
def gpu_available():
    """Return True if a usable CUDA GPU is present at runtime.

    This is the general "can any framework use a GPU" check (torch, then ONNX
    Runtime). Tools bound to a single framework should instead call
    the matching per-framework helper (torch_gpu_available,
    ctranslate2_gpu_available) so a GPU that only ONNX can use is not mistaken
    for a torch GPU.
    """
    if gpu_disabled_by_env():
        return False

    # Try torch first -- it probes the hardware directly.
    torch_available = _try_torch_cuda()
    if torch_available:
        return True

    # torch either isn't installed or can't use CUDA. Fall through to ONNX
    # Runtime + the CUDA driver probe so ONNX-based tools can still use GPU.
    onnx_available = _try_onnx_cuda()
    if onnx_available:
        return True

    # A GPU is physically present but neither supported framework can use it.
    # OCR is now an isolated portable CPU ONNX runtime, so Paddle must never be
    # imported as a fallback probe here (the old GPU wheel could crash while
    # resolving libcuda on otherwise valid CPU-only hosts).
    gpu_name = _nvidia_smi_gpu_name()
    if gpu_name:
        _log(f"[gpu] nvidia-smi found GPU ({gpu_name}) but neither torch nor ONNX "
             "Runtime can use it; reinstall the relevant AI feature for GPU support")
    return False


def _parse_cuda_arch(entry):
    """Parse a torch arch string into (major, minor, is_ptx, arch_specific).

    torch reports SASS targets as ``sm_90`` and PTX targets as ``compute_90``;
    a ``+PTX`` suffix is tolerated too. Arch-specific targets carry a letter
    suffix (``sm_90a``, ``sm_100f``) and only run on that exact capability.
    """
    text = str(entry).strip().lower()
    is_ptx = text.endswith("+ptx")
    if is_ptx:
        text = text[: -len("+ptx")]
    prefix, separator, digits = text.partition("_")
    if prefix not in ("sm", "compute") or not separator:
        return None
    arch_specific = digits[-1:].isalpha()
    digits = digits.rstrip("abcdefghijklmnopqrstuvwxyz")
    if len(digits) < 2 or not digits.isdigit():
        return None
    return int(digits[:-1]), int(digits[-1]), is_ptx or prefix == "compute", arch_specific


def _torch_device_supported(torch, capability):
    """Return (supported, arch_list) for a device compute capability.

    A wheel only runs on a device when it carries SASS for the same major arch
    at or below the device's minor version, or PTX at or below the device (PTX
    is forward compatible across majors, never backward). SASS is never
    compatible across majors: sm_90 code does not run on sm_100 or sm_120.
    Arch-specific targets cover only their exact capability. When the build
    cannot report or the list cannot be understood, the device keeps its GPU
    support rather than being disabled on a guess.
    """
    get_arch_list = getattr(torch.cuda, "get_arch_list", None)
    if not callable(get_arch_list):
        return True, []
    try:
        arch_list = list(get_arch_list() or [])
    except Exception as e:
        _log(
            f"[gpu] cannot read torch's compiled arch list ({e}); "
            "assuming the GPU is usable"
        )
        return True, []
    if not arch_list:
        return True, arch_list

    major, minor = capability
    understood = False
    for entry in arch_list:
        parsed = _parse_cuda_arch(entry)
        if parsed is None:
            continue
        understood = True
        entry_major, entry_minor, is_ptx, arch_specific = parsed
        if arch_specific:
            if (entry_major, entry_minor) == (major, minor):
                return True, arch_list
        elif is_ptx:
            if (entry_major, entry_minor) <= (major, minor):
                return True, arch_list
        elif entry_major == major and entry_minor <= minor:
            return True, arch_list

    if not understood:
        return True, arch_list
    return False, arch_list


def _try_torch_cuda():
    """Check GPU via torch.cuda. Returns True if CUDA is usable."""
    try:
        import torch
    except Exception as e:
        _log(f"[gpu] torch not importable: {e}")
        return False

    try:
        cuda_available = torch.cuda.is_available()
    except Exception as e:
        _log(json.dumps({"warning": f"[gpu] torch CUDA probe failed: {e}"}))
        return False

    if cuda_available:
        try:
            name = torch.cuda.get_device_name(0)
        except Exception:
            name = "CUDA device 0"
        try:
            capability = torch.cuda.get_device_capability(0)
            supported, arch_list = _torch_device_supported(torch, capability)
        except Exception as e:
            _log(
                f"[gpu] cannot verify torch kernels for {name} ({e}); "
                "assuming the GPU is usable"
            )
            return True
        if not supported:
            sm = f"sm_{capability[0]}{capability[1]}"
            hint = (
                " RTX 50-series and other Blackwell cards need a cu128 torch build."
                if capability >= (10, 0)
                else ""
            )
            message = (
                f"GPU {name} is {sm}, but this torch build has no kernels for it "
                f"(built for {', '.join(str(arch) for arch in arch_list)}). "
                f"Torch-based tools will run on CPU.{hint}"
            )
            if getattr(_readiness_probe, "active", False):
                _log(json.dumps({"info": message}))
            else:
                # A tool asked, so its user is told why it runs on the CPU.
                emit_info(message)
            return False
        _log(f"[gpu] CUDA available via torch: {name}")
        return True

    # CUDA not available -- diagnose why.
    cuda_version = getattr(torch.version, "cuda", None)
    if not cuda_version:
        gpu_name = _nvidia_smi_gpu_name()
        if gpu_name:
            _log(f"[gpu] torch is a CPU-only build but GPU is present ({gpu_name}) "
                 "-- reinstall AI features to get CUDA support")
        else:
            _log("[gpu] torch is a CPU-only build and no GPU detected")
        return False

    # torch has CUDA compiled in but can't access the GPU.
    diag = [f"torch has CUDA {cuda_version} but cannot access GPU"]
    ld_path = os.environ.get("LD_LIBRARY_PATH", "")
    diag.append(f"LD_LIBRARY_PATH={'<empty>' if not ld_path else ld_path}")
    try:
        torch.cuda.init()
    except RuntimeError as e:
        diag.append(f"torch.cuda.init(): {e}")
    gpu_name = _nvidia_smi_gpu_name()
    if gpu_name:
        diag.append(f"nvidia-smi sees GPU ({gpu_name}) but torch cannot use it")
    else:
        diag.append("nvidia-smi also cannot find a GPU")
    _log(f"[gpu] {'; '.join(diag)}")
    return False


# CUDA libraries onnxruntime-gpu's CUDA provider links against. The pip
# nvidia-* wheels ship them under site-packages/nvidia/<lib>/lib, where the
# dynamic loader does not look.
_WHEEL_CUDA_LIB_PREFIXES = (
    "libcudart",
    "libcublasLt",
    "libcublas",
    "libcurand",
    "libcufft",
    "libcudnn",
)


def _wheel_cuda_library_paths():
    """Paths of the CUDA libraries the nvidia-* pip wheels ship, in load order."""
    import glob
    import importlib.util

    try:
        spec = importlib.util.find_spec("nvidia")
    except Exception:
        return []
    roots = list(getattr(spec, "submodule_search_locations", None) or [])
    paths = []
    for root in roots:
        paths.extend(glob.glob(os.path.join(root, "*", "lib", "lib*.so.*")))

    ranked = []
    for path in paths:
        name = os.path.basename(path)
        for index, prefix in enumerate(_WHEEL_CUDA_LIB_PREFIXES):
            if name.startswith(prefix):
                # libcudnn.so.N pulls in the libcudnn_* parts, so it goes last.
                ranked.append(((index, name.startswith(prefix + ".so"), name), path))
                break
    return [path for _, path in sorted(ranked)]


@functools.lru_cache(maxsize=1)
def preload_wheel_cuda_libraries():
    """Make the nvidia-* wheel CUDA libraries visible to onnxruntime-gpu.

    Off the Docker image (native and LXC installs, a bare venv) cuDNN lives
    only in the venv's nvidia wheels. onnxruntime then can't load its CUDA
    provider, and it silently runs every model on the CPU while we report a
    GPU: a 1 s matting call took 15 s and 9.5 GB of RAM (#4924). Loading each
    wheel library by absolute path registers its soname with the loader so the
    provider's own dlopen finds it. A library the loader already resolves
    (the image's system CUDA) is left alone. Returns the sonames it loaded.
    """
    import ctypes

    loaded = []
    for path in _wheel_cuda_library_paths():
        soname = os.path.basename(path)
        try:
            ctypes.CDLL(soname)
            continue
        except OSError:
            pass
        try:
            ctypes.CDLL(path, mode=ctypes.RTLD_GLOBAL)
        except OSError:
            continue
        loaded.append(soname)
    return tuple(loaded)


def _try_onnx_cuda():
    """Check GPU via ONNX Runtime's CUDA provider confirmed by a driver probe.

    CUDAExecutionProvider being listed only means onnxruntime was built with
    CUDA support, not that CUDA can bind here, so it is confirmed against the
    driver (cuInit). nvidia-smi is now only a secondary signal for naming the
    GPU in the log; it is no longer required, because a container exposed with
    the `compute` capability alone has a usable driver but no nvidia-smi on PATH
    (RVA-20260727-001).
    """
    try:
        import onnxruntime as _ort
        if "CUDAExecutionProvider" not in _ort.get_available_providers():
            return False
        if not _cuda_driver_usable():
            return False
        preload_wheel_cuda_libraries()
    except Exception:
        return False
    label = _nvidia_smi_gpu_name() or "CUDA driver present (nvidia-smi not on PATH)"
    _log(f"[gpu] CUDA available via ONNX Runtime: {label}")
    return True


def torch_gpu_available():
    """True iff torch itself can use CUDA (honors the GPU env override).

    Torch-based tools (upscale, denoise, face enhancement, HQ inpainting) must
    gate on this rather than gpu_available(), which can report True based on
    ONNX Runtime while torch is a CPU-only build. Routing those tools to CUDA
    on a device torch cannot use would crash them.
    """
    if gpu_disabled_by_env():
        return False
    return _try_torch_cuda()


def ctranslate2_gpu_available():
    """True iff CTranslate2 (faster-whisper's backend) can use CUDA.

    Transcription runs on CTranslate2, not torch, so it cannot reuse torch's
    probe; torch may not even be installed in the transcription bundle. Honors the
    GPU env override and returns False when CTranslate2 is absent.
    """
    if gpu_disabled_by_env():
        return False
    try:
        import ctranslate2
        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def onnx_gpu_available():
    """True iff ONNX Runtime itself can use CUDA (honors the GPU env override).

    ONNX-based tools (background removal, LaMa inpainting/outpainting, DDColor,
    photo restoration) require CUDAExecutionProvider in onnxruntime plus a
    usable GPU, not merely a CUDA-enabled torch build (#490).
    """
    if gpu_disabled_by_env():
        return False
    return _try_onnx_cuda()


def gpu_frameworks_available():
    """Return per-framework CUDA availability for the sidecar readiness payload."""
    _readiness_probe.active = True
    try:
        return {
            "torch": bool(torch_gpu_available()),
            "onnx": bool(onnx_gpu_available()),
            "ctranslate2": bool(ctranslate2_gpu_available()),
        }
    finally:
        _readiness_probe.active = False



def onnx_providers():
    """Return (providers, device) tuple.

    providers: ONNX Runtime execution providers in priority order.
    device: "cuda" or "cpu" -- reflects which hardware will actually be used.
    """
    if gpu_available():
        try:
            import onnxruntime as _ort
            # gpu_available() can be answered by torch alone, which never
            # reaches the ONNX probe that preloads these.
            preload_wheel_cuda_libraries()
            available = _ort.get_available_providers()
            if "CUDAExecutionProvider" in available:
                return (["CUDAExecutionProvider", "CPUExecutionProvider"], "cuda")
            emit_info("GPU detected by torch but CUDAExecutionProvider is missing from onnxruntime. "
                      "A bundle install likely replaced onnxruntime-gpu with the CPU build (#490); "
                      "reinstall the Background Removal bundle from Settings > AI Features to "
                      "restore the GPU build")
        except ImportError:
            emit_info("onnxruntime not installed, cannot check CUDA provider")
    emit_info("No GPU detected, processing on CPU")
    return (["CPUExecutionProvider"], "cpu")


def session_device(session, providers):
    """Device a session built with `providers` really runs on: "cuda" or "cpu".

    onnxruntime drops its CUDA provider without raising when it cannot load it
    (a missing cuDNN is the usual cause) and runs the model on the CPU, so the
    providers we asked for say nothing about where it runs (#5372). Accepts a
    rembg session (reads `inner_session`) or a bare InferenceSession. A session
    that cannot report its providers keeps the requested device.
    """
    if "CUDAExecutionProvider" not in providers:
        return "cpu"
    inner = getattr(session, "inner_session", session)
    get_providers = getattr(inner, "get_providers", None)
    if not callable(get_providers) or "CUDAExecutionProvider" in get_providers():
        return "cuda"
    emit_info(
        "onnxruntime could not load its CUDAExecutionProvider and is running on the CPU "
        "(usually a missing cuDNN or CUDA library); processing on CPU"
    )
    return "cpu"


def _reported_device(session, providers):
    """Device a session built with `providers` really runs on, per onnxruntime."""
    get_providers = getattr(session, "get_providers", None)
    active_providers = get_providers() if callable(get_providers) else providers
    return "cuda" if "CUDAExecutionProvider" in active_providers else "cpu"


def safe_onnx_session(model_path, providers=None):
    """Return (session, device) for an ONNX model, reusing a cached session.

    Every ONNX tool loads through here, so a warm request skips re-reading the
    weights and regrowing the inference arena (#4181). The key is the model path
    plus the requested providers, so a CPU request never receives a CUDA
    session. `device` is read from the providers the session actually runs on,
    so explicit providers report CUDA too and a CUDA provider ONNX Runtime
    dropped reports CPU.
    """
    import onnxruntime as ort

    from session_cache import evict_all, forget, get_session, session_cost

    if providers is None:
        providers, chosen_device = onnx_providers()
        record_execution_device(chosen_device)

    def _create(prov_list):
        session = ort.InferenceSession(model_path, providers=prov_list)
        return session, _reported_device(session, prov_list)

    def _cached(prov_list):
        return get_session(
            model_path,
            prov_list,
            lambda: _create(prov_list),
            session_cost(model_path, prov_list),
        )

    def _reported(prov_list, session, device):
        # A CUDA-keyed entry that runs on the CPU spends VRAM budget and serves
        # every later request there (#5376). The caller keeps its own reference,
        # so this request still finishes on it.
        if device == "cpu" and "CUDAExecutionProvider" in prov_list:
            forget(model_path, prov_list, "onnxruntime dropped CUDA")
        record_execution_device(device)
        return session, device

    try:
        session, device = _cached(providers)
    except Exception as e:
        if (
            "CUDAExecutionProvider" not in providers
            or _is_host_oom(e)
            or _is_model_load_error(e)
        ):
            raise
        # A cache holding other sessions can starve this load of VRAM. Give the
        # memory back and retry once on CUDA before degrading to the CPU.
        if _is_oom(e) and evict_all("GPU out of memory loading a session"):
            try:
                return _reported(providers, *_cached(providers))
            except Exception as retry_err:
                e = retry_err
        emit_info(f"CUDA init failed ({e}), falling back to CPU")
        cpu_providers = ["CPUExecutionProvider"]
        ensure_execution_allowed("cpu")
        session, device = _cached(cpu_providers)
        record_execution_device(device)
        return session, device

    return _reported(providers, session, device)
