"""Background removal using rembg with state-of-the-art BiRefNet models."""
import errno
import sys
import json
import os

from venv_state import broken_install_remedy


_OOM_MARKERS = (
    "out of memory",
    "not enough memory",
    "can't allocate memory",
    "cannot allocate memory",
    "[errno 12]",
    "unable to allocate",
    "failed to allocate",
    "cudaerrormemoryallocation",
    "cublas_status_alloc_failed",
    "bad_alloc",
    "memoryerror",
)
_HOST_OOM_MARKERS = (
    "not enough memory",
    "can't allocate memory",
    "cannot allocate memory",
    "[errno 12]",
    "unable to allocate",
    "bad_alloc",
    "memoryerror",
)
_MODEL_LOAD_ERROR_MARKERS = (
    "invalidprotobuf",
    "invalid_protobuf",
    "protobuf parsing failed",
    "invalidgraph",
    "invalid_graph",
    "no_suchfile",
    "nosuchfile",
    "file doesn't exist",
    "modelproto does not have a graph",
    "checksum",
    "hash of downloaded file",
    "does not match the known hash",
    "snapotter_allow_model_download",
)


def background_removal_import_message(detail):
    """The error for a background-removal import failure, with the fix.

    The dispatcher only runs this script once the bundle is recorded as
    installed, so a failed import means the install is partial or broken, not
    missing (NODE-4W). Reinstalling is the fix the user can act on, and
    venv_state says what to try when that does not help on this install.
    """
    return (
        f"Background removal is installed but its libraries did not load ({detail}). "
        + broken_install_remedy("Reinstall Background Removal from Settings > AI Features")
        + "."
    )


def emit_progress(percent, stage):
    print(json.dumps({"progress": percent, "stage": stage}), file=sys.stderr, flush=True)


def _is_oom(err):
    if isinstance(err, MemoryError):
        return True
    if isinstance(err, OSError) and err.errno == errno.ENOMEM:
        return True
    m = str(err).lower()
    return any(s in m for s in _OOM_MARKERS)


def _is_host_oom(err):
    if isinstance(err, MemoryError):
        return True
    if isinstance(err, OSError) and err.errno == errno.ENOMEM:
        return True
    m = str(err).lower()
    if any(s in m for s in _HOST_OOM_MARKERS):
        return True
    return "defaultcpuallocator" in m and _is_oom(err)


def _is_model_load_error(err):
    if isinstance(err, EOFError):
        return True
    if isinstance(err, OSError):
        return err.errno != errno.ENOMEM
    m = f"{type(err).__name__} {err}".lower()
    return any(s in m for s in _MODEL_LOAD_ERROR_MARKERS)


def _refine_edges(image_bytes, level):
    """Morphological mask refinement to reduce gray halos on edges.

    level: 1=light, 2=medium, 3=strong
    """
    import cv2
    import numpy as np
    from PIL import Image
    import io

    img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
    arr = np.array(img)
    alpha = arr[:, :, 3]

    kernel_size = 1 + level
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kernel_size, kernel_size))
    alpha = cv2.morphologyEx(alpha, cv2.MORPH_CLOSE, kernel)

    sigma = 0.3 + level * 0.3
    alpha = cv2.GaussianBlur(alpha, (0, 0), sigma)

    arr[:, :, 3] = alpha
    out = Image.fromarray(arr, "RGBA")
    buf = io.BytesIO()
    out.save(buf, format="PNG")
    return buf.getvalue()


def _decontaminate_edges(image_bytes):
    """Remove background color spill from semi-transparent edge pixels."""
    import numpy as np
    from PIL import Image
    import io

    img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
    arr = np.array(img, dtype=np.float32)
    alpha = arr[:, :, 3] / 255.0
    rgb = arr[:, :, :3]

    bg_mask = alpha < 0.04
    if not np.any(bg_mask):
        return image_bytes

    bg_color = np.zeros(3, dtype=np.float32)
    for c in range(3):
        channel = rgb[:, :, c]
        bg_pixels = channel[bg_mask]
        if len(bg_pixels) > 0:
            bg_color[c] = np.median(bg_pixels)

    edge_mask = (alpha > 0.04) & (alpha < 0.96)
    if not np.any(edge_mask):
        return image_bytes

    a = alpha[edge_mask, np.newaxis]
    fg = rgb[edge_mask]
    corrected = (fg - bg_color[np.newaxis, :] * (1.0 - a)) / np.maximum(a, 0.01)
    corrected = np.clip(corrected, 0, 255)
    rgb[edge_mask] = corrected

    arr[:, :, :3] = rgb
    result = np.clip(arr, 0, 255).astype(np.uint8)
    out = Image.fromarray(result, "RGBA")
    buf = io.BytesIO()
    out.save(buf, format="PNG")
    return buf.getvalue()


