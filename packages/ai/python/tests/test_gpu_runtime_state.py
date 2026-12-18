"""GPU runtime state: fallback warnings, health events, and strict GPU mode (#6561)."""
import io
import json
import sys
import types

import pytest

sys.path.insert(0, __import__("os").path.join(__import__("os").path.dirname(__file__), ".."))
import gpu  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_gpu_runtime(monkeypatch):
    for key in ("SNAPOTTER_GPU", "CUDA_VISIBLE_DEVICES", "AI_REQUIRE_GPU"):
        monkeypatch.delenv(key, raising=False)
    gpu.reset_runtime_state()
    yield
    gpu.reset_runtime_state()


def _events(capsys):
    return [
        json.loads(line)
        for line in capsys.readouterr().err.splitlines()
        if line.strip().startswith("{")
    ]


def test_last_execution_device_starts_unset_and_tracks_recorded_device(monkeypatch):
    assert gpu.last_execution_device() is None
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: False)

    gpu.record_execution_device("cpu")

    assert gpu.last_execution_device() == "cpu"


def test_cpu_fallback_when_gpu_expected_emits_one_warning_and_runtime_event(
    monkeypatch, capsys
):
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: True)

    gpu.record_execution_device("cpu")
    gpu.record_execution_device("cpu")

    events = _events(capsys)
    runtimes = [event["runtime"] for event in events if "runtime" in event]
    warnings = [event["warning"] for event in events if "warning" in event]
    assert runtimes == [
        {"device": "cpu", "gpuExpected": True, "gpuFallback": True}
    ]
    assert len(warnings) == 1
    assert "CUDA" in warnings[0] and "CPU" in warnings[0]


def test_cpu_only_host_is_not_reported_as_a_gpu_fallback(monkeypatch, capsys):
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: False)

    gpu.record_execution_device("cpu")

    events = _events(capsys)
    assert events == [
        {"runtime": {"device": "cpu", "gpuExpected": False, "gpuFallback": False}}
    ]


def test_snapotter_gpu_zero_is_not_a_fallback(monkeypatch, capsys):
    monkeypatch.setenv("SNAPOTTER_GPU", "0")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: True)

    gpu.record_execution_device("cpu")

    events = _events(capsys)
    assert events == [
        {"runtime": {"device": "cpu", "gpuExpected": False, "gpuFallback": False}}
    ]


def test_ai_require_gpu_fails_cpu_execution_with_clear_code(monkeypatch, capsys):
    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: False)

    with pytest.raises(gpu.GpuRequiredError) as excinfo:
        gpu.record_execution_device("cpu")

    assert str(excinfo.value).startswith("GPU_REQUIRED:")
    assert _events(capsys) == []
    assert gpu._runtime_state["device"] is None


def test_ai_require_gpu_overrides_snapotter_gpu_zero(monkeypatch):
    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: True)
    monkeypatch.setattr(gpu, "gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: False)

    assert gpu.gpu_expected() is True
    with pytest.raises(gpu.GpuRequiredError):
        gpu.record_execution_device("cpu")


def test_ai_require_gpu_allows_cuda_execution(monkeypatch, capsys):
    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)

    gpu.record_execution_device("cuda")

    events = _events(capsys)
    assert events == [
        {"runtime": {"device": "cuda", "gpuExpected": True, "gpuFallback": False}}
    ]


def test_safe_onnx_session_records_cpu_when_onnxruntime_drops_cuda(monkeypatch, capsys):
    class CpuOnlySession:
        def get_providers(self):
            return ["CPUExecutionProvider"]

    fake_ort = types.SimpleNamespace(
        get_available_providers=lambda: ["CUDAExecutionProvider", "CPUExecutionProvider"],
        InferenceSession=lambda *_args, **_kwargs: CpuOnlySession(),
    )
    monkeypatch.setitem(sys.modules, "onnxruntime", fake_ort)
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: True)
    monkeypatch.setattr(gpu, "onnx_providers", lambda: (["CUDAExecutionProvider", "CPUExecutionProvider"], "cuda"))
    monkeypatch.setattr("session_cache.forget", lambda *_args, **_kwargs: None)

    _session, device = gpu.safe_onnx_session("/tmp/model.onnx")

    assert device == "cpu"
    assert gpu.last_execution_device() == "cpu"
    events = _events(capsys)
    assert {"runtime": {"device": "cpu", "gpuExpected": True, "gpuFallback": True}} in events
    assert any("warning" in event for event in events)


def test_safe_onnx_session_refuses_cpu_fallback_in_strict_mode(monkeypatch):
    class CpuOnlySession:
        def get_providers(self):
            return ["CPUExecutionProvider"]

    fake_ort = types.SimpleNamespace(
        get_available_providers=lambda: ["CUDAExecutionProvider", "CPUExecutionProvider"],
        InferenceSession=lambda *_args, **_kwargs: CpuOnlySession(),
    )
    monkeypatch.setitem(sys.modules, "onnxruntime", fake_ort)
    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "onnx_providers", lambda: (["CUDAExecutionProvider", "CPUExecutionProvider"], "cuda"))
    monkeypatch.setattr("session_cache.forget", lambda *_args, **_kwargs: None)

    with pytest.raises(gpu.GpuRequiredError):
        gpu.safe_onnx_session("/tmp/model.onnx")


