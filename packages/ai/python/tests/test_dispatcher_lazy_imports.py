"""Contract tests for lazy ML framework imports in dispatcher.py (#2707)."""
import os
import subprocess
import sys
import types


def test_ai_profile_import_does_not_load_heavy_ml_frameworks():
    """Importing dispatcher with DISPATCHER_PROFILE=ai must not eagerly import ML libraries."""
    py_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    probe = r"""
import importlib.abc, os, sys

BLOCKED = {"torch", "torchvision", "mediapipe", "rembg", "PIL", "numpy", "onnxruntime", "ctranslate2"}
attempted = []

class Guard(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path, target=None):
        top = fullname.split(".")[0]
        if top in BLOCKED:
            attempted.append(fullname)
            raise ImportError(f"blocked eager import: {fullname}")
        return None

sys.meta_path.insert(0, Guard())
os.environ["DISPATCHER_PROFILE"] = "ai"
sys.path.insert(0, sys.argv[1])
import dispatcher  # noqa: F401
assert attempted == [], f"Unexpected eager imports: {attempted}"
"""
    result = subprocess.run(
        [sys.executable, "-c", probe, py_dir],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, f"stderr:\n{result.stderr}\nstdout:\n{result.stdout}"


def test_cleanup_after_request_skips_torch_when_not_loaded(monkeypatch):
    """_cleanup_after_request must not import torch if no script loaded it."""
    py_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    if py_dir not in sys.path:
        sys.path.insert(0, py_dir)
    import dispatcher

    monkeypatch.delitem(sys.modules, "torch", raising=False)
    dispatcher._cleanup_after_request()
    assert "torch" not in sys.modules


def test_cleanup_after_request_empties_cuda_cache_when_torch_loaded(monkeypatch):
    """_cleanup_after_request calls torch.cuda.empty_cache() when torch is already loaded."""
    py_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    if py_dir not in sys.path:
        sys.path.insert(0, py_dir)
    import dispatcher

    calls = []
    fake_cuda = types.SimpleNamespace(
        is_available=lambda: True,
        empty_cache=lambda: calls.append("empty_cache"),
    )
    fake_torch = types.SimpleNamespace(cuda=fake_cuda)
    monkeypatch.setitem(sys.modules, "torch", fake_torch)

    dispatcher._cleanup_after_request()
    assert calls == ["empty_cache"]
