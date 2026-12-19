"""Framework-specific CUDA probes must never depend on obsolete Paddle OCR."""
import json
import os
import sys
import types

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import gpu  # noqa: E402


# --- gpu_available() orchestration -----------------------------------------

def _patch_probes(monkeypatch, torch, onnx, smi):
    """Stub the three existing probes and reset the lru_cache for one call."""
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setattr(gpu, "_try_torch_cuda", lambda: torch)
    monkeypatch.setattr(gpu, "_try_onnx_cuda", lambda: onnx)
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: smi)
    gpu.gpu_available.cache_clear()


def test_gpu_available_does_not_treat_hardware_presence_as_framework_support(monkeypatch):
    _patch_probes(monkeypatch, torch=False, onnx=False, smi="NVIDIA GeForce RTX 4070")
    assert gpu.gpu_available() is False


def test_gpu_module_has_no_paddle_probe():
    assert not hasattr(gpu, "_try_paddle_cuda_subprocess")


# --- Per-framework detection (torch, ctranslate2) --------------------------
#
# Torch and CTranslate2 tools must gate on their OWN framework, not the general
# gpu_available(), which can report True based on ONNX Runtime while
# torch is a CPU-only build. Consuming the shared boolean would make those tools
# route to CUDA on a device their framework cannot use.

def test_torch_gpu_available_true_when_torch_can_use_cuda(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setattr(gpu, "_try_torch_cuda", lambda: True)
    assert gpu.torch_gpu_available() is True


def test_torch_gpu_available_false_when_override_disables_gpu(monkeypatch):
    monkeypatch.setenv("SNAPOTTER_GPU", "0")
    monkeypatch.setattr(gpu, "_try_torch_cuda", lambda: True)
    assert gpu.torch_gpu_available() is False


def test_torch_gpu_available_false_when_torch_is_cpu_only(monkeypatch):
    # The crux: gpu_available() may be True via ONNX on a GPU box, but a
    # CPU-only torch build must report no GPU so torch tools do not touch CUDA.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setattr(gpu, "_try_torch_cuda", lambda: False)
    assert gpu.torch_gpu_available() is False


# --- torch wheel/device arch compatibility (issue #1163) -------------------
#
# A cu126 torch wheel carries no SASS or PTX for Blackwell (sm_120), yet
# torch.cuda.is_available() still returns True on an RTX 50-series card. The
# first kernel launch then fails with "no kernel image is available for
# execution on the device", and torch tools failed instead of falling back to
# CPU. The probe compares the device capability with the archs the wheel was
# built for.

def _install_fake_torch(
    monkeypatch,
    capability,
    arch_list,
    name="NVIDIA GeForce RTX 5090",
    arch_error=None,
    capability_error=None,
):
    class FakeCuda:
        def is_available(self):
            return True

        def get_device_name(self, index):
            return name

        def get_device_capability(self, index):
            if capability_error is not None:
                raise capability_error
            return capability

        def get_arch_list(self):
            if arch_error is not None:
                raise arch_error
            return list(arch_list)

    fake = types.SimpleNamespace(
        cuda=FakeCuda(), version=types.SimpleNamespace(cuda="12.6")
    )
    monkeypatch.setitem(sys.modules, "torch", fake)


def test_torch_probe_falls_back_on_a_wheel_without_the_device_arch(monkeypatch, capsys):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["sm_80", "sm_86", "sm_90"])

    assert gpu.torch_gpu_available() is False

    err = capsys.readouterr().err
    assert "sm_120" in err
    assert "cu128" in err


def test_torch_probe_accepts_a_wheel_built_for_the_device(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["sm_80", "sm_86", "sm_90", "sm_120"])

    assert gpu.torch_gpu_available() is True


def test_torch_probe_keeps_the_gpu_when_the_arch_list_is_unavailable(monkeypatch):
    # An older or custom build that cannot report its archs must not lose GPU
    # support over a capability check we cannot perform.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), [])

    assert gpu.torch_gpu_available() is True


def test_torch_probe_accepts_sass_from_the_same_major_arch(monkeypatch):
    # SASS is minor-version compatible within a major arch: sm_86 runs on an
    # sm_89 card such as the RTX 4090, but sm_90 does not run on sm_120.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (8, 9), ["sm_80", "sm_86"])
    assert gpu.torch_gpu_available() is True

    _install_fake_torch(monkeypatch, (12, 0), ["sm_90"])
    assert gpu.torch_gpu_available() is False


