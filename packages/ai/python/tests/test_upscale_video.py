"""Video upscaling runs Real-ESRGAN once per frame of a clip (#1097).

What these pin: the model is built once for a whole clip and again only after
the session cache lets go of it, frames come back in order with per-frame
progress, input frames are consumed, and a host without CUDA is refused rather
than started on a CPU.
"""

import importlib.util
import os
import sys
import types

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("PIL")
from PIL import Image  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import session_cache  # noqa: E402


def load_module():
    path = os.path.join(os.path.dirname(__file__), "..", "upscale_video.py")
    spec = importlib.util.spec_from_file_location("upscale_video_under_test", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def write_frames(directory, count, size=(4, 3)):
    os.makedirs(directory, exist_ok=True)
    for i in range(1, count + 1):
        Image.new("RGB", size, (i, i, i)).save(os.path.join(directory, f"f{i:06d}.png"))


def test_frames_are_listed_in_playback_order(tmp_path):
    mod = load_module()
    write_frames(str(tmp_path), 12)
    names = [os.path.basename(p) for p in mod.frame_files(str(tmp_path))]
    assert names == [f"f{i:06d}.png" for i in range(1, 13)]


def test_progress_stays_inside_the_band_the_api_expects():
    mod = load_module()
    assert mod.frame_progress(0, 10) == 5
    assert mod.frame_progress(10, 10) == 95
    values = [mod.frame_progress(i, 900) for i in range(901)]
    assert values == sorted(values)
    assert mod.frame_progress(1, 0) == 5


def test_every_frame_is_enhanced_reported_and_consumed(tmp_path):
    mod = load_module()
    frames_dir = str(tmp_path / "in")
    out_dir = str(tmp_path / "out")
    write_frames(frames_dir, 3)
    seen = []

    def enhance(array):
        seen.append(int(array[0, 0, 0]))
        return np.repeat(np.repeat(array, 2, axis=0), 2, axis=1)

    emitted = []
    count, width, height = mod.upscale_frames(
        mod.frame_files(frames_dir), out_dir, enhance, emit=lambda p, s: emitted.append((p, s))
    )

    assert (count, width, height) == (3, 8, 6)
    assert seen == [1, 2, 3]
    assert sorted(os.listdir(out_dir)) == ["f000001.png", "f000002.png", "f000003.png"]
    # Input frames are deleted as they are consumed, which bounds the job's disk.
    assert os.listdir(frames_dir) == []
    assert [s for _, s in emitted] == [
        "Upscaling frame 1 of 3",
        "Upscaling frame 2 of 3",
        "Upscaling frame 3 of 3",
    ]
    assert [p for p, _ in emitted] == sorted(p for p, _ in emitted)
    assert emitted[-1][0] == 95


def install_fake_gpu(monkeypatch, available):
    gpu = types.ModuleType("gpu")
    gpu.torch_gpu_available = lambda: available
    monkeypatch.setitem(sys.modules, "gpu", gpu)


def test_the_model_is_built_once_and_served_from_the_session_cache(tmp_path, monkeypatch):
    mod = load_module()
    install_fake_gpu(monkeypatch, True)
    weights = tmp_path / "RealESRGAN_x4plus.pth"
    weights.write_bytes(b"x" * 1024)
    monkeypatch.setattr(mod.upscale, "REALESRGAN_MODEL_PATH", str(weights))
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", str(10 * 1024 * 1024))
    session_cache.evict_all("test setup")

    built = []
    monkeypatch.setattr(mod.upscale, "build_upsampler", lambda use_gpu: built.append(use_gpu) or object())

    first = mod.load_upsampler()
    second = mod.load_upsampler()

    assert first is second
    assert built == [True]
    session_cache.evict_all("test teardown")


def test_a_host_without_cuda_is_refused_before_any_model_load(tmp_path, monkeypatch):
    mod = load_module()
    install_fake_gpu(monkeypatch, False)
    monkeypatch.setattr(
        mod.upscale, "build_upsampler", lambda use_gpu: pytest.fail("loaded a model on CPU")
    )

    with pytest.raises(mod.GpuRequiredError) as raised:
        mod.load_upsampler()

    assert "needs a GPU" in str(raised.value)


def test_main_reports_the_gpu_refusal_as_a_failed_json_result(tmp_path, monkeypatch, capfd):
    mod = load_module()
    install_fake_gpu(monkeypatch, False)
    frames_dir = str(tmp_path / "in")
    write_frames(frames_dir, 1)
    monkeypatch.setattr(sys, "argv", ["upscale_video.py", frames_dir, str(tmp_path / "out"), '{"scale": 2}'])

    # Exits 0: the API maps this refusal to a 400, and a nonzero exit would
    # reach it as a sidecar crash instead.
    mod.main()

    out = capfd.readouterr().out.strip().splitlines()[-1]
    assert '"success": false' in out
    assert "Video upscaling needs a GPU" in out
    # The refused run must not have consumed the frames.
    assert len(os.listdir(frames_dir)) == 1


def test_the_model_is_evicted_from_the_session_cache_when_the_clip_is_done(tmp_path, monkeypatch, capfd):
    mod = load_module()
    install_fake_gpu(monkeypatch, True)
    weights = tmp_path / "RealESRGAN_x4plus.pth"
    weights.write_bytes(b"x" * 1024)
    monkeypatch.setattr(mod.upscale, "REALESRGAN_MODEL_PATH", str(weights))
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", str(10 * 1024 * 1024))
    session_cache.evict_all("test setup")

    built = []

    class FakeUpsampler:
        tile_size = 0

        def enhance(self, array, outscale):
            return array, None

    monkeypatch.setattr(
        mod.upscale, "build_upsampler", lambda use_gpu: built.append(use_gpu) or FakeUpsampler()
    )
    frames_dir = str(tmp_path / "in")
    write_frames(frames_dir, 2)
    monkeypatch.setattr(sys, "argv", ["upscale_video.py", frames_dir, str(tmp_path / "out"), '{"scale": 1}'])

    mod.main()
    capfd.readouterr()

    # Nothing cached once the clip is done, so the next load builds afresh
    # instead of a second warm copy sitting beside the image upscaler's.
    assert session_cache.evict_all("probe") is False
    mod.load_upsampler()
    assert built == [True, True]
    session_cache.evict_all("test teardown")
