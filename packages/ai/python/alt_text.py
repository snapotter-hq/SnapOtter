"""AI alt text generation with Salesforce BLIP image captioning.

Describes one image in a sentence suitable for an `alt` attribute. Runs the
local BLIP base model that the `blip-image-captioning` feature bundle installs;
the model directory is configurable so tests and non-standard installs can point
at their own copy. Never downloads at request time: a missing model is an error,
and a missing bundle is rejected earlier by the dispatcher's feature gate.

Usage: alt_text.py <input image> <options JSON>
Prints one JSON object on stdout: {"success": true, "caption": "..."}.
"""
import json
import os
import sys

# The bundle installs the HF snapshot here. MODELS_PATH is set by the Node
# bridge; /opt/models is the baked fallback used by the other AI scripts.
_MODELS_BASE = os.environ.get("MODELS_PATH", "/opt/models")
MODEL_DIR = os.environ.get(
    "BLIP_MODEL_DIR", os.path.join(_MODELS_BASE, "blip-image-captioning")
)

# Character caps keep the caption usable as alt text. Short is the default and
# fits a screen reader in one breath; detailed is for a scene that needs context.
LENGTH_CHAR_LIMITS = {"short": 80, "medium": 140, "detailed": 220}
# Generation budget in tokens. These are deliberately larger than the character
# cap's word count: BLIP pads and repeats, and the post-processor trims after.
LENGTH_TOKEN_LIMITS = {"short": 24, "medium": 48, "detailed": 72}

# Unconditional BLIP adds "a photography of" to almost every caption, which is
# noise in an alt attribute. Conditional mode asks for a fuller scene instead.
PREFIXES = (
    "a photography of ",
    "a photograph of ",
    "a photo of ",
    "an image of ",
    "a picture of ",
    "the image shows ",
    "this is ",
)
STYLE_PROMPTS = {
    "neutral": None,
    "descriptive": "a detailed photograph of",
}


def emit_progress(percent, stage):
    """Emit structured progress to stderr for bridge.ts to capture."""
    print(json.dumps({"progress": percent, "stage": stage}), file=sys.stderr, flush=True)


def generation_params(length, style):
    """Map the two settings onto BLIP generate() arguments.

    Returns (char_limit, kwargs, prompt). Pure so the length/style contract is
    testable without torch or the model.
    """
    if length not in LENGTH_CHAR_LIMITS:
        raise ValueError(f"unknown length: {length}")
    if style not in STYLE_PROMPTS:
        raise ValueError(f"unknown style: {style}")
    prompt = STYLE_PROMPTS[style]
    kwargs = {
        "max_length": LENGTH_TOKEN_LIMITS[length],
        "min_length": 4 if length == "short" else 8,
        "num_beams": 3,
        "no_repeat_ngram_size": 2,
    }
    return LENGTH_CHAR_LIMITS[length], kwargs, prompt


def _strip_prefix(text):
    lowered = text.lower()
    for prefix in PREFIXES:
        if lowered.startswith(prefix):
            return text[len(prefix) :]
    return text


def _truncate(text, char_limit):
    """Cut at the last sentence or word boundary inside char_limit.

    A caption sliced mid-word reads as a bug, so fall back to the previous
    boundary. Returns (text, truncated).
    """
    if len(text) <= char_limit:
        return text, False
    window = text[:char_limit]
    for separator in (". ", "! ", "? "):
        cut = window.rfind(separator)
        if cut > char_limit // 3:
            return window[: cut + 1].rstrip(), True
    cut = window.rfind(" ")
    if cut <= 0:
        return window.rstrip(), True
    return window[:cut].rstrip(), True


def _ensure_sentence(text):
    """Normalize punctuation to one closing stop, preserving ! and ?."""
    text = text.rstrip(" ,;:-")
    if not text:
        return text
    if text[-1] in ".!?":
        return text
    return f"{text}."


def postprocess_caption(raw, char_limit):
    """Turn a raw model caption into an alt-text sentence.

    Collapses whitespace, drops BLIP's "a photography of" opener, fixes the
    leading capital, removes space before punctuation, caps the length at a
    word or sentence boundary, and ensures a closing stop. Returns a dict with
    the final caption and whether it was shortened.
    """
    text = " ".join(str(raw or "").split())
    if not text:
        return {"caption": "", "truncated": False}
    text = _strip_prefix(text)
    text = text.strip(" \"'“”‘’")
    text = text.replace(" ,", ",").replace(" .", ".")
    text, truncated = _truncate(text, char_limit)
    if text:
        text = text[0].upper() + text[1:]
    text = _ensure_sentence(text)
    return {"caption": text, "truncated": truncated}


def _load_model():
    import torch
    from gpu import record_execution_device, torch_gpu_available

    if not os.path.isdir(MODEL_DIR):
        raise RuntimeError(
            f"BLIP caption model is missing at {MODEL_DIR}. Reinstall the "
            "blip-image-captioning feature bundle from Settings."
        )
    emit_progress(15, "Loading caption model")
    device = "cuda" if torch_gpu_available() else "cpu"
    record_execution_device(device)
    from transformers import BlipForConditionalGeneration, BlipProcessor

    processor = BlipProcessor.from_pretrained(MODEL_DIR, local_files_only=True)
    model = BlipForConditionalGeneration.from_pretrained(MODEL_DIR, local_files_only=True)
    model.to(device)
    model.eval()
    return torch, processor, model, device


def caption_image(input_path, length="short", style="neutral"):
    char_limit, generate_kwargs, prompt = generation_params(length, style)

    from PIL import Image

    torch, processor, model, device = _load_model()
    emit_progress(35, "Reading image")
    with Image.open(input_path) as opened:
        image = opened.convert("RGB")

    emit_progress(55, "Writing caption")
    inputs = processor(images=image, text=prompt, return_tensors="pt")
    inputs = {key: value.to(device) for key, value in inputs.items()}
    with torch.inference_mode():
        output = model.generate(**inputs, **generate_kwargs)
    raw = processor.decode(output[0], skip_special_tokens=True)

    emit_progress(90, "Cleaning up caption")
    result = postprocess_caption(raw, char_limit)
    result.update({"length": length, "style": style})
    return result


def main():
    input_path = sys.argv[1]
    options = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    length = options.get("length", "short")
    style = options.get("style", "neutral")

    try:
        result = caption_image(input_path, length=length, style=style)
    except ValueError as exc:
        print(json.dumps({"success": False, "error": str(exc)}))
        return 1
    except Exception as exc:  # noqa: BLE001 - report any load/inference failure
        print(json.dumps({"success": False, "error": f"Alt text generation failed: {exc}"}))
        return 1

    if not result["caption"]:
        print(
            json.dumps(
                {
                    "success": False,
                    "error": "The caption model returned an empty description. Try another image.",
                }
            )
        )
        return 1

    emit_progress(100, "Done")
    print(json.dumps({"success": True, **result}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