ALLOWED_MODELS = {
    "u2net",
    "isnet-general-use",
    "bria-rmbg",
    "birefnet-general-lite",
    "birefnet-portrait",
    "birefnet-general",
    "birefnet-matting",
    "birefnet-hr-matting",
}

# Free VRAM a model needs on CUDA, for the models that outgrow common cards.
# HR matting takes a fixed 2048x2048 fp32 input. On a 12 GB RTX 4070 it fails
# after filling about 11.6 GB whatever the provider options (arena strategy,
# cuDNN search, workspace cap, graph optimization level), and one CPU-provider
# run peaks at 21.5 GB RSS (#4744). 16 GiB is a floor from that evidence, not a
# measured CUDA peak (#4747): a bigger card that still runs short gets a plain
# allocation error, which the caller handles the same way.
_MIN_FREE_VRAM_BYTES = {"birefnet-hr-matting": 16 * 1024**3}


def _gpu_memory_shortfall(model, providers):
    """(needed, free) bytes when `model` cannot fit in free VRAM, else None.

    Evicts cached sessions first when that could make the difference, so a
    session kept from an earlier request never forces a lighter model. VRAM
    that can't be read returns None and the load is attempted as before.
    """
    needed = _MIN_FREE_VRAM_BYTES.get(model)
    if not needed or "CUDAExecutionProvider" not in providers:
        return None
    from session_cache import device_vram_bytes, evict_all

    total, free = device_vram_bytes()
    if total <= 0 or free >= needed:
        return None
    if total < needed:
        return needed, free
    if evict_all(f"making room for {model}"):
        total, free = device_vram_bytes()
        if total <= 0 or free >= needed:
            return None
    return needed, free


def _gpu_memory_shortfall_message(model, needed, free):
    # "out of memory" is what the API's isMemoryAllocError keys its lighter-model
    # retry on, and nothing here matches the dispatcher's CUDA-poison check.
    return (
        f"GPU out of memory: {model} needs about {needed / 1024**3:.0f} GB of free VRAM "
        f"and {free / 1024**3:.1f} GB is available"
    )


_matting_registered = False

def _register_matting_session(sessions_class):
    """Register the BiRefNet-matting ONNX session for Ultra quality mode."""
    global _matting_registered
    if _matting_registered:
        return
    _matting_registered = True

    import os
    import pooch
    from rembg.sessions.birefnet_general import BiRefNetSessionGeneral

    class BiRefNetMattingSession(BiRefNetSessionGeneral):
        @classmethod
        def download_models(cls, *args, **kwargs):
            fname = f"{cls.name(*args, **kwargs)}.onnx"
            target = os.path.join(cls.u2net_home(*args, **kwargs), fname)
            if not os.path.exists(target):
                from offline_guard import ensure_download_allowed
                ensure_download_allowed(f"Background removal model '{cls.name(*args, **kwargs)}'")
            pooch.retrieve(
                "https://github.com/ZhengPeng7/BiRefNet/releases/download/v1/BiRefNet-matting-epoch_100.onnx",
                None,  # Skip checksum for GitHub release assets
                fname=fname,
                path=cls.u2net_home(*args, **kwargs),
                progressbar=True,
            )
            return target

        @classmethod
        def name(cls, *args, **kwargs):
            return "birefnet-matting"

    sessions_class.append(BiRefNetMattingSession)

_hr_matting_registered = False