def test_torch_probe_accepts_ptx_for_the_device_or_older(monkeypatch):
    # PTX is forward compatible: compute_90 JITs onto sm_120, compute_120 does
    # not run on sm_90.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["compute_90"])
    assert gpu.torch_gpu_available() is True

    _install_fake_torch(monkeypatch, (9, 0), ["compute_120"])
    assert gpu.torch_gpu_available() is False


def test_torch_probe_handles_arch_specific_targets(monkeypatch):
    # sm_90a and sm_100f code only runs on that exact capability, and
    # arch-specific PTX is not forward compatible either.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (9, 0), ["sm_90a"])
    assert gpu.torch_gpu_available() is True

    _install_fake_torch(monkeypatch, (12, 0), ["sm_90a"])
    assert gpu.torch_gpu_available() is False

    _install_fake_torch(monkeypatch, (10, 0), ["sm_100f"])
    assert gpu.torch_gpu_available() is True

    _install_fake_torch(monkeypatch, (12, 0), ["sm_100f"])
    assert gpu.torch_gpu_available() is False

    _install_fake_torch(monkeypatch, (12, 0), ["compute_90a"])
    assert gpu.torch_gpu_available() is False


def test_torch_probe_keeps_the_gpu_when_the_arch_probe_raises(monkeypatch):
    # A patched or vendor build that cannot produce an arch list must not lose
    # CUDA support over a capability check we could not perform.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(
        monkeypatch, (12, 0), [], arch_error=RuntimeError("no arch flags")
    )
    assert gpu.torch_gpu_available() is True


def test_torch_probe_keeps_the_gpu_when_the_capability_probe_raises(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(
        monkeypatch, (12, 0), ["sm_90"], capability_error=RuntimeError("driver gone")
    )
    assert gpu.torch_gpu_available() is True


def test_torch_probe_keeps_the_gpu_when_no_arch_entry_is_understood(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["unknown-target"])
    assert gpu.torch_gpu_available() is True


# --- probe diagnostics (issue #6511) ---------------------------------------
#
# The remote worker runs these probes for /v1/capabilities while another
# request's tool holds sys.stderr. A diagnostic printed there is returned to
# the API as that tool's output, so the probes log to the process's own log.

def _install_cpu_torch(monkeypatch, cuda_version=None, init_error=None):
    def init():
        if init_error is not None:
            raise init_error

    fake = types.SimpleNamespace(
        cuda=types.SimpleNamespace(is_available=lambda: False, init=init),
        version=types.SimpleNamespace(cuda=cuda_version),
    )
    monkeypatch.setitem(sys.modules, "torch", fake)


def _probe_log(worker_log_output, capsys):
    assert capsys.readouterr().err == ""
    return worker_log_output.getvalue()


def test_torch_probe_logs_a_usable_device_off_stderr(monkeypatch, worker_log_output, capsys):
    _install_fake_torch(monkeypatch, (8, 9), ["sm_80", "sm_86"])
    assert gpu._try_torch_cuda() is True
    assert _probe_log(worker_log_output, capsys) == (
        "[gpu] CUDA available via torch: NVIDIA GeForce RTX 5090\n"
    )


def test_torch_probe_logs_a_missing_torch_off_stderr(monkeypatch, worker_log_output, capsys):
    monkeypatch.setitem(sys.modules, "torch", None)
    assert gpu._try_torch_cuda() is False
    assert _probe_log(worker_log_output, capsys).startswith("[gpu] torch not importable: ")


@pytest.mark.parametrize(
    "smi, expected",
    [
        ("NVIDIA GeForce RTX 4070", "GPU is present (NVIDIA GeForce RTX 4070)"),
        (None, "no GPU detected"),
    ],
)
def test_torch_probe_logs_a_cpu_only_build_off_stderr(
    monkeypatch, worker_log_output, capsys, smi, expected
):
    _install_cpu_torch(monkeypatch)
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: smi)
    assert gpu._try_torch_cuda() is False
    logged = _probe_log(worker_log_output, capsys)
    assert logged.startswith("[gpu] torch is a CPU-only build")
    assert expected in logged


def test_torch_probe_logs_an_unreachable_gpu_off_stderr(monkeypatch, worker_log_output, capsys):
    _install_cpu_torch(monkeypatch, cuda_version="12.6", init_error=RuntimeError("no driver"))
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: None)
    assert gpu._try_torch_cuda() is False
    logged = _probe_log(worker_log_output, capsys)
    assert logged.startswith("[gpu] torch has CUDA 12.6 but cannot access GPU")
    assert "torch.cuda.init(): no driver" in logged


