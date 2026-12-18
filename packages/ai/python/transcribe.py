"""Speech-to-text transcription using faster-whisper (CTranslate2)."""
import gc
import json
import os
import sys

from gpu import ctranslate2_gpu_available


MODELS_PATH = os.environ.get(
    "MODELS_PATH",
    os.path.join(os.environ.get("DATA_DIR", "/data"), "ai", "models"),
)


# Most to least preferred. Pascal and older GPUs report CUDA but cannot run
# float16 efficiently, and CTranslate2 refuses float16 there outright (NODE-49).
CUDA_COMPUTE_PREFERENCE = ("float16", "int8_float16", "int8_float32", "int8", "float32")
CPU_COMPUTE_PREFERENCE = ("int8", "int8_float32", "float32")

# Sizes the bundle can install and the settings may select. Only `small` ships
# with the transcription bundle; the others resolve to a model directory an
# operator added or to a Hugging Face download when that is explicitly enabled.
WHISPER_MODEL_SIZES = ("tiny", "base", "small", "medium")
DEFAULT_WHISPER_MODEL = "small"

# Progress while the segments stream: starts at the "Transcribing" frame and
# stops one point short of the final "Done" frame.
SEGMENT_PROGRESS_START = 20
SEGMENT_PROGRESS_END = 94
SEGMENT_PROGRESS_FALLBACK_CAP = 90


def pick_compute_type(device, supported):
    """The preferred compute type the device supports, or None when none match.

    `supported` is what ctranslate2.get_supported_compute_types(device) returned.
    """
    preference = CUDA_COMPUTE_PREFERENCE if device == "cuda" else CPU_COMPUTE_PREFERENCE
    available = set(supported or ())
    for compute_type in preference:
        if compute_type in available:
            return compute_type
    return None


def select_device_and_compute_type(ct2, cuda_available):
    """Pick (device, compute_type) for faster-whisper from what CTranslate2 reports.

    A GPU that supports none of the CUDA types falls back to the CPU instead of
    failing the job. "default" lets CTranslate2 choose when the probe itself fails.
    """
    if cuda_available:
        try:
            compute_type = pick_compute_type("cuda", ct2.get_supported_compute_types("cuda"))
        except Exception:
            compute_type = None
        if compute_type:
            return "cuda", compute_type
    try:
        compute_type = pick_compute_type("cpu", ct2.get_supported_compute_types("cpu"))
    except Exception:
        compute_type = None
    return "cpu", compute_type or "default"


def emit_progress(percent, stage):
    """Emit structured progress to stderr for bridge.ts to capture."""
    print(json.dumps({"progress": percent, "stage": stage}), file=sys.stderr, flush=True)


def normalize_whisper_model(value):
    """The selected size, defaulting to the bundled small model.

    Settings come through the route's enum, but the sidecar is also called from
    auto-subtitles and scripts, so an unknown size fails with a readable error
    instead of silently loading a different model than the caller asked for.
    """
    model = value or DEFAULT_WHISPER_MODEL
    if model not in WHISPER_MODEL_SIZES:
        raise ValueError(
            f"Unsupported transcription model {model!r}; expected one of "
            f"{', '.join(WHISPER_MODEL_SIZES)}"
        )
    return model


def whisper_model_dir(models_path, model):
    return os.path.join(models_path, f"faster-whisper-{model}")


def whisper_model_repo(model):
    return f"Systran/faster-whisper-{model}"


def segment_progress(segment_end, duration):
    """Progress percent for a segment ending `segment_end` seconds into `duration`.

    Whisper's segment `end` is the audio position, so this tracks how much of
    the file is done. Returns None when the container reported no duration, so
    the caller can fall back to counting segments.
    """
    if not duration or duration <= 0:
        return None
    ratio = max(0.0, min(segment_end / duration, 1.0))
    return int(SEGMENT_PROGRESS_START + (SEGMENT_PROGRESS_END - SEGMENT_PROGRESS_START) * ratio)


def is_cuda_oom(err):
    """True for CTranslate2's GPU allocation failures.

    CTranslate2 raises plain RuntimeErrors: "CUDA failed with error out of
    memory" from the allocator and CUBLAS_STATUS_ALLOC_FAILED from cuBLAS.
    """
    message = str(err).lower()
    return "out of memory" in message or "cublas_status_alloc_failed" in message