def _register_hr_matting_session(sessions_class):
    """Register the BiRefNet HR-matting ONNX session for 2048x2048 high-res matting."""
    global _hr_matting_registered
    if _hr_matting_registered:
        return
    _hr_matting_registered = True

    import os
    import pooch
    from rembg.sessions.birefnet_general import BiRefNetSessionGeneral

    class BiRefNetHRMattingSession(BiRefNetSessionGeneral):
        @classmethod
        def download_models(cls, *args, **kwargs):
            fname = f"{cls.name(*args, **kwargs)}.onnx"
            target = os.path.join(cls.u2net_home(*args, **kwargs), fname)
            if not os.path.exists(target):
                from offline_guard import ensure_download_allowed
                ensure_download_allowed(f"Background removal model '{cls.name(*args, **kwargs)}'")
            pooch.retrieve(
                "https://github.com/ZhengPeng7/BiRefNet/releases/download/v1/BiRefNet_HR-matting-epoch_135.onnx",
                None,
                fname=fname,
                path=cls.u2net_home(*args, **kwargs),
                progressbar=True,
            )
            return target

        @classmethod
        def name(cls, *args, **kwargs):
            return "birefnet-hr-matting"

        # rembg's BiRefNet predict feeds the model 1024x1024; the HR matting
        # model takes 2048x2048. Change only the size and keep rembg's predict:
        # the model outputs logits, and a hand-rolled predict once dropped the
        # sigmoid, leaving every subject half transparent (#1298).
        def normalize(self, img, mean, std, size, *args, **kwargs):
            return super().normalize(img, mean, std, (2048, 2048), *args, **kwargs)

    sessions_class.append(BiRefNetHRMattingSession)