def test_torch_probe_logs_an_unreadable_arch_list_off_stderr(
    monkeypatch, worker_log_output, capsys
):
    _install_fake_torch(monkeypatch, (12, 0), [], arch_error=RuntimeError("no arch flags"))
    assert gpu._try_torch_cuda() is True
    assert "[gpu] cannot read torch's compiled arch list (no arch flags)" in _probe_log(
        worker_log_output, capsys
    )


def test_torch_probe_logs_an_unreadable_capability_off_stderr(
    monkeypatch, worker_log_output, capsys
):
    _install_fake_torch(
        monkeypatch, (12, 0), ["sm_90"], capability_error=RuntimeError("driver gone")
    )
    assert gpu._try_torch_cuda() is True
    assert _probe_log(worker_log_output, capsys).startswith(
        "[gpu] cannot verify torch kernels for NVIDIA GeForce RTX 5090 (driver gone)"
    )


def test_onnx_probe_logs_a_usable_device_off_stderr(monkeypatch, worker_log_output, capsys):
    monkeypatch.setitem(
        sys.modules,
        "onnxruntime",
        types.SimpleNamespace(get_available_providers=lambda: ["CUDAExecutionProvider"]),
    )
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: True)
    monkeypatch.setattr(gpu, "preload_wheel_cuda_libraries", lambda: ())
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: None)
    assert gpu._try_onnx_cuda() is True
    assert _probe_log(worker_log_output, capsys) == (
        "[gpu] CUDA available via ONNX Runtime: CUDA driver present (nvidia-smi not on PATH)\n"
    )


def test_gpu_available_logs_an_unusable_gpu_off_stderr(monkeypatch, worker_log_output, capsys):
    _patch_probes(monkeypatch, torch=False, onnx=False, smi="NVIDIA GeForce RTX 4070")
    try:
        assert gpu.gpu_available() is False
    finally:
        gpu.gpu_available.cache_clear()
    assert _probe_log(worker_log_output, capsys).startswith(
        "[gpu] nvidia-smi found GPU (NVIDIA GeForce RTX 4070) but neither torch nor ONNX"
    )


def test_a_readiness_probe_logs_an_unusable_torch_wheel_off_stderr(
    monkeypatch, worker_log_output, capsys
):
    # torch_gpu_available() tells the tool that asked, on its stderr (see
    # test_torch_probe_falls_back_on_a_wheel_without_the_device_arch). The
    # readiness payload is asked for by no tool, so the same finding is a log line.
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["sm_80", "sm_86", "sm_90"])
    monkeypatch.setattr(gpu, "onnx_gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "ctranslate2_gpu_available", lambda: False)

    assert gpu.gpu_frameworks_available()["torch"] is False

    (line,) = _probe_log(worker_log_output, capsys).splitlines()
    info = json.loads(line)["info"]
    assert "sm_120" in info
    assert "cu128" in info


def test_a_tool_probe_after_a_readiness_probe_still_reaches_stderr(
    monkeypatch, worker_log_output, capsys
):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["sm_80", "sm_86", "sm_90"])
    monkeypatch.setattr(gpu, "ctranslate2_gpu_available", lambda: False)

    def broken_onnx_probe():
        raise RuntimeError("onnxruntime import crashed")

    monkeypatch.setattr(gpu, "onnx_gpu_available", broken_onnx_probe)
    with pytest.raises(RuntimeError):
        gpu.gpu_frameworks_available()
    capsys.readouterr()

    assert gpu.torch_gpu_available() is False
    assert "sm_120" in capsys.readouterr().err


def test_a_readiness_probe_on_one_thread_leaves_a_tool_probe_on_another_alone(
    monkeypatch, worker_log_output, capsys
):
    import threading

    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    _install_fake_torch(monkeypatch, (12, 0), ["sm_80", "sm_86", "sm_90"])
    monkeypatch.setattr(gpu, "ctranslate2_gpu_available", lambda: False)
    in_readiness_probe = threading.Event()
    tool_probe_done = threading.Event()

    def held_onnx_probe():
        in_readiness_probe.set()
        assert tool_probe_done.wait(timeout=10)
        return False

    monkeypatch.setattr(gpu, "onnx_gpu_available", held_onnx_probe)
    readiness = threading.Thread(target=gpu.gpu_frameworks_available)
    readiness.start()
    try:
        assert in_readiness_probe.wait(timeout=10)
        capsys.readouterr()
        assert gpu.torch_gpu_available() is False
        tool_stderr = capsys.readouterr().err
    finally:
        tool_probe_done.set()
        readiness.join(timeout=10)

    assert "sm_120" in tool_stderr
    assert worker_log_output.getvalue().count("sm_120") == 1


