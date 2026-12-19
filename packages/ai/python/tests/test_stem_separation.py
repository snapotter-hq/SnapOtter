"""Stem separation contracts that need neither torch nor the Demucs weights.

The pure helpers (stem naming, progress mapping, two-stem mixdown, model path
resolution) run on the CI shard that only has the test requirements. The real
separation runs only where the stem-separation bundle is installed.
"""
import importlib.util
import json
import os
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import stem_separation  # noqa: E402


# ── stem names ───────────────────────────────────────────────────────


def test_four_stem_mode_uses_the_demucs_source_names_in_model_order():
    assert stem_separation.stem_names("four-stem") == ("drums", "bass", "other", "vocals")


def test_two_stem_mode_is_vocals_and_accompaniment():
    assert stem_separation.stem_names("two-stem") == ("vocals", "accompaniment")


def test_unknown_mode_raises_instead_of_falling_back():
    with pytest.raises(ValueError):
        stem_separation.stem_names("six-stem")


# ── model paths ──────────────────────────────────────────────────────


def test_model_dirs_match_what_the_bundle_installs():
    assert stem_separation.model_dir("htdemucs", "/m") == "/m/demucs-htdemucs"
    assert stem_separation.model_dir("htdemucs_ft", "/m") == "/m/demucs-htdemucs-ft"


@pytest.mark.parametrize("name", ["mdx_extra_q", "mdx_q", "../etc", "", "htdemucs_6s"])
def test_models_outside_the_bundle_are_refused(name):
    # mdx_q and mdx_extra_q need diffq (CC BY-NC); none of these may load.
    with pytest.raises(ValueError):
        stem_separation.model_dir(name, "/m")


# ── two-stem mixdown ─────────────────────────────────────────────────


def test_two_stem_accompaniment_is_the_sum_of_everything_but_vocals():
    names = ["drums", "bass", "other", "vocals"]
    sources = [1, 10, 100, 1000]

    stems = dict(stem_separation.split_stems(sources, names, "two-stem"))

    assert stems["vocals"] == 1000
    assert stems["accompaniment"] == 111


def test_four_stem_returns_each_source_untouched():
    names = ["drums", "bass", "other", "vocals"]

    stems = stem_separation.split_stems([1, 2, 3, 4], names, "four-stem")

    assert stems == [("drums", 1), ("bass", 2), ("other", 3), ("vocals", 4)]


def test_a_model_without_vocals_is_an_error():
    with pytest.raises(RuntimeError):
        stem_separation.split_stems([1, 2], ["drums", "bass"], "two-stem")


def test_four_stem_needs_all_four_sources():
    with pytest.raises(RuntimeError):
        stem_separation.split_stems([1, 2], ["vocals", "drums"], "four-stem")


# ── progress ─────────────────────────────────────────────────────────


def test_progress_runs_from_loaded_to_separated():
    start = stem_separation.separation_progress(0, 1, 0, 1000, 100)
    end = stem_separation.separation_progress(0, 1, 1000, 1000, 100)
    assert stem_separation.PROGRESS_LOADED < start < end
    assert end == stem_separation.PROGRESS_SEPARATED


def test_progress_spans_every_model_in_a_bag():
    # Halfway through the second of four models is 37.5% of the work.
    mid = stem_separation.separation_progress(1, 4, 500, 1000, 0)
    first_done = stem_separation.separation_progress(0, 4, 1000, 1000, 0)
    second_done = stem_separation.separation_progress(1, 4, 1000, 1000, 0)
    assert first_done < mid < second_done


def test_progress_never_leaves_its_band():
    for model_idx in range(4):
        for offset in (0, 500, 10**9):
            percent = stem_separation.separation_progress(model_idx, 4, offset, 1000, 300)
            assert stem_separation.PROGRESS_LOADED <= percent <= stem_separation.PROGRESS_SEPARATED


def test_progress_survives_empty_audio():
    assert stem_separation.separation_progress(0, 1, 0, 0, 0) == stem_separation.PROGRESS_LOADED


# ── failure reporting ────────────────────────────────────────────────


def test_a_missing_model_reports_a_readable_error_instead_of_a_traceback(tmp_path):
    raw = tmp_path / "mix.f32le"
    raw.write_bytes(b"\x00" * 64)
    env = {**os.environ, "MODELS_PATH": str(tmp_path / "no-models")}

    proc = subprocess.run(
        [
            sys.executable,
            os.path.join(os.path.dirname(__file__), "..", "stem_separation.py"),
            str(raw),
            json.dumps({"model": "htdemucs", "mode": "two-stem", "outputDir": str(tmp_path / "o")}),
        ],
        capture_output=True,
        text=True,
        env=env,
    )

    assert proc.returncode == 1
    payload = json.loads(proc.stdout.strip().splitlines()[-1])
    assert payload["success"] is False
    assert payload["error"]


