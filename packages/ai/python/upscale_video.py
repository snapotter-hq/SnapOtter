"""Video upscaling: Real-ESRGAN over a directory of extracted frames.

The API decodes the clip to numbered PNG frames and encodes the results, with
the original audio copied across. This script is the middle step. It loads the
model once and runs every frame through it, so a 900-frame clip pays the load
cost once instead of 900 times (#1097). The model goes through session_cache
for the length of the clip, then is evicted: a warm video model would sit in
VRAM next to the image upscaler's own copy (#776).

Real-ESRGAN on a CPU runs minutes per frame, so this refuses to start without a
CUDA device rather than begin a job that cannot finish.
"""
import json
import os
import sys

import upscale
from upscale import (
    call_with_tile_errors,
    emit_progress,
    fallback_tile_size,
    is_oom_error,
    realesrgan_failure_message,
)

MODEL_KEY = "realesrgan-x4plus-video"
CUDA_PROVIDERS = ("CUDAExecutionProvider",)
FRAME_SUFFIX = ".png"

# Progress is reported on 5..95 so the API's own decode and encode steps own
# the two ends of the bar.
PROGRESS_START = 5
PROGRESS_END = 95

GPU_REQUIRED_MESSAGE = (
    "Video upscaling needs a GPU and none is available to the AI sidecar. "
    "A CPU run would not finish in any useful time."
)


class GpuRequiredError(Exception):
    pass


def frame_files(frames_dir):
    """Numbered PNG frames in playback order."""
    return sorted(
        os.path.join(frames_dir, name)
        for name in os.listdir(frames_dir)
        if name.lower().endswith(FRAME_SUFFIX)
    )


def frame_progress(done, total):
    """Percent after `done` of `total` frames, kept inside the 5..95 band."""
    if total <= 0:
        return PROGRESS_START
    span = PROGRESS_END - PROGRESS_START
    return PROGRESS_START + int(span * done / total)


def upscale_frames(frames, out_dir, enhance, emit=emit_progress):
    """Run `enhance` over each frame file, writing same-named PNGs to out_dir.

    `enhance` maps an RGB uint8 array to the upscaled array. Each input frame is
    deleted once its result is written, so the frames on disk peak near one
    clip's worth of output, not input plus output. Returns (count, width, height)
    of the results.
    """
    import numpy as np
    from PIL import Image

    os.makedirs(out_dir, exist_ok=True)
    total = len(frames)
    width = height = 0
    for index, path in enumerate(frames, start=1):
        with Image.open(path) as img:
            array = np.array(img.convert("RGB"))
        result = Image.fromarray(enhance(array))
        width, height = result.size
        # Level 1: these are scratch files, and zlib at the default level costs
        # more per 4K frame than the GPU spends on small clips.
        result.save(os.path.join(out_dir, os.path.basename(path)), compress_level=1)
        os.remove(path)
        emit(frame_progress(index, total), f"Upscaling frame {index} of {total}")
    return total, width, height


def make_enhancer(upsampler, scale, use_gpu):
    """Per-frame enhance with the same tile-size OOM retry the image tool has."""

    def enhance(array):
        try:
            return call_with_tile_errors(upsampler.enhance, array, outscale=scale)[0]
        except (RuntimeError, MemoryError, OSError) as oom_err:
            if not is_oom_error(oom_err):
                raise
            retry_tile = fallback_tile_size(upsampler.tile_size)
            if retry_tile >= upsampler.tile_size:
                raise
        # Retried after the handler exits: the caught error's traceback pins the
        # failed attempt's tensors. The smaller tile stays for later frames.
        if use_gpu:
            import torch

            torch.cuda.empty_cache()
        print(
            f"[upscale_video] OOM with tile={upsampler.tile_size}, retrying with tile={retry_tile}",
            file=sys.stderr,
            flush=True,
        )
        upsampler.tile_size = retry_tile
        return call_with_tile_errors(upsampler.enhance, array, outscale=scale)[0]

    return enhance


def load_upsampler():
    """The cached Real-ESRGAN model, loaded on first use. Raises GpuRequiredError without CUDA."""
    from gpu import torch_gpu_available
    from session_cache import get_session, session_cost

    if not torch_gpu_available():
        raise GpuRequiredError(GPU_REQUIRED_MESSAGE)
    if not os.path.exists(upscale.REALESRGAN_MODEL_PATH):
        raise FileNotFoundError(f"RealESRGAN model not found: {upscale.REALESRGAN_MODEL_PATH}")
    return get_session(
        MODEL_KEY,
        CUDA_PROVIDERS,
        lambda: upscale.build_upsampler(True),
        session_cost(upscale.REALESRGAN_MODEL_PATH, CUDA_PROVIDERS),
    )


def release_upsampler():
    """Drop the cached video model so its VRAM is free once the clip is done."""
    try:
        from session_cache import forget

        forget(MODEL_KEY, CUDA_PROVIDERS, "video upscale finished")
    except Exception:
        pass


def main():
    frames_dir = sys.argv[1]
    out_dir = sys.argv[2]
    settings = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
    scale = int(settings.get("scale", 2))

    # basicsr, realesrgan and torch print to stdout, which would corrupt the
    # JSON result; park fd 1 on stderr for the whole model run.
    stdout_fd = None
    try:
        stdout_fd = os.dup(1)
        os.dup2(2, 1)
    except OSError:
        stdout_fd = None
    sys.stdout = sys.stderr

    try:
        frames = frame_files(frames_dir)
        if not frames:
            raise ValueError("No frames to upscale")
        emit_progress(PROGRESS_START, "Loading AI model")
        upsampler = load_upsampler()
        count, width, height = upscale_frames(
            frames, out_dir, make_enhancer(upsampler, scale, True)
        )
        result = {
            "success": True,
            "frames": count,
            "width": width,
            "height": height,
            "scale": scale,
            "method": "realesrgan",
        }
    except GpuRequiredError as e:
        result = {"success": False, "error": str(e), "gpuRequired": True}
    except (ImportError, ModuleNotFoundError, RuntimeError, MemoryError) as e:
        import traceback

        print(json.dumps({"warning": f"[upscale_video] Real-ESRGAN failed: {e}"}), file=sys.stderr, flush=True)
        traceback.print_exc(file=sys.stderr)
        result = {"success": False, "error": realesrgan_failure_message(e)}
        if is_oom_error(e):
            try:
                from session_cache import evict_all

                evict_all("video upscale out of memory")
            except Exception:
                pass
    except Exception as e:
        from sidecar_errors import describe_exception

        result = {"success": False, "error": describe_exception(e)}
    finally:
        release_upsampler()
        if stdout_fd is not None:
            os.dup2(stdout_fd, 1)
            os.close(stdout_fd)
        sys.stdout = sys.__stdout__

    print(json.dumps(result), flush=True)
    # The GPU refusal is an input error the API maps to a 400. Exiting nonzero
    # would make the bridge report it as a sidecar bug instead.
    if not result["success"] and not result.get("gpuRequired"):
        sys.exit(1)


if __name__ == "__main__":
    main()