def test_ctranslate2_gpu_available_true_when_cuda_device_present(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    fake = types.SimpleNamespace(get_cuda_device_count=lambda: 1)
    monkeypatch.setitem(sys.modules, "ctranslate2", fake)
    assert gpu.ctranslate2_gpu_available() is True


def test_ctranslate2_gpu_available_false_when_no_cuda_device(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    fake = types.SimpleNamespace(get_cuda_device_count=lambda: 0)
    monkeypatch.setitem(sys.modules, "ctranslate2", fake)
    assert gpu.ctranslate2_gpu_available() is False


def test_ctranslate2_gpu_available_false_when_override_disables_gpu(monkeypatch):
    monkeypatch.setenv("SNAPOTTER_GPU", "0")
    fake = types.SimpleNamespace(get_cuda_device_count=lambda: 4)
    monkeypatch.setitem(sys.modules, "ctranslate2", fake)
    assert gpu.ctranslate2_gpu_available() is False


def test_ctranslate2_gpu_available_false_when_not_installed(monkeypatch):
    # A None entry in sys.modules makes `import ctranslate2` raise ImportError,
    # which models the framework being absent (e.g. no transcription bundle).
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setitem(sys.modules, "ctranslate2", None)
    assert gpu.ctranslate2_gpu_available() is False


def test_onnx_gpu_available_true_when_onnx_can_use_cuda(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setattr(gpu, "_try_onnx_cuda", lambda: True)
    assert gpu.onnx_gpu_available() is True


def test_onnx_gpu_available_false_when_override_disables_gpu(monkeypatch):
    monkeypatch.setenv("SNAPOTTER_GPU", "0")
    monkeypatch.setattr(gpu, "_try_onnx_cuda", lambda: True)
    assert gpu.onnx_gpu_available() is False


def test_onnx_gpu_available_false_when_onnx_is_cpu_only(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setattr(gpu, "_try_onnx_cuda", lambda: False)
    assert gpu.onnx_gpu_available() is False


def test_gpu_frameworks_available_reports_each_framework_independently(monkeypatch):
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setattr(gpu, "torch_gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "onnx_gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "ctranslate2_gpu_available", lambda: False)
    assert gpu.gpu_frameworks_available() == {
        "torch": False,
        "onnx": True,
        "ctranslate2": False,
    }


def test_safe_onnx_session_reraises_host_oom_without_cpu_retry(monkeypatch, capsys):
    cuda_providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    for host_oom in (
        MemoryError(),
        RuntimeError("DefaultCPUAllocator: not enough memory"),
        RuntimeError("DefaultCPUAllocator: can't allocate memory"),
        RuntimeError("DefaultCPUAllocator: failed to allocate memory"),
        RuntimeError("DefaultCPUAllocator: out of memory"),
        OSError(12, "Cannot allocate memory"),
        OSError(12, "Nicht genügend Hauptspeicher verfügbar"),
        RuntimeError("Unable to allocate 1.86 GiB for an array with shape (4096, 4096, 30)"),
        RuntimeError("std::bad_alloc"),
    ):
        calls = []

        def fake_inference_session(model_path, providers=None, _exc=host_oom):
            calls.append((model_path, list(providers) if providers is not None else None))
            if providers and "CUDAExecutionProvider" in providers:
                raise _exc
            return "cpu-session"

        fake_ort = types.SimpleNamespace(InferenceSession=fake_inference_session)
        monkeypatch.setitem(sys.modules, "onnxruntime", fake_ort)
        monkeypatch.setattr(gpu, "onnx_providers", lambda: (list(cuda_providers), "cuda"))

        for explicit_providers in (cuda_providers, None):
            calls.clear()
            try:
                gpu.safe_onnx_session("/tmp/model.onnx", providers=explicit_providers)
                raise AssertionError(f"Expected {host_oom!r} to be re-raised")
            except Exception as exc:
                assert exc is host_oom

            assert calls == [("/tmp/model.onnx", cuda_providers)]
            assert "falling back to CPU" not in capsys.readouterr().err


def test_safe_onnx_session_reraises_model_load_io_protobuf_and_download_errors_without_cpu_retry(
    monkeypatch, capsys
):
    class InvalidProtobuf(RuntimeError):
        pass

    class InvalidGraph(RuntimeError):
        pass

    class NoSuchFile(RuntimeError):
        pass

    cuda_providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    for model_load_err in (
        FileNotFoundError(2, "No such file or directory", "/tmp/model.onnx"),
        PermissionError(13, "Permission denied", "/tmp/model.onnx"),
        IsADirectoryError(21, "Is a directory", "/tmp/model.onnx"),
        OSError(5, "Input/output error"),
        ConnectionError("Connection reset by peer"),
        EOFError("Unexpected end of file while reading model"),
        InvalidProtobuf("Load model from /tmp/model.onnx failed"),
        InvalidGraph("Load model from /tmp/model.onnx failed"),
        NoSuchFile("/tmp/model.onnx"),
        RuntimeError(
            "[ONNXRuntimeError] : 7 : INVALID_PROTOBUF : Load model from /tmp/model.onnx failed:Protobuf parsing failed."
        ),
        RuntimeError(
            "[ONNXRuntimeError] : 3 : NO_SUCHFILE : Load model from /tmp/model.onnx failed:File doesn't exist"
        ),
        RuntimeError(
            "[ONNXRuntimeError] : 10 : INVALID_GRAPH : Load model from /tmp/model.onnx failed:This is an invalid model. Error: ModelProto does not have a graph."
        ),
        RuntimeError(
            "[ONNXRuntimeError] : 10 : INVALID_GRAPH : Load model from /tmp/model.onnx failed:This is an invalid model. Type Error: Type 'tensor(float)' of input parameter is invalid."
        ),
        ValueError(
            "SHA256 hash of downloaded file (model.onnx) does not match the known hash: expected deadbeef"
        ),
        ValueError("Checksum mismatch for downloaded model"),
        RuntimeError(
            "Offline mode is enabled (SNAPOTTER_ALLOW_MODEL_DOWNLOAD=0); cannot download model"
        ),
    ):
        calls = []

        def fake_inference_session(model_path, providers=None, _exc=model_load_err):
            calls.append((model_path, list(providers) if providers is not None else None))
            if providers and "CUDAExecutionProvider" in providers:
                raise _exc
            return "cpu-session"

        fake_ort = types.SimpleNamespace(InferenceSession=fake_inference_session)
        monkeypatch.setitem(sys.modules, "onnxruntime", fake_ort)
        monkeypatch.setattr(gpu, "onnx_providers", lambda: (list(cuda_providers), "cuda"))

        for explicit_providers in (cuda_providers, None):
            calls.clear()
            try:
                gpu.safe_onnx_session("/tmp/model.onnx", providers=explicit_providers)
                raise AssertionError(f"Expected {model_load_err!r} to be re-raised")
            except Exception as exc:
                assert exc is model_load_err

            assert calls == [("/tmp/model.onnx", cuda_providers)]
            assert "falling back to CPU" not in capsys.readouterr().err


def test_safe_onnx_session_falls_back_to_cpu_on_cuda_error(monkeypatch, capsys):
    cuda_providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    for cuda_err in (
        RuntimeError("CUDA out of memory"),
        RuntimeError("Failed to allocate memory for requested buffer"),
        RuntimeError("cudaErrorMemoryAllocation: out of memory"),
        RuntimeError("CUBLAS_STATUS_ALLOC_FAILED"),
        RuntimeError("CUDA driver version is insufficient"),
        RuntimeError(
            "[ONNXRuntimeError] : 1 : FAIL : Failed to load library libonnxruntime_providers_cuda.so with error: libcudnn.so.8: cannot open shared object file: No such file or directory"
        ),
    ):
        calls = []

        def fake_inference_session(model_path, providers=None, _exc=cuda_err):
            calls.append((model_path, list(providers) if providers is not None else None))
            if providers and "CUDAExecutionProvider" in providers:
                raise _exc
            return "cpu-session"

        fake_ort = types.SimpleNamespace(InferenceSession=fake_inference_session)
        monkeypatch.setitem(sys.modules, "onnxruntime", fake_ort)
        monkeypatch.setattr(gpu, "onnx_providers", lambda: (list(cuda_providers), "cuda"))

        for explicit_providers in (cuda_providers, None):
            calls.clear()
            session, device = gpu.safe_onnx_session("/tmp/model.onnx", providers=explicit_providers)
            assert session == "cpu-session"
            assert device == "cpu"
            assert calls == [
                ("/tmp/model.onnx", cuda_providers),
                ("/tmp/model.onnx", ["CPUExecutionProvider"]),
            ]
            assert "falling back to CPU" in capsys.readouterr().err


# --- safe_onnx_session() device ---------------------------------------------

def _fake_onnxruntime(monkeypatch, used):
    """Install an onnxruntime whose sessions run on the providers in ``used``."""
    class FakeSession:
        def __init__(self, _path, providers):
            self.requested = providers

        def get_providers(self):
            return [p for p in self.requested if p in used]

    fake = types.SimpleNamespace(InferenceSession=FakeSession)
    monkeypatch.setitem(sys.modules, "onnxruntime", fake)


def test_safe_onnx_session_reports_cuda_for_explicit_cuda_providers(monkeypatch):
    _fake_onnxruntime(monkeypatch, used={"CUDAExecutionProvider", "CPUExecutionProvider"})
    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    session, device = gpu.safe_onnx_session("model.onnx", providers=providers)
    assert device == "cuda"
    assert session.requested == providers


def test_safe_onnx_session_reports_cpu_when_onnxruntime_drops_cuda(monkeypatch):
    _fake_onnxruntime(monkeypatch, used={"CPUExecutionProvider"})
    detected = (["CUDAExecutionProvider", "CPUExecutionProvider"], "cuda")
    monkeypatch.setattr(gpu, "onnx_providers", lambda: detected)
    _, device = gpu.safe_onnx_session("model.onnx")
    assert device == "cpu"


def test_safe_onnx_session_reports_cpu_for_cpu_providers(monkeypatch):
    _fake_onnxruntime(monkeypatch, used={"CUDAExecutionProvider", "CPUExecutionProvider"})
    _, device = gpu.safe_onnx_session("model.onnx", providers=["CPUExecutionProvider"])
    assert device == "cpu"


# --- safe_onnx_session() caching (#4181) ------------------------------------
#
# Colorize, inpaint, outpaint and restore all load their models through
# safe_onnx_session, so reuse there is what keeps weights in VRAM between
# requests. The cached value has to be the (session, device) pair the function
# returns, and the key has to carry the providers as well as the model path.

CUDA_PROVIDERS = ["CUDAExecutionProvider", "CPUExecutionProvider"]
CPU_PROVIDERS = ["CPUExecutionProvider"]


@pytest.fixture
def onnx_cache(monkeypatch, tmp_path):
    """Fake onnxruntime, two real model files, and a budget that can cache them."""
    import session_cache

    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", str(1024 * 1024))
    session_cache._entries.clear()
    state = types.SimpleNamespace(
        created=[], create_error=None, dropped_cuda=False, cuda_model=tmp_path / "cuda.onnx"
    )
    state.cpu_model = tmp_path / "cpu.onnx"
    for path in (state.cuda_model, state.cpu_model):
        path.write_bytes(b"x" * 4096)

    class FakeSession:
        def __init__(self, _path, providers):
            state.created.append((str(_path), tuple(providers)))
            self.providers = list(providers)

        def get_providers(self):
            if state.dropped_cuda:
                return ["CPUExecutionProvider"]
            return list(self.providers)

    def fake_inference_session(model_path, providers=None):
        if state.create_error is not None and "CUDAExecutionProvider" in providers:
            err, state.create_error = state.create_error, None
            raise err
        return FakeSession(model_path, providers)

    fake_ort = types.SimpleNamespace(InferenceSession=fake_inference_session)
    monkeypatch.setitem(sys.modules, "onnxruntime", fake_ort)
    monkeypatch.setattr(gpu, "onnx_providers", lambda: (list(CUDA_PROVIDERS), "cuda"))
    yield state
    session_cache._entries.clear()


def test_safe_onnx_session_reuses_the_session_across_calls(onnx_cache):
    first, first_device = gpu.safe_onnx_session(
        str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS
    )
    second, second_device = gpu.safe_onnx_session(
        str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS
    )
    assert second is first
    assert (first_device, second_device) == ("cuda", "cuda")
    assert onnx_cache.created == [(str(onnx_cache.cuda_model), tuple(CUDA_PROVIDERS))]


def test_safe_onnx_session_caches_each_model_path_separately(onnx_cache):
    cuda_session, _ = gpu.safe_onnx_session(
        str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS
    )
    cpu_model_session, _ = gpu.safe_onnx_session(
        str(onnx_cache.cpu_model), providers=CUDA_PROVIDERS
    )
    assert cuda_session is not cpu_model_session
    assert [path for path, _ in onnx_cache.created] == [
        str(onnx_cache.cuda_model),
        str(onnx_cache.cpu_model),
    ]
    import session_cache

    assert set(session_cache._entries) == {
        (str(onnx_cache.cuda_model), tuple(CUDA_PROVIDERS)),
        (str(onnx_cache.cpu_model), tuple(CUDA_PROVIDERS)),
    }


def test_safe_onnx_session_keeps_cpu_and_cuda_sessions_apart(onnx_cache):
    import session_cache

    cuda_session, cuda_device = gpu.safe_onnx_session(
        str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS
    )
    cpu_session, cpu_device = gpu.safe_onnx_session(
        str(onnx_cache.cuda_model), providers=CPU_PROVIDERS
    )
    assert (cuda_device, cpu_device) == ("cuda", "cpu")
    assert cuda_session is not cpu_session
    assert [providers for _, providers in onnx_cache.created] == [
        tuple(CUDA_PROVIDERS),
        tuple(CPU_PROVIDERS),
    ]
    assert set(session_cache._entries) == {
        (str(onnx_cache.cuda_model), tuple(CUDA_PROVIDERS)),
        (str(onnx_cache.cuda_model), tuple(CPU_PROVIDERS)),
    }


def test_safe_onnx_session_frees_the_cache_before_retrying_cuda_out_of_memory(onnx_cache):
    import session_cache

    gpu.safe_onnx_session(str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS)
    onnx_cache.create_error = RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB")
    _, device = gpu.safe_onnx_session(str(onnx_cache.cpu_model), providers=CUDA_PROVIDERS)

    assert device == "cuda"
    assert [path for path, _ in onnx_cache.created] == [
        str(onnx_cache.cuda_model),
        str(onnx_cache.cpu_model),
    ]
    assert list(session_cache._entries) == [(str(onnx_cache.cpu_model), tuple(CUDA_PROVIDERS))]


def test_safe_onnx_session_does_not_keep_a_cuda_keyed_cpu_session(onnx_cache):
    import session_cache

    onnx_cache.dropped_cuda = True
    _, device = gpu.safe_onnx_session(str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS)
    assert device == "cpu"
    assert not session_cache._entries

    # The next request tries CUDA again instead of serving the CPU fallback out
    # of the CUDA key, which is what #5376 was.
    _, second_device = gpu.safe_onnx_session(
        str(onnx_cache.cuda_model), providers=CUDA_PROVIDERS
    )
    assert second_device == "cpu"
    assert len(onnx_cache.created) == 2

# --- ONNX CUDA detection via the driver probe ------------------------------
#
# CUDAExecutionProvider being listed only means onnxruntime was built with CUDA,
# not that CUDA can bind. Confirming against the CUDA driver (cuInit) is what
# lets a GPU exposed with the `compute` capability alone -- a usable driver but
# no nvidia-smi on PATH -- still be detected (RVA-20260727-001).

def _fake_ort(providers):
    return types.SimpleNamespace(get_available_providers=lambda: providers)


def test_cuda_driver_usable_true_when_cuinit_succeeds(monkeypatch):
    import ctypes
    fake = types.SimpleNamespace(cuInit=lambda flags: 0)  # 0 == CUDA_SUCCESS
    monkeypatch.setattr(ctypes, "CDLL", lambda name: fake)
    assert gpu._cuda_driver_usable() is True


def test_cuda_driver_usable_false_when_cuinit_fails(monkeypatch):
    import ctypes
    fake = types.SimpleNamespace(cuInit=lambda flags: 100)  # CUDA_ERROR_NO_DEVICE
    monkeypatch.setattr(ctypes, "CDLL", lambda name: fake)
    assert gpu._cuda_driver_usable() is False


def test_cuda_driver_usable_false_when_libcuda_absent(monkeypatch):
    import ctypes

    def raise_oserror(name):
        raise OSError(f"{name}: cannot open shared object file")

    monkeypatch.setattr(ctypes, "CDLL", raise_oserror)
    assert gpu._cuda_driver_usable() is False


def test_try_onnx_cuda_true_without_nvidia_smi_when_driver_usable(monkeypatch):
    # The RVA-20260727-001 case: driver initializes, but nvidia-smi is not on
    # PATH. onnx must still report CUDA rather than silently dropping to CPU.
    monkeypatch.setitem(
        sys.modules, "onnxruntime", _fake_ort(["CUDAExecutionProvider", "CPUExecutionProvider"])
    )
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: None)
    assert gpu._try_onnx_cuda() is True


def test_try_onnx_cuda_false_when_driver_not_usable(monkeypatch):
    # CPU-only host carrying the onnxruntime-gpu wheel: the provider is listed
    # but the driver cannot init, so it must not claim CUDA -- even though (as
    # the old nvidia-smi gate would have seen) a name could be reported.
    monkeypatch.setitem(
        sys.modules, "onnxruntime", _fake_ort(["CUDAExecutionProvider", "CPUExecutionProvider"])
    )
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: False)
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: "NVIDIA GeForce RTX 4070")
    assert gpu._try_onnx_cuda() is False


def test_try_onnx_cuda_false_when_provider_absent(monkeypatch):
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort(["CPUExecutionProvider"]))
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: True)
    assert gpu._try_onnx_cuda() is False