# ── memory: the track is held once ───────────────────────────────────


def _numpy():
    if importlib.util.find_spec("numpy") is None:
        pytest.skip("numpy is not installed in this environment")
    import numpy as np

    return np


def test_normalising_a_mix_works_in_place_without_a_full_copy():
    import tracemalloc

    np = _numpy()
    mix = (np.random.default_rng(0).standard_normal((2, 400_000)) * 0.3 + 0.1).astype("float32")
    original = mix.copy()
    tracemalloc.start()
    try:
        mean, std = stem_separation.normalise_in_place(mix)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()

    # The old path built (mix - mean) / std: two full-size copies (2x). In place,
    # the extra buffers are the mono reference and its numpy std temporary, about
    # one mix in total; torch needs less.
    assert peak < 1.25 * mix.nbytes
    assert abs(float(mix.mean(0).mean())) < 1e-3
    assert abs(float(mix.mean(0).std()) - 1.0) < 1e-3
    assert mean == pytest.approx(float(original.mean(0).mean()), abs=1e-4)


def test_denormalising_restores_the_levels_in_the_same_buffer():
    np = _numpy()
    mix = (np.random.default_rng(1).standard_normal((2, 50_000)) * 0.2 + 0.05).astype("float32")
    original = mix.copy()
    mean, std = stem_separation.normalise_in_place(mix)
    sources = mix[None].copy()
    out = stem_separation.denormalise_in_place(sources, mean, std)
    assert out is sources
    assert np.allclose(sources[0], original, atol=1e-4)


def test_a_float32_view_stays_float32_through_normalising():
    np = _numpy()
    raw = np.linspace(-0.5, 0.5, 40_000, dtype="<f4")
    mix = raw.reshape(-1, 2).T
    stem_separation.normalise_in_place(mix)
    assert mix.dtype == np.float32
    assert np.shares_memory(mix, raw)


# ── real separation (only where the bundle is installed) ─────────────


def _bundle_ready(model):
    # Plain skips, not importorskip: the strict-deps CI job reads "could not
    # import" skips as a broken install, and this bundle is not in that job.
    for module in ("numpy", "torch", "demucs"):
        if importlib.util.find_spec(module) is None:
            pytest.skip(f"{module} is not installed in this environment")
    base = os.environ.get("MODELS_PATH")
    if not base or not os.path.isdir(stem_separation.model_dir(model, base)):
        pytest.skip(f"{model} weights are not installed")
    return base


def test_separates_a_two_tone_mix_into_two_stems_that_sum_back_to_it(tmp_path):
    base = _bundle_ready("htdemucs")
    import numpy as np

    seconds = 8
    t = np.arange(44100 * seconds) / 44100
    tone = (0.3 * np.sin(2 * np.pi * 220 * t)).astype("<f4")
    stereo = np.stack([tone, tone], axis=1)
    raw = tmp_path / "mix.f32le"
    stereo.tofile(raw)
    out = tmp_path / "stems"

    proc = subprocess.run(
        [
            sys.executable,
            os.path.join(os.path.dirname(__file__), "..", "stem_separation.py"),
            str(raw),
            json.dumps({"model": "htdemucs", "mode": "two-stem", "outputDir": str(out)}),
        ],
        capture_output=True,
        text=True,
        env={**os.environ, "MODELS_PATH": base},
    )

    assert proc.returncode == 0, proc.stderr
    result = json.loads(proc.stdout.strip().splitlines()[-1])
    assert [s["name"] for s in result["stems"]] == ["vocals", "accompaniment"]
    parts = [np.fromfile(s["path"], dtype="<f4").reshape(-1, 2) for s in result["stems"]]
    assert parts[0].shape == stereo.shape
    # Vocals plus accompaniment reconstruct the mix (no stem is dropped or scaled).
    assert np.abs(parts[0] + parts[1] - stereo).max() < 0.05


def test_a_single_frame_of_audio_is_refused_with_a_readable_error(tmp_path):
    for module in ("numpy", "torch"):
        if importlib.util.find_spec(module) is None:
            pytest.skip(f"{module} is not installed in this environment")
    raw = tmp_path / "mix.f32le"
    raw.write_bytes(b"\x00" * 8)  # one stereo frame
    proc = subprocess.run(
        [
            sys.executable,
            os.path.join(os.path.dirname(__file__), "..", "stem_separation.py"),
            str(raw),
            json.dumps({"model": "htdemucs", "mode": "two-stem", "outputDir": str(tmp_path / "o")}),
        ],
        capture_output=True,
        text=True,
        env={**os.environ, "MODELS_PATH": str(tmp_path)},
    )
    payload = json.loads(proc.stdout.strip().splitlines()[-1])
    assert payload["success"] is False
    assert "no samples" in payload["error"] or "missing" in payload["error"]
