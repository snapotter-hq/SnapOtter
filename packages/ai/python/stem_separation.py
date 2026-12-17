"""Music stem separation with Demucs (htdemucs and htdemucs_ft).

Splits one stereo mix into stems. The Node side decodes the upload to raw
44.1 kHz stereo float32 with ffmpeg and encodes every stem the same way, so
this script needs no audio codec, no torchaudio and no lameenc. Weights load
from the directories the `stem-separation` bundle installs; nothing is fetched
at request time and the Hugging Face hub is never contacted.

Usage: stem_separation.py <input .f32le> <options JSON>
Options: {"model": "htdemucs"|"htdemucs_ft", "mode": "two-stem"|"four-stem",
          "outputDir": "<dir for the stem .f32le files>"}
Prints one JSON object on stdout:
{"success": true, "stems": [{"name": "vocals", "path": "..."}], ...}.
"""
import gc
import json
import os
import random
import sys

SAMPLE_RATE = 44100
CHANNELS = 2

# Model name to its bundle directory. The names are the only values the route
# accepts, so a request can never point the loader at another path.
MODEL_DIRS = {
    "htdemucs": "demucs-htdemucs",
    "htdemucs_ft": "demucs-htdemucs-ft",
}
DEFAULT_MODEL = "htdemucs"

FOUR_STEM_NAMES = ("drums", "bass", "other", "vocals")
TWO_STEM_NAMES = ("vocals", "accompaniment")
MODES = ("two-stem", "four-stem")

# Fractions of the job given to each phase; the separation owns the middle.
PROGRESS_LOADED = 10
PROGRESS_SEPARATED = 90

_MODELS_BASE = os.environ.get("MODELS_PATH", "/opt/models")


def emit_progress(percent, stage):
    """Emit structured progress to stderr for bridge.ts to capture."""
    print(json.dumps({"progress": percent, "stage": stage}), file=sys.stderr, flush=True)


def stem_names(mode):
    if mode == "four-stem":
        return FOUR_STEM_NAMES
    if mode == "two-stem":
        return TWO_STEM_NAMES
    raise ValueError(f"Unsupported stem mode {mode!r}; expected one of {', '.join(MODES)}")


def model_dir(model, models_base=None):
    if model not in MODEL_DIRS:
        raise ValueError(
            f"Unsupported separation model {model!r}; expected one of {', '.join(MODEL_DIRS)}"
        )
    return os.path.join(models_base or _MODELS_BASE, MODEL_DIRS[model])


def separation_progress(model_idx, models, segment_offset, length, stride):
    """Percent for a finished segment of one bag member.

    `segment_offset` is where the segment starts, in samples. The bag members run
    one after another, each over the whole track, so the fraction of the work done
    is (completed members + share of this member) / members.
    """
    if length <= 0 or models <= 0:
        return PROGRESS_LOADED
    within = min(1.0, (segment_offset + stride) / length)
    done = (model_idx + within) / models
    return int(PROGRESS_LOADED + (PROGRESS_SEPARATED - PROGRESS_LOADED) * min(1.0, done))


def split_stems(sources, source_names, mode):
    """Turn the model's per-source outputs into the requested stems.

    `sources` is indexed like `source_names`. Two-stem mode returns the vocals
    and the sum of every other source, which is what `demucs --two-stems` writes
    as no_vocals. Pure over anything that supports `+`, so it tests without torch.
    """
    names = stem_names(mode)
    by_name = dict(zip(source_names, sources))
    if "vocals" not in by_name:
        raise RuntimeError("The separation model has no vocals source")
    if mode == "four-stem":
        missing = [name for name in names if name not in by_name]
        if missing:
            raise RuntimeError(f"The separation model is missing sources: {', '.join(missing)}")
        return [(name, by_name[name]) for name in names]
    accompaniment = None
    for name in source_names:
        if name == "vocals":
            continue
        accompaniment = by_name[name] if accompaniment is None else accompaniment + by_name[name]
    return [("vocals", by_name["vocals"]), ("accompaniment", accompaniment)]


def is_cuda_oom(err):
    message = str(err).lower()
    return "out of memory" in message or "cublas_status_alloc_failed" in message


def load_bag(directory, name):
    """Build the model bag from the bundle's local files, as demucs.hf does from the hub."""
    import yaml
    from demucs.apply import BagOfModels
    from demucs.hf import load_safetensors_model

    bag_path = os.path.join(directory, f"{name}.yaml")
    if not os.path.isfile(bag_path):
        raise RuntimeError(
            f"The {name} model is missing at {directory}. Reinstall the "
            "stem-separation feature bundle from Settings."
        )
    with open(bag_path) as handle:
        bag = yaml.safe_load(handle)
    paths = [os.path.join(directory, f"{signature}.safetensors") for signature in bag["models"]]
    if not all(os.path.isfile(path) for path in paths):
        raise RuntimeError(
            f"The {name} model is incomplete at {directory}. Reinstall the "
            "stem-separation feature bundle from Settings."
        )
    models = [load_safetensors_model(path) for path in paths]
    loaded = BagOfModels(models, bag.get("weights"), bag.get("segment"))
    loaded.eval()
    return loaded