# --- nvidia wheel CUDA libraries off the Docker image (issue #4924) ---------
#
# A venv with onnxruntime-gpu but no system cuDNN (native install, bare venv)
# can't load the CUDA provider; onnxruntime silently runs on the CPU. Loading
# the nvidia-* wheel libraries by absolute path fixes the provider's dlopen.

def _touch(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"")


def test_wheel_cuda_library_paths_orders_dependencies_first(monkeypatch, tmp_path):
    nvidia = tmp_path / "nvidia"
    for name in (
        "cudnn/lib/libcudnn.so.9",
        "cudnn/lib/libcudnn_adv.so.9",
        "cublas/lib/libcublas.so.12",
        "cublas/lib/libcublasLt.so.12",
        "cuda_runtime/lib/libcudart.so.12",
        "cuda_nvrtc/lib/libnvrtc.so.12",
        "cudnn/lib/libcudnn.so",
    ):
        _touch(nvidia / name)
    spec = types.SimpleNamespace(submodule_search_locations=[str(nvidia)])
    monkeypatch.setattr("importlib.util.find_spec", lambda name: spec)

    names = [os.path.basename(p) for p in gpu._wheel_cuda_library_paths()]

    assert names == [
        "libcudart.so.12",
        "libcublasLt.so.12",
        "libcublas.so.12",
        "libcudnn_adv.so.9",
        "libcudnn.so.9",
    ]


