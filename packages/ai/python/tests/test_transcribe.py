"""Progress and model selection in transcribe.py (#4618).

The fakes live in transcribe_scenarios.py and are shared with
tests/unit/ai/transcribe-progress-model.test.ts, the CI gate: the runners have
python3 but no pytest. Keep both in step when a scenario changes.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

import transcribe_scenarios as scenarios  # noqa: E402


def test_progress_tracks_audio_position_not_segment_count():
    frames = [percent for percent, _stage in scenarios.progress_position()["frames"]]
    assert frames == [5, 20, 24, 38, 57, 86, 93, 95]


def test_long_file_keeps_climbing_instead_of_stalling_at_ninety():
    frames = [percent for percent, _stage in scenarios.progress_many_segments()["frames"]]
    assert frames[0] == 5
    assert frames[1] == 20
    assert frames[-1] == 95
    assert len(set(frames[1:-1])) > 40
    assert frames == sorted(frames)


def test_progress_emits_at_most_one_frame_per_percent():
    frames = scenarios.progress_rate_limit()["frames"]
    assert [frame for frame in frames if frame[1] == "Transcribing"] == [[20, "Transcribing"]]


def test_progress_falls_back_to_segment_count_without_duration():
    frames = [percent for percent, _stage in scenarios.progress_no_duration()["frames"]]
    assert frames == [5, 20, 25, 30, 95]


def test_default_model_is_the_bundled_small():
    inits = scenarios.model_default()["inits"]
    assert len(inits) == 1
    assert os.path.basename(inits[0]["modelRef"].rstrip("/\\")) == "faster-whisper-small"
    assert inits[0]["localFilesOnly"] is True


def test_explicit_local_model_is_loaded_from_its_directory():
    inits = scenarios.model_explicit_local()["inits"]
    assert len(inits) == 1
    assert os.path.basename(inits[0]["modelRef"].rstrip("/\\")) == "faster-whisper-medium"


def test_missing_model_uses_the_hugging_face_repo_only_when_downloads_are_allowed():
    inits = scenarios.model_download()["inits"]
    assert len(inits) == 1
    assert inits[0]["modelRef"] == "Systran/faster-whisper-base"
    assert inits[0]["localFilesOnly"] is False


def test_missing_model_offline_names_the_selected_size():
    result = scenarios.model_offline_missing()["result"]
    assert result["success"] is False
    assert "faster-whisper-base" in result["error"]
    assert "SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1" in result["error"]


def test_unknown_model_size_is_rejected():
    result = scenarios.model_unknown()["result"]
    assert result["success"] is False
    assert "Unsupported transcription model" in result["error"]
