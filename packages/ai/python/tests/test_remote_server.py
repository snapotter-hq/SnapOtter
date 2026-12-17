"""Tests for the remote AI sidecar HTTP server (issue #189)."""

import json
import os
import struct
import sys
import tempfile
import threading
import urllib.error
import urllib.request

import pytest

os.environ.setdefault("DISPATCHER_PROFILE", "docs")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import dispatcher  # noqa: E402
import gpu  # noqa: E402
import remote_server  # noqa: E402


def _pack_frame(header_obj, blobs=()):
    header_bytes = json.dumps(header_obj).encode("utf-8")
    return struct.pack(">I", len(header_bytes)) + header_bytes + b"".join(blobs)


def _unpack_frame(raw):
    assert len(raw) >= 4
    (header_len,) = struct.unpack(">I", raw[:4])
    assert len(raw) >= 4 + header_len
    header = json.loads(raw[4 : 4 + header_len].decode("utf-8"))
    tail = raw[4 + header_len :]
    outputs = []
    offset = 0
    for item in header.get("outputs", []):
        size = item["size"]
        outputs.append((item, tail[offset : offset + size]))
        offset += size
    assert offset == len(tail)
    return header, outputs


@pytest.fixture
def running_remote_server(tmp_path, monkeypatch):
    installed_file = tmp_path / "installed.json"
    installed_file.write_text(
        json.dumps(
            {
                "bundles": {
                    "background-removal": {
                        "version": "2.0.0",
                        "installedAt": "2026-01-01T00:00:00Z",
                        "models": ["birefnet-general-lite"],
                    },
                    "upscale-enhance": {
                        "version": "2.0.0",
                        "installedAt": "2026-01-01T00:00:00Z",
                        "models": ["RealESRGAN_x4plus"],
                    },
                    "ocr": {
                        "version": "legacy-ignored",
                        "installedAt": "2026-01-01T00:00:00Z",
                        "models": [],
                    },
                }
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(dispatcher, "INSTALLED_PATH", str(installed_file))
    monkeypatch.setattr(gpu, "gpu_available", lambda: True)
    monkeypatch.setattr(
        gpu,
        "gpu_frameworks_available",
        lambda: {"torch": True, "onnx": True, "ctranslate2": False},
    )

    server = remote_server.create_remote_server(
        host="127.0.0.1",
        port=0,
        token="secret-remote-token",
        max_request_bytes=2 * 1024 * 1024,
        installed_path=str(installed_file),
    )
    thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
    )
    thread.start()
    host, port = server.server_address[:2]
    base_url = f"http://{host}:{port}"
    try:
        yield server, base_url
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _http_request(url, method="GET", body=None, headers=None):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, dict(resp.headers.items()), resp.read()
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers.items()), err.read()


def test_canonical_ai_scripts_matches_dispatcher_allowlist():
    assert frozenset(remote_server._CANONICAL_AI_SCRIPTS) == (
        dispatcher.AI_ALLOWED_SCRIPTS - dispatcher.AI_LOCAL_ONLY_SCRIPTS
    )


def test_remote_server_never_advertises_a_local_only_script():
    assert dispatcher.AI_LOCAL_ONLY_SCRIPTS
    assert not (remote_server._REMOTE_ALLOWED_SCRIPTS & dispatcher.AI_LOCAL_ONLY_SCRIPTS)
    assert dispatcher.AI_LOCAL_ONLY_SCRIPTS <= dispatcher.AI_ALLOWED_SCRIPTS


def test_refuses_non_loopback_bind_without_token():
    with pytest.raises(ValueError, match="AI_REMOTE_TOKEN"):
        remote_server.create_remote_server(host="0.0.0.0", port=0, token="")


def test_livez_allows_unauthenticated_liveness_probe(running_remote_server):
    _, base_url = running_remote_server
    status, _, raw = _http_request(f"{base_url}/livez")
    assert status == 200
    assert json.loads(raw.decode("utf-8")) == {"status": "ok"}


@pytest.mark.parametrize(
    "auth_header",
    [
        None,
        "",
        "Basic dXNlcjpwYXNz",
        "Bearer",
        "Bearer wrong-token",
        "Bearer secret-remote-token-extra",
    ],
)
def test_rejects_missing_or_invalid_bearer_token_with_401(running_remote_server, auth_header):
    _, base_url = running_remote_server
    headers = {"Authorization": auth_header} if auth_header is not None else {}

    cap_status, _, cap_raw = _http_request(f"{base_url}/v1/capabilities", headers=headers)
    assert cap_status == 401
    assert json.loads(cap_raw.decode("utf-8"))["error"] == "unauthorized"

    frame = _pack_frame({"script": "remove_bg", "args": [], "files": []})
    run_headers = {**headers, "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE}
    run_status, _, run_raw = _http_request(
        f"{base_url}/v1/run", method="POST", body=frame, headers=run_headers
    )
    assert run_status == 401
    assert json.loads(run_raw.decode("utf-8"))["error"] == "unauthorized"


def test_capabilities_reports_installed_ai_bundles_gpu_and_memory(running_remote_server):
    _, base_url = running_remote_server
    status, _, raw = _http_request(
        f"{base_url}/v1/capabilities",
        headers={"Authorization": "Bearer secret-remote-token"},
    )
    assert status == 200
    payload = json.loads(raw.decode("utf-8"))
    assert payload["protocolVersion"] == 1
    assert payload["profile"] == "ai"
    assert sorted(payload["installedBundles"]) == ["background-removal", "upscale-enhance"]
    assert "ocr" not in payload["bundles"]
    assert payload["gpu"] is True
    assert payload["gpuFrameworks"] == {"torch": True, "onnx": True, "ctranslate2": False}
    assert "install_feature" not in payload["allowedScripts"]
    assert "doc_text" not in payload["allowedScripts"]
    assert "remove_bg" in payload["allowedScripts"]
    assert "upscale_video" not in payload["allowedScripts"]
    assert isinstance(payload["memory"]["totalBytes"], int)


@pytest.mark.parametrize(
    ("bad_script", "expected_error"),
    [
        ("install_feature", "script_not_allowed"),
        ("upscale_video", "script_local_only"),
        ("doc_text", "script_not_allowed"),
        ("doc_html_pdf", "script_not_allowed"),
        ("not_a_script", "script_not_allowed"),
        ("../install_feature", "invalid_script_name"),
        ("remove_bg.py", "invalid_script_name"),
        ("", "invalid_script_name"),
    ],
)
def test_run_rejects_disallowed_and_malformed_scripts_with_400(
    running_remote_server, bad_script, expected_error
):
    _, base_url = running_remote_server
    frame = _pack_frame({"script": bad_script, "args": [], "files": []})
    status, _, raw = _http_request(
        f"{base_url}/v1/run",
        method="POST",
        body=frame,
        headers={
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert status == 400
    body = json.loads(raw.decode("utf-8"))
    assert body["error"] == expected_error


@pytest.mark.parametrize(
    "unsafe_name",
    [
        "../evil.png",
        "..\\evil.png",
        "/etc/passwd",
        "subdir/input.png",
        "subdir\\input.png",
        ".",
        "..",
        "",
        "bad\x00name.png",
    ],
)
def test_run_refuses_path_traversal_in_input_or_output_filenames(
    running_remote_server, unsafe_name
):
    _, base_url = running_remote_server
    in_frame = _pack_frame(
        {
            "script": "remove_bg",
            "args": [
                {"kind": "input", "slot": "in_0", "filename": unsafe_name},
                {"kind": "output", "slot": "out_0", "filename": "out.png"},
            ],
            "files": [{"slot": "in_0", "filename": unsafe_name, "size": 4}],
        },
        blobs=(b"data",),
    )
    status, _, raw = _http_request(
        f"{base_url}/v1/run",
        method="POST",
        body=in_frame,
        headers={
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert status == 400
    assert json.loads(raw.decode("utf-8"))["error"] == "invalid_filename"

    out_frame = _pack_frame(
        {
            "script": "remove_bg",
            "args": [
                {"kind": "input", "slot": "in_0", "filename": "in.png"},
                {"kind": "output", "slot": "out_0", "filename": unsafe_name},
            ],
            "files": [{"slot": "in_0", "filename": "in.png", "size": 4}],
        },
        blobs=(b"data",),
    )
    out_status, _, out_raw = _http_request(
        f"{base_url}/v1/run",
        method="POST",
        body=out_frame,
        headers={
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert out_status == 400
    assert json.loads(out_raw.decode("utf-8"))["error"] == "invalid_filename"


def test_run_rejects_oversized_payload_with_413(running_remote_server):
    _, base_url = running_remote_server
    big_blob = b"x" * (2 * 1024 * 1024 + 64)
    frame = _pack_frame(
        {
            "script": "remove_bg",
            "args": [{"kind": "input", "slot": "in_0", "filename": "in.png"}],
            "files": [{"slot": "in_0", "filename": "in.png", "size": len(big_blob)}],
        },
        blobs=(big_blob,),
    )
    status, _, raw = _http_request(
        f"{base_url}/v1/run",
        method="POST",
        body=frame,
        headers={
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert status == 413
    assert json.loads(raw.decode("utf-8"))["error"] == "payload_too_large"


def test_run_binary_round_trip_and_unconditional_temp_cleanup(running_remote_server, monkeypatch):
    _, base_url = running_remote_server
    created_temp_dirs = []
    real_temp_dir = tempfile.TemporaryDirectory

    def tracking_temp_dir(*args, **kwargs):
        td = real_temp_dir(*args, **kwargs)
        created_temp_dirs.append(td.name)
        return td

    monkeypatch.setattr(tempfile, "TemporaryDirectory", tracking_temp_dir)

    def fake_run_script_main(script_name, args):
        assert script_name == "upscale"
        in_path, out_path, opts_raw = args
        opts = json.loads(opts_raw)
        with open(in_path, "rb") as f:
            source_bytes = f.read()
        assert source_bytes == b"\x89PNG\r\n\x1a\nFAKE_INPUT_BYTES"
        # Simulate upscale.py changing the output extension from .png to .jpg.
        final_out = out_path.rsplit(".", 1)[0] + ".jpg"
        output_payload = b"\xff\xd8\xff\xe0FAKE_JPEG_OUTPUT:" + opts["format"].encode("utf-8")
        with open(final_out, "wb") as f:
            f.write(output_payload)
        dispatcher.emit_progress(50, "Upscaling on remote GPU")
        return (
            json.dumps(
                {
                    "success": True,
                    "width": 128,
                    "height": 128,
                    "method": "realesrgan",
                    "format": "jpeg",
                    "output_path": final_out,
                }
            ),
            0,
        )

    monkeypatch.setattr(dispatcher, "_run_script_main", fake_run_script_main)

    input_bytes = b"\x89PNG\r\n\x1a\nFAKE_INPUT_BYTES"
    frame = _pack_frame(
        {
            "script": "upscale",
            "args": [
                {"kind": "input", "slot": "in_0", "filename": "input_upscale.png"},
                {"kind": "output", "slot": "out_0", "filename": "output_upscale.png"},
                {"kind": "literal", "value": json.dumps({"scale": 2, "format": "jpeg"})},
            ],
            "files": [
                {"slot": "in_0", "filename": "input_upscale.png", "size": len(input_bytes)}
            ],
        },
        blobs=(input_bytes,),
    )
    status, headers, raw = _http_request(
        f"{base_url}/v1/run",
        method="POST",
        body=frame,
        headers={
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert status == 200
    assert headers.get("Content-Type") == remote_server.BINARY_FRAME_CONTENT_TYPE
    resp_header, outputs = _unpack_frame(raw)
    assert resp_header["exitCode"] == 0
    assert "Upscaling on remote GPU" in resp_header["stderr"]
    parsed_stdout = json.loads(resp_header["stdout"])
    assert parsed_stdout["success"] is True
    assert parsed_stdout["format"] == "jpeg"
    assert len(outputs) == 1
    out_meta, out_bytes = outputs[0]
    assert out_meta["filename"] == "output_upscale.jpg"
    assert out_bytes == b"\xff\xd8\xff\xe0FAKE_JPEG_OUTPUT:jpeg"

    assert len(created_temp_dirs) == 1
    assert not os.path.exists(created_temp_dirs[0])


def test_run_cleans_up_temp_directory_when_handler_raises(running_remote_server, monkeypatch):
    _, base_url = running_remote_server
    created_temp_dirs = []
    real_temp_dir = tempfile.TemporaryDirectory

    def tracking_temp_dir(*args, **kwargs):
        td = real_temp_dir(*args, **kwargs)
        created_temp_dirs.append(td.name)
        return td

    monkeypatch.setattr(tempfile, "TemporaryDirectory", tracking_temp_dir)

    def crashing_run(_script_name, _args):
        raise RuntimeError("simulated CUDA explosion")

    monkeypatch.setattr(dispatcher, "_run_script_main", crashing_run)

    input_bytes = b"abc123"
    frame = _pack_frame(
        {
            "script": "remove_bg",
            "args": [
                {"kind": "input", "slot": "in_0", "filename": "in.png"},
                {"kind": "output", "slot": "out_0", "filename": "out.png"},
            ],
            "files": [{"slot": "in_0", "filename": "in.png", "size": len(input_bytes)}],
        },
        blobs=(input_bytes,),
    )
    status, _, raw = _http_request(
        f"{base_url}/v1/run",
        method="POST",
        body=frame,
        headers={
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert status == 200
    resp_header, outputs = _unpack_frame(raw)
    assert resp_header["exitCode"] == 1
    assert "simulated CUDA explosion" in resp_header["stdout"]
    assert outputs == []
    assert len(created_temp_dirs) == 1
    assert not os.path.exists(created_temp_dirs[0])