def test_wheel_cuda_library_paths_empty_without_nvidia_wheels(monkeypatch):
    monkeypatch.setattr("importlib.util.find_spec", lambda name: None)
    assert gpu._wheel_cuda_library_paths() == []


def test_preload_loads_only_libraries_the_loader_cannot_resolve(monkeypatch):
    import ctypes

    wheel = {
        "libcublas.so.12": "/venv/nvidia/cublas/lib/libcublas.so.12",
        "libcudnn.so.9": "/venv/nvidia/cudnn/lib/libcudnn.so.9",
    }
    monkeypatch.setattr(gpu, "_wheel_cuda_library_paths", lambda: list(wheel.values()))
    calls = []

    def fake_cdll(name, mode=ctypes.DEFAULT_MODE):
        calls.append((name, mode))
        # The image's system CUDA resolves cublas; cuDNN is wheel-only.
        if name in ("libcublas.so.12", "/venv/nvidia/cudnn/lib/libcudnn.so.9"):
            return object()
        raise OSError(f"{name}: cannot open shared object file")

    monkeypatch.setattr(ctypes, "CDLL", fake_cdll)
    gpu.preload_wheel_cuda_libraries.cache_clear()

    assert gpu.preload_wheel_cuda_libraries() == ("libcudnn.so.9",)
    assert ("/venv/nvidia/cudnn/lib/libcudnn.so.9", ctypes.RTLD_GLOBAL) in calls
    assert not any(name == wheel["libcublas.so.12"] for name, _ in calls)
    gpu.preload_wheel_cuda_libraries.cache_clear()


