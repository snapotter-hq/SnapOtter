import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from sidecar_errors import build_error_envelope, describe_exception, redact  # noqa: E402

VECTORS = os.path.join(HERE, "..", "..", "..", "tests", "fixtures", "redact", "redact-message-vectors.json")


def test_redact_masks_paths_and_files():
    assert redact("open /data/uploads/9f/in.bin") == "open <path>"
    assert redact("cannot read family_photo.JPG") == "cannot read <file>"
    assert redact("torch 2.2.0 ok") == "torch 2.2.0 ok"


def test_redact_masks_every_root_the_node_redactor_masks():
    assert redact("open /Volumes/Photos/in.bin") == "open <path>"
    assert redact("open /volume1/photos/in.bin") == "open <path>"
    assert redact("open /private/var/in.bin") == "open <path>"
    assert redact("open /media/usb/in.bin") == "open <path>"
    assert redact("open /run/user/in.bin") == "open <path>"
    assert redact("open /storage/emulated/in.bin") == "open <path>"
    assert redact("open /scratch/in.bin") == "open <path>"
    assert redact("open /workspace/in.bin") == "open <path>"


def test_redact_masks_the_formats_the_node_redactor_masks():
    assert redact("cannot read holiday.HEIC") == "cannot read <file>"
    assert redact("cannot read clip.heif") == "cannot read <file>"
    assert redact("cannot read song.wma") == "cannot read <file>"
    assert redact("cannot read dump.jxl") == "cannot read <file>"
    assert redact("torch 2.2.0 ok") == "torch 2.2.0 ok"


def test_redact_matches_the_node_vectors():
    # The same vectors run in tests/unit/shared/redact-message-vectors.test.ts,
    # so the two redactors cannot drift apart without a failing test.
    with open(VECTORS, encoding="utf-8") as fh:
        vectors = json.load(fh)
    mismatches = [
        (v["input"], redact(v["input"]), v["expected"])
        for v in vectors
        if redact(v["input"]) != v["expected"]
    ]
    assert not mismatches, mismatches[:3]


def test_redact_renders_booleans_like_the_node_redactor():
    assert redact(False) == "false"
    assert redact(True) == "true"


def test_redact_masks_a_spaced_path_in_full():
    assert redact("open /Volumes/My Passport/vacation photo.jpg failed") == "open <path> failed"
    assert redact("open \\\\fileserver\\media\\My Photo.jpg failed") == "open <path> failed"


def test_envelope_shape_and_frames():
    try:
        raise RuntimeError("CUDA out of memory for /data/x.png")
    except RuntimeError as exc:
        env = build_error_envelope(exc)
    assert env["type"] == "RuntimeError"
    assert env["message"] == "CUDA out of memory for <path>"
    assert isinstance(env["frames"], list) and len(env["frames"]) >= 1
    top = env["frames"][-1]
    assert top["file"] == "test_sidecar_errors.py"
    assert isinstance(top["line"], int)
    assert top["func"] == "test_envelope_shape_and_frames"


def test_envelope_falls_back_to_exception_type_when_message_is_empty():
    try:
        raise MemoryError()
    except MemoryError as exc:
        env = build_error_envelope(exc)
    assert env["type"] == "MemoryError"
    assert env["message"] == "MemoryError"


def test_lookup_errors_keep_their_type_in_the_message():
    try:
        {}["tile"]
    except KeyError as exc:
        env = build_error_envelope(exc)
    assert env["message"] == "KeyError: 'tile'", env["message"]
    assert describe_exception(IndexError("list index out of range")) == (
        "IndexError: list index out of range"
    )
    assert describe_exception(RuntimeError("CUDA out of memory")) == "CUDA out of memory"
    assert describe_exception(KeyError()) == "KeyError"


if __name__ == "__main__":
    test_redact_masks_paths_and_files()
    test_redact_masks_every_root_the_node_redactor_masks()
    test_redact_masks_the_formats_the_node_redactor_masks()
    test_redact_matches_the_node_vectors()
    test_redact_masks_a_spaced_path_in_full()
    test_redact_renders_booleans_like_the_node_redactor()
    test_envelope_shape_and_frames()
    test_envelope_falls_back_to_exception_type_when_message_is_empty()
    test_lookup_errors_keep_their_type_in_the_message()
    print("ok")