def run_with_cpu_fallback(run, device, compute_type, cpu_compute_type):
    """Call run(device, compute_type), retrying once on the CPU after a CUDA OOM.

    Whisper small needs about 1 GB of VRAM, and another process (the AI sidecar
    holding cached ONNX sessions, or an unrelated app on a shared card) can
    already have taken it. A slower transcription beats a failed job.
    """
    try:
        return run(device, compute_type)
    except Exception as e:
        if device != "cuda" or not is_cuda_oom(e):
            raise
        detail = str(e).strip() or type(e).__name__
        print(
            json.dumps({"warning": f"[transcribe] GPU out of memory ({detail}); retrying on the CPU"}),
            file=sys.stderr,
            flush=True,
        )
        from gpu import record_execution_device

        record_execution_device("cpu")
        gc.collect()
        return run("cpu", cpu_compute_type)


def main():
    input_path = sys.argv[1]
    settings = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}

    language = settings.get("language", "auto")
    # "task" is accepted for forward-compat but only "transcribe" is used today
    _task = settings.get("task", "transcribe")

    try:
        emit_progress(5, "Loading model")

        # Lazy import -- faster_whisper is only available when the
        # transcription bundle is installed; keeping it lazy lets
        # py_compile succeed without the dependency.
        from faster_whisper import WhisperModel

        model = normalize_whisper_model(settings.get("model"))
        model_dir = whisper_model_dir(MODELS_PATH, model)

        # When the selected model directory is absent, faster-whisper treats
        # the argument as a Hugging Face repo id and downloads it; strict
        # offline mode blocks that fallback with a clear error naming the size.
        from offline_guard import downloads_allowed, ensure_download_allowed
        if os.path.isdir(model_dir):
            model_ref = model_dir
        else:
            ensure_download_allowed(f"Whisper transcription model (faster-whisper-{model})")
            model_ref = whisper_model_repo(model)

        import ctranslate2
        device, compute_type = select_device_and_compute_type(
            ctranslate2, ctranslate2_gpu_available()
        )
        from gpu import record_execution_device

        record_execution_device(device)
        _, cpu_compute_type = select_device_and_compute_type(ctranslate2, False)
        lang_arg = None if language == "auto" else language

        def run(device, compute_type):
            model_runner = WhisperModel(
                model_ref,
                device=device,
                compute_type=compute_type,
                local_files_only=not downloads_allowed(),
            )

            emit_progress(SEGMENT_PROGRESS_START, "Transcribing")

            # The segments iterator decodes lazily, so a GPU allocation can
            # still fail while it is consumed; collect inside the retry.
            segments_iter, info = model_runner.transcribe(
                input_path,
                language=lang_arg,
                vad_filter=True,
            )
            duration = getattr(info, "duration", None) if info else None
            segments = []
            last_progress = SEGMENT_PROGRESS_START
            for seg in segments_iter:
                segments.append({
                    "start": round(seg.start, 3),
                    "end": round(seg.end, 3),
                    "text": seg.text.strip(),
                })
                percent = segment_progress(seg.end, duration)
                if percent is None:
                    # No container duration: keep the old count cadence so a
                    # file that still yields segments keeps moving toward 90.
                    if len(segments) % 5 != 0:
                        continue
                    percent = min(
                        SEGMENT_PROGRESS_START + len(segments), SEGMENT_PROGRESS_FALLBACK_CAP
                    )
                # One frame per percent: a segment can advance less than a point.
                if percent > last_progress:
                    last_progress = percent
                    emit_progress(percent, "Transcribing")
            return segments, info

        segments, info = run_with_cpu_fallback(run, device, compute_type, cpu_compute_type)

        detected_language = info.language if info else (language if language != "auto" else "en")

        emit_progress(95, "Done")

        full_text = " ".join(s["text"] for s in segments)

        print(json.dumps({
            "success": True,
            "language": detected_language,
            "segments": segments,
            "text": full_text,
        }))

    except Exception as e:
        print(json.dumps({"success": False, "error": str(e).strip() or type(e).__name__}))
        sys.exit(1)


if __name__ == "__main__":
    main()