def test_preload_skips_a_wheel_library_that_fails_to_load(monkeypatch):
    import ctypes

    monkeypatch.setattr(gpu, "_wheel_cuda_library_paths", lambda: ["/venv/nvidia/x/lib/libcudnn.so.9"])
    monkeypatch.setattr(ctypes, "CDLL", lambda *a, **k: (_ for _ in ()).throw(OSError("bad elf")))
    gpu.preload_wheel_cuda_libraries.cache_clear()

    assert gpu.preload_wheel_cuda_libraries() == ()
    gpu.preload_wheel_cuda_libraries.cache_clear()


def test_try_onnx_cuda_preloads_wheel_libraries_once_the_driver_is_usable(monkeypatch):
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort(["CUDAExecutionProvider"]))
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: None)
    preloads = []
    monkeypatch.setattr(gpu, "preload_wheel_cuda_libraries", lambda: preloads.append(1))

    assert gpu._try_onnx_cuda() is True
    assert preloads == [1]


def test_try_onnx_cuda_does_not_preload_without_a_usable_driver(monkeypatch):
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort(["CUDAExecutionProvider"]))
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: False)
    preloads = []
    monkeypatch.setattr(gpu, "preload_wheel_cuda_libraries", lambda: preloads.append(1))

    assert gpu._try_onnx_cuda() is False
    assert preloads == []


def test_onnx_providers_preloads_when_torch_alone_answered_gpu_available(monkeypatch):
    # gpu_available() returns on torch and never reaches the ONNX probe.
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort(["CUDAExecutionProvider"]))
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    preloads = []
    monkeypatch.setattr(gpu, "preload_wheel_cuda_libraries", lambda: preloads.append(1))

    assert gpu.onnx_providers() == (["CUDAExecutionProvider", "CPUExecutionProvider"], "cuda")
    assert preloads == [1]