def main():
    input_path = sys.argv[1]
    output_path = sys.argv[2]
    settings = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}

    from model_paths import ensure_rembg_model_home
    ensure_rembg_model_home()

    model = settings.get("model", "birefnet-general-lite")
    if model not in ALLOWED_MODELS:
        # JSON so the bridge forwards it to the server log; plain text is dropped.
        sys.stderr.write(
            json.dumps(
                {"warning": f"Unknown model '{model}', falling back to 'birefnet-general-lite'"}
            )
            + "\n"
        )
        sys.stderr.flush()
        model = "birefnet-general-lite"

    # Redirect stdout to stderr so library download/progress output
    # cannot contaminate our JSON result on stdout.
    stdout_fd = os.dup(1)
    os.dup2(2, 1)

    try:
        from rembg import remove, new_session
        from rembg.sessions import sessions_class
        from gpu import onnx_providers, record_execution_device

        # Register BiRefNet-matting (Ultra quality) if not already present
        _register_matting_session(sessions_class)
        _register_hr_matting_session(sessions_class)

        # Every built-in rembg session downloads its .onnx (pooch,
        # GitHub/HuggingFace) when it is missing from the rembg home dir;
        # strict offline mode blocks that fallback with a clear error.
        # Mirrors rembg's own home resolution.
        model_home = os.path.expanduser(
            os.getenv("U2NET_HOME", os.path.join(os.getenv("XDG_DATA_HOME", "~"), ".u2net"))
        )
        if not os.path.exists(os.path.join(model_home, f"{model}.onnx")):
            from offline_guard import ensure_download_allowed
            ensure_download_allowed(f"Background removal model '{model}'")

        emit_progress(10, "Loading model")

        from session_cache import evict_all, get_session, session_cost

        providers, device = onnx_providers()
        record_execution_device(device)
        model_path = os.path.join(model_home, f"{model}.onnx")
        shortfall = _gpu_memory_shortfall(model, providers)
        if shortfall is not None:
            from gpu import emit_info
            message = _gpu_memory_shortfall_message(model, *shortfall)
            emit_info(f"[remove-bg] {message}; not loading it so the caller can pick a lighter model")
            raise RuntimeError(message)
        try:
            session = get_session(
                model,
                providers,
                lambda: new_session(model, providers=providers),
                session_cost(model_path, providers),
            )
        except Exception as e:
            if (
                "CUDAExecutionProvider" in providers
                and not _is_host_oom(e)
                and not _is_model_load_error(e)
            ):
                session = None
                if _is_oom(e) and evict_all("GPU out of memory loading a session"):
                    # The cache was holding VRAM that is free now. Keep the GPU
                    # (and alpha matting, which CPU skips) instead of degrading.
                    try:
                        session = get_session(
                            model,
                            providers,
                            lambda: new_session(model, providers=providers),
                            session_cost(model_path, providers),
                        )
                    except Exception as retry_err:
                        e = retry_err
                if session is None:
                    from gpu import emit_info, ensure_execution_allowed
                    emit_info(f"GPU session failed ({e}), falling back to CPU")
                    ensure_execution_allowed("cpu")
                    cpu_providers = ["CPUExecutionProvider"]
                    session = get_session(
                        model,
                        cpu_providers,
                        lambda: new_session(model, providers=cpu_providers),
                        session_cost(model_path, cpu_providers),
                    )
                    device = "cpu"
            else:
                raise

        # Runs after a cache hit too: onnxruntime may have dropped CUDA when the
        # session was built, and the cached object is that same session.
        if device == "cuda":
            from gpu import session_device

            device = session_device(session, providers)
            if device == "cpu":
                # Cached under the CUDA key it would spend VRAM budget and serve
                # every later request on the CPU (#5376).
                from session_cache import forget

                forget(model, providers, "onnxruntime dropped CUDA")

        record_execution_device(device)

        emit_progress(25, "Model loaded")

        with open(input_path, "rb") as f:
            input_data = f.read()

        emit_progress(30, "Analyzing image")
        use_alpha_matting = device != "cpu"

        # remove() runs the whole model in one opaque call with no per-step
        # callback, so advance the bar in the background to show the job is
        # alive instead of freezing at 30% (#591).
        from progress_heartbeat import run_with_heartbeat

        def _remove():
            try:
                return remove(
                    input_data,
                    session=session,
                    alpha_matting=use_alpha_matting,
                    alpha_matting_foreground_threshold=240,
                    alpha_matting_background_threshold=10,
                )
            except Exception as e:
                if _is_oom(e):
                    evict_all("out of memory")
                    raise
                detail = str(e).strip() or type(e).__name__
                if use_alpha_matting:
                    sys.stderr.write(
                        json.dumps(
                            {
                                "warning": f"[remove-bg] Alpha matting failed ({detail}); retrying without alpha matting"
                            }
                        )
                        + "\n"
                    )
                    sys.stderr.flush()
                    try:
                        return remove(input_data, session=session, alpha_matting=False)
                    except Exception as retry_err:
                        if _is_oom(retry_err):
                            evict_all("out of memory")
                            raise
                        retry_detail = str(retry_err).strip() or type(retry_err).__name__
                        raise RuntimeError(
                            f"Background removal failed: {retry_detail}"
                        ) from retry_err
                raise RuntimeError(f"Background removal failed: {detail}") from e

        output_data = run_with_heartbeat(_remove, emit_progress, 30, 80, "Analyzing image")

        emit_progress(80, "Background removed")

        edge_refine = settings.get("edgeRefine", 0)
        decontaminate = settings.get("decontaminate", False)

        if edge_refine and edge_refine > 0:
            emit_progress(85, "Refining edges")
            output_data = _refine_edges(output_data, int(edge_refine))

        if decontaminate:
            emit_progress(90, "Removing color spill")
            output_data = _decontaminate_edges(output_data)

        # Always return transparent PNG. All background compositing
        # (solid color, gradient, blur, shadow) is handled by Node.js/Sharp.

        emit_progress(95, "Saving result")
        with open(output_path, "wb") as f:
            f.write(output_data)

        result = json.dumps({"success": True, "model": model, "device": device})

    except ImportError as e:
        detail = str(e).strip() or type(e).__name__
        print(json.dumps({"warning": f"[remove-bg] Import failed: {detail}"}), file=sys.stderr, flush=True)
        result = json.dumps(
            {
                "success": False,
                "error": background_removal_import_message(detail),
            }
        )
    except Exception as e:
        result = json.dumps({"success": False, "error": str(e).strip() or type(e).__name__})
    except BaseException:
        os.dup2(stdout_fd, 1)
        os.close(stdout_fd)
        raise

    # Restore original stdout and write only our JSON result
    os.dup2(stdout_fd, 1)
    os.close(stdout_fd)
    sys.stdout.write(result + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