def test_remove_bg_refuses_cpu_fallback_in_strict_mode(tmp_path, monkeypatch, capsys):
    import remove_bg

    home = tmp_path / "u2net"
    home.mkdir()
    (home / "u2net.onnx").write_bytes(b"x" * 1024)
    monkeypatch.setenv("U2NET_HOME", str(home))
    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: True)
    monkeypatch.setattr(gpu, "onnx_providers", lambda: (["CPUExecutionProvider"], "cpu"))

    rembg_sessions_created = []
    rembg = types.ModuleType("rembg")
    rembg.new_session = lambda *_args, **_kwargs: (
        rembg_sessions_created.append(True) or object()
    )
    rembg.remove = lambda *_args, **_kwargs: b"png"
    sessions = types.ModuleType("rembg.sessions")
    sessions.sessions_class = []
    model_paths = types.ModuleType("model_paths")
    model_paths.ensure_rembg_model_home = lambda: None
    for name, module in (
        ("rembg", rembg),
        ("rembg.sessions", sessions),
        ("model_paths", model_paths),
    ):
        monkeypatch.setitem(sys.modules, name, module)
    monkeypatch.setattr(remove_bg, "_matting_registered", True)
    monkeypatch.setattr(remove_bg, "_hr_matting_registered", True)

    src = tmp_path / "in.png"
    src.write_bytes(b"img")
    out = tmp_path / "out.png"
    buf = io.StringIO()
    monkeypatch.setattr(
        sys, "argv", ["remove_bg.py", str(src), str(out), json.dumps({"model": "u2net"})]
    )
    monkeypatch.setattr(sys, "stdout", buf)

    remove_bg.main()

    payload = json.loads(buf.getvalue().strip().splitlines()[-1])
    assert payload["success"] is False
    assert payload["error"].startswith("GPU_REQUIRED:")
    assert not any("runtime" in event or "warning" in event for event in _events(capsys))
    assert rembg_sessions_created == []


def test_gif_remove_bg_does_not_swallow_gpu_required_from_session(monkeypatch):
    import gif_remove_bg
    import remove_bg

    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "_nvidia_device_visible", lambda: True)

    sessions = types.ModuleType("rembg.sessions")
    sessions.sessions_class = []
    monkeypatch.setitem(sys.modules, "rembg", types.ModuleType("rembg"))
    monkeypatch.setitem(sys.modules, "rembg.sessions", sessions)
    monkeypatch.setattr(remove_bg, "_register_matting_session", lambda _cls: None)
    monkeypatch.setattr(remove_bg, "_register_hr_matting_session", lambda _cls: None)

    calls = []

    def fake_cached_session(_model, providers):
        calls.append(tuple(providers))
        if list(providers) == ["CPUExecutionProvider"]:
            raise AssertionError("strict mode must not load a CPU session")
        return types.SimpleNamespace(
            inner_session=types.SimpleNamespace(
                get_providers=lambda: ["CPUExecutionProvider"]
            )
        )

    monkeypatch.setattr(gif_remove_bg, "_cached_session", fake_cached_session)

    with pytest.raises(gpu.GpuRequiredError):
        gif_remove_bg._create_session(
            "u2net", ["CUDAExecutionProvider", "CPUExecutionProvider"], "cuda"
        )

    assert calls == [("CUDAExecutionProvider", "CPUExecutionProvider")]


@pytest.mark.parametrize(
    ("settings", "step_attr", "step_error"),
    [
        (
            {"scratchRemoval": False, "faceEnhancement": True, "denoise": False, "colorize": False},
            "enhance_faces",
            "face",
        ),
        (
            {"scratchRemoval": False, "faceEnhancement": False, "denoise": False, "colorize": True},
            "colorize_bw",
            "colorize",
        ),
    ],
)
def test_restore_propagates_gpu_required_from_steps(
    tmp_path, monkeypatch, capsys, settings, step_attr, step_error
):
    import restore

    class FakeArray:
        shape = (100, 100, 3)

        def copy(self):
            return self

    monkeypatch.setattr(restore, "_IMPORT_ERROR", None)
    monkeypatch.setattr(
        restore,
        "cv2",
        types.SimpleNamespace(
            IMREAD_COLOR=1,
            COLOR_RGB2BGR=2,
            imread=lambda _path, _flags: FakeArray(),
            cvtColor=lambda image, _code: image,
            imwrite=lambda _path, _image: True,
        ),
    )
    monkeypatch.setattr(restore, "is_grayscale", lambda _image: step_error == "colorize")
    monkeypatch.setattr(restore, "DDCOLOR_MODEL_PATH", str(tmp_path / "in.png"))
    if step_error == "face":
        monkeypatch.setattr(
            restore,
            "enhance_faces",
            lambda *_args, **_kwargs: (_ for _ in ()).throw(gpu.GpuRequiredError()),
        )
    else:
        monkeypatch.setattr(
            gpu,
            "safe_onnx_session",
            lambda *_args, **_kwargs: (_ for _ in ()).throw(gpu.GpuRequiredError()),
        )
    monkeypatch.setenv("AI_REQUIRE_GPU", "1")
    monkeypatch.setattr(gpu, "gpu_disabled_by_env", lambda: False)
    monkeypatch.setattr(gpu, "onnx_gpu_available", lambda: True)
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)

    src = tmp_path / "in.png"
    src.write_bytes(b"img")
    out = tmp_path / "out.png"
    buf = io.StringIO()
    monkeypatch.setattr(sys, "argv", ["restore.py", str(src), str(out), json.dumps(settings)])
    monkeypatch.setattr(sys, "stdout", buf)

    with pytest.raises(SystemExit) as excinfo:
        restore.main()

    assert excinfo.value.code == 1
    payload = json.loads(buf.getvalue().strip())
    assert payload["success"] is False
    assert payload["error"].startswith("GPU_REQUIRED:")
    _events(capsys)