def normalise_in_place(mix):
    """Normalise a (channels, samples) mix like the demucs CLI, without a copy.

    Returns (mean, std) of the mono reference so the sources can be scaled back.
    The track is held once; a long mix is the biggest allocation in this script,
    so every step here works on the same buffer.
    """
    reference = mix.mean(0)
    mean = float(reference.mean())
    std = float(reference.std()) + 1e-8
    del reference
    mix -= mean
    mix /= std
    return mean, std


def denormalise_in_place(sources, mean, std):
    """Undo normalise_in_place on the model output, in the output's own buffer."""
    sources *= std
    sources += mean
    return sources


def separate(bag, mix, device, on_segment):
    """Run the bag over a normalised (channels, samples) float tensor, return the sources."""
    import torch
    from demucs.apply import apply_model

    # apply_model draws its time shifts from the stdlib RNG; seeding it makes the
    # same input produce the same stems.
    random.seed(0)
    torch.manual_seed(0)

    sources = apply_model(
        bag,
        mix[None],
        device=device,
        shifts=1,
        split=True,
        overlap=0.25,
        progress=False,
        callback=on_segment,
    )[0]
    return sources.cpu()


def write_stem(tensor, path):
    """Write one (channels, samples) float stem as interleaved little-endian float32.

    One stem at a time, so only a single extra copy of one stem is alive.
    """
    tensor.clamp_(-1.0, 1.0)
    interleaved = tensor.T.contiguous().numpy()
    if interleaved.dtype != "<f4":
        interleaved = interleaved.astype("<f4")
    interleaved.tofile(path)


def run(input_path, options):
    import numpy as np
    import torch

    model = options.get("model") or DEFAULT_MODEL
    mode = options.get("mode") or "two-stem"
    output_dir = options["outputDir"]
    stem_names(mode)
    directory = model_dir(model)

    emit_progress(5, "Loading model")
    bag = load_bag(directory, model)
    if "vocals" not in bag.sources:
        raise RuntimeError("The separation model has no vocals source")

    raw = np.fromfile(input_path, dtype="<f4")
    raw = raw[: raw.size - raw.size % CHANNELS]
    if raw.size < 2 * CHANNELS:
        raise ValueError("The audio has no samples to separate")
    # A float source can carry NaN or Inf; the model asserts on them.
    # In place, and the (channels, samples) tensor is a strided view of the same
    # buffer: the whole track is held once, not once per step.
    np.nan_to_num(raw, copy=False, nan=0.0, posinf=1.0, neginf=-1.0)
    mix = torch.from_numpy(raw.reshape(-1, CHANNELS)).T
    length = mix.shape[-1]
    segment = float(bag.segment) if getattr(bag, "segment", None) else 7.8
    stride = int(0.75 * SAMPLE_RATE * segment)

    def on_segment(state):
        if state.get("state") != "end":
            return
        emit_progress(
            separation_progress(
                state.get("model_idx_in_bag", 0),
                state.get("models", 1),
                state.get("segment_offset", 0),
                length,
                stride,
            ),
            "Separating stems",
        )

    from gpu import torch_gpu_available

    device = "cuda" if torch_gpu_available() else "cpu"
    mean, std = normalise_in_place(mix)
    emit_progress(PROGRESS_LOADED, "Separating stems")
    try:
        bag.to(device)
        sources = separate(bag, mix, device, on_segment)
    except Exception as err:
        if device != "cuda" or not is_cuda_oom(err):
            raise
        print(
            json.dumps({"warning": "[stem_separation] GPU out of memory; retrying on the CPU"}),
            file=sys.stderr,
            flush=True,
        )
        gc.collect()
        torch.cuda.empty_cache()
        bag.to("cpu")
        sources = separate(bag, mix, "cpu", on_segment)

    # The mix is no longer needed; free it before the stems are written.
    del mix, raw
    denormalise_in_place(sources, mean, std)

    emit_progress(PROGRESS_SEPARATED, "Writing stems")
    os.makedirs(output_dir, exist_ok=True)
    stems = []
    for name, tensor in split_stems(list(sources), list(bag.sources), mode):
        path = os.path.join(output_dir, f"{name}.f32le")
        write_stem(tensor, path)
        stems.append({"name": name, "path": path})
    return {
        "success": True,
        "model": model,
        "mode": mode,
        "sampleRate": SAMPLE_RATE,
        "channels": CHANNELS,
        "stems": stems,
    }


def main():
    input_path = sys.argv[1]
    options = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    try:
        result = run(input_path, options)
    except Exception as exc:  # noqa: BLE001 - report any load or inference failure
        print(json.dumps({"success": False, "error": str(exc).strip() or type(exc).__name__}))
        return 1
    emit_progress(95, "Done")
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
