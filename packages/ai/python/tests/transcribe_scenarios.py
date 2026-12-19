"""Fakes and scenarios for transcribe.py progress and model selection (#4618).

Shared by two harnesses so the fake WhisperModel and CTranslate2 have one owner:
  - test_transcribe.py drives it under pytest (local depth);
  - tests/unit/ai/transcribe-progress-model.test.ts spawns
    `python3 transcribe_scenarios.py <scenario>` and reads the JSON on stdout.
    That one is the CI gate: the runners have python3 but no pytest.

No pytest import in this module, on purpose.
"""

import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import types

PYTHON_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, PYTHON_DIR)


class FakeSegment:
    def __init__(self, start, end, text="hello"):
        self.start = start
        self.end = end
        self.text = text


class FakeInfo:
    def __init__(self, duration, language="en"):
        self.duration = duration
        self.language = language


class FakeWhisperModel:
    """Stands in for faster_whisper.WhisperModel and records how it was built."""

    segments = []
    info = None
    inits = []

    def __init__(self, model_ref, device, compute_type, local_files_only):
        type(self).inits.append(
            {
                "modelRef": model_ref,
                "device": device,
                "computeType": compute_type,
                "localFilesOnly": local_files_only,
            }
        )

    def transcribe(self, _path, language=None, vad_filter=None):
        return iter(type(self).segments), type(self).info


def _supported_compute_types(device):
    if device == "cuda":
        return {"float16", "int8_float32", "float32"}
    return {"int8", "int8_float32", "float32"}


def _load_transcribe(gpu_available):
    gpu_mod = types.ModuleType("gpu")
    gpu_mod.record_execution_device = lambda _device: None
    gpu_mod.ensure_execution_allowed = lambda _device: None
    gpu_mod.GpuRequiredError = type("GpuRequiredError", (RuntimeError,), {})
    gpu_mod.ctranslate2_gpu_available = lambda: gpu_available
    sys.modules["gpu"] = gpu_mod
    path = os.path.join(PYTHON_DIR, "transcribe.py")
    spec = importlib.util.spec_from_file_location("transcribe_scenario_target", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def _parse_frames(stderr):
    frames = []
    for line in stderr.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            parsed = json.loads(line)
        except ValueError:
            continue
        if isinstance(parsed.get("progress"), int) and isinstance(parsed.get("stage"), str):
            frames.append([parsed["progress"], parsed["stage"]])
    return frames


def run(
    segments,
    duration,
    settings=None,
    model_dirs=("small",),
    downloads=False,
    gpu=False,
):
    """Run transcribe.main() against fake engines and return what it did.

    `model_dirs` are the faster-whisper-<size> directories that exist under the
    temporary MODELS_PATH; anything else is treated as missing.
    """
    saved_modules = {name: sys.modules.get(name) for name in ("gpu", "faster_whisper", "ctranslate2")}
    saved_download = os.environ.get("SNAPOTTER_ALLOW_MODEL_DOWNLOAD")
    FakeWhisperModel.segments = segments
    FakeWhisperModel.info = FakeInfo(duration)
    FakeWhisperModel.inits = []

    try:
        with tempfile.TemporaryDirectory() as tmp:
            models_path = os.path.join(tmp, "models")
            os.makedirs(models_path)
            for size in model_dirs:
                os.makedirs(os.path.join(models_path, f"faster-whisper-{size}"))

            sys.modules["faster_whisper"] = types.SimpleNamespace(WhisperModel=FakeWhisperModel)
            sys.modules["ctranslate2"] = types.SimpleNamespace(
                get_supported_compute_types=_supported_compute_types
            )
            os.environ["SNAPOTTER_ALLOW_MODEL_DOWNLOAD"] = "1" if downloads else "0"

            transcribe = _load_transcribe(gpu_available=gpu)
            transcribe.MODELS_PATH = models_path

            sys.argv = [
                "transcribe.py",
                os.path.join(tmp, "audio-16k.wav"),
                json.dumps(settings or {}),
            ]
            stderr = io.StringIO()
            stdout = io.StringIO()
            with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(stdout):
                try:
                    transcribe.main()
                except SystemExit:
                    pass

            result = None
            if stdout.getvalue().strip():
                result = json.loads(stdout.getvalue())
            return {
                "frames": _parse_frames(stderr.getvalue()),
                "result": result,
                "inits": FakeWhisperModel.inits,
            }
    finally:
        for name, module in saved_modules.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module
        if saved_download is None:
            os.environ.pop("SNAPOTTER_ALLOW_MODEL_DOWNLOAD", None)
        else:
            os.environ["SNAPOTTER_ALLOW_MODEL_DOWNLOAD"] = saved_download


def _segments_with_ends(ends):
    return [FakeSegment(start=end - 1, end=end) for end in ends]


def progress_position():
    """Five segments spread across a 30 minute file."""
    return run(_segments_with_ends([100, 450, 900, 1620, 1799]), duration=1800)


def progress_many_segments():
    """532 segments, the QA file's shape: progress must climb all the way."""
    count = 532
    ends = [(i + 1) * 1800 / count for i in range(count)]
    return run(_segments_with_ends(ends), duration=1800)


def progress_rate_limit():
    """Ten segments inside one second of a ten minute file: one percent."""
    ends = [(i + 1) / 10 for i in range(10)]
    return run(_segments_with_ends(ends), duration=600)


def progress_no_duration():
    """Without duration the sidecar falls back to the segment-count ramp."""
    ends = [float(i + 1) for i in range(10)]
    return run(_segments_with_ends(ends), duration=None)


def model_default():
    return run([FakeSegment(0, 1)], duration=1)


def model_explicit_local():
    return run(
        [FakeSegment(0, 1)],
        duration=1,
        settings={"model": "medium"},
        model_dirs=("small", "medium"),
    )


def model_download():
    return run([FakeSegment(0, 1)], duration=1, settings={"model": "base"}, downloads=True)


def model_offline_missing():
    return run([FakeSegment(0, 1)], duration=1, settings={"model": "base"})


def model_unknown():
    return run([FakeSegment(0, 1)], duration=1, settings={"model": "huge"})


SCENARIOS = {
    "progress-position": progress_position,
    "progress-many-segments": progress_many_segments,
    "progress-rate-limit": progress_rate_limit,
    "progress-no-duration": progress_no_duration,
    "model-default": model_default,
    "model-explicit-local": model_explicit_local,
    "model-download": model_download,
    "model-offline-missing": model_offline_missing,
    "model-unknown": model_unknown,
}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in SCENARIOS:
        print(json.dumps({"error": f"usage: {sys.argv[0]} <{'|'.join(SCENARIOS)}>"}))
        return 2
    print(json.dumps(SCENARIOS[sys.argv[1]]()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
