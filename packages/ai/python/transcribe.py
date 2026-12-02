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

        model_dir = os.path.join(MODELS_PATH, "faster-whisper-small")

        # When the bundled model dir is absent, faster-whisper treats the
        # argument as a Hugging Face repo id and downloads it; strict offline
        # mode blocks that fallback with a clear error.
        from offline_guard import downloads_allowed, ensure_download_allowed
        if not os.path.isdir(model_dir):
            ensure_download_allowed("Whisper transcription model (faster-whisper-small)")

        import ctranslate2
        device, compute_type = select_device_and_compute_type(
            ctranslate2, ctranslate2_gpu_available()
        )
        _, cpu_compute_type = select_device_and_compute_type(ctranslate2, False)
        lang_arg = None if language == "auto" else language

        def run(device, compute_type):
            model = WhisperModel(
                model_dir,
                device=device,
                compute_type=compute_type,
                local_files_only=not downloads_allowed(),
            )

            emit_progress(20, "Transcribing")

            # The segments iterator decodes lazily, so a GPU allocation can
            # still fail while it is consumed; collect inside the retry.
            segments_iter, info = model.transcribe(
                input_path,
                language=lang_arg,
                vad_filter=True,
            )
            segments = []
            for seg in segments_iter:
                segments.append({
                    "start": round(seg.start, 3),
                    "end": round(seg.end, 3),
                    "text": seg.text.strip(),
                })
                if len(segments) % 5 == 0:
                    emit_progress(min(20 + len(segments), 90), "Transcribing")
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
