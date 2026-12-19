"""Tests for the remote AI sidecar HTTP server (issue #189)."""

import contextlib
import errno
import http.client
import json
import logging
import os
import signal
import socket
import struct
import sys
import tempfile
import threading
import time
import types
import urllib.error
import urllib.request
import warnings

import pytest

os.environ.setdefault("DISPATCHER_PROFILE", "docs")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import dispatcher  # noqa: E402
import gpu  # noqa: E402
import remote_ocr  # noqa: E402
import remote_server  # noqa: E402
import session_cache  # noqa: E402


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


# Long enough that a client which sends at once is never cut off on a busy
# runner, short enough that the stalled-client tests stay quick.
STALL_TIMEOUT_S = 1.0


@contextlib.contextmanager
def _serving(tmp_path, monkeypatch, **server_kwargs):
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
        **server_kwargs,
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


@pytest.fixture
def running_remote_server(tmp_path, monkeypatch):
    with _serving(tmp_path, monkeypatch) as served:
        yield served


@pytest.fixture
def impatient_remote_server(tmp_path, monkeypatch):
    with _serving(tmp_path, monkeypatch, read_timeout_s=STALL_TIMEOUT_S) as served:
        yield served


def _read_until_closed(client):
    chunks = []
    while True:
        piece = client.recv(65536)
        if not piece:
            return b"".join(chunks)
        chunks.append(piece)


def _send_and_read_until_closed(server, payload):
    """Everything the worker sends before it closes the connection."""
    address = ("127.0.0.1", server.server_address[1])
    # The client's own timeout only bounds a failing run: a worker that never
    # hangs up fails here instead of blocking the suite.
    with socket.create_connection(address, timeout=10 * STALL_TIMEOUT_S) as client:
        if payload:
            client.sendall(payload)
        return _read_until_closed(client)


def _drip_and_read_until_closed(server, head, drip, interval):
    """Send head, then one byte every interval, and wait for the worker to close."""
    address = ("127.0.0.1", server.server_address[1])
    deadline_s = 4 * STALL_TIMEOUT_S
    stop = threading.Event()
    with socket.create_connection(address, timeout=deadline_s) as client:
        client.sendall(head)

        def sender():
            index = 0
            while not stop.is_set():
                try:
                    client.sendall(drip[index % len(drip) : index % len(drip) + 1])
                except OSError:
                    return
                index += 1
                if stop.wait(interval):
                    return

        send_thread = threading.Thread(target=sender, daemon=True)
        send_thread.start()
        start = time.monotonic()
        raw = b""
        closed = False
        try:
            client.settimeout(deadline_s)
            while time.monotonic() - start < deadline_s:
                try:
                    piece = client.recv(65536)
                except (TimeoutError, socket.timeout):
                    break
                except ConnectionResetError:
                    closed = True
                    break
                if not piece:
                    closed = True
                    break
                raw += piece
        finally:
            stop.set()
            send_thread.join(timeout=2.0)
        return raw, closed, time.monotonic() - start


def _split_response(raw):
    assert raw, "the worker closed the connection without answering"
    head, _, body = raw.partition(b"\r\n\r\n")
    return int(head.split(b" ", 2)[1]), body


def _response_headers(raw):
    head = raw.partition(b"\r\n\r\n")[0].decode("latin-1")
    return dict(line.split(": ", 1) for line in head.split("\r\n")[1:])


def _run_request_head(content_length, *, token="secret-remote-token"):
    return (
        b"POST /v1/run HTTP/1.1\r\nHost: worker\r\n"
        + f"Authorization: Bearer {token}\r\n".encode()
        + f"Content-Type: {remote_server.BINARY_FRAME_CONTENT_TYPE}\r\n".encode()
        + f"Content-Length: {content_length}\r\n\r\n".encode()
    )


def _remove_bg_frame(input_bytes=b"abc123"):
    return _pack_frame(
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


def _http_request(url, method="GET", body=None, headers=None):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, dict(resp.headers.items()), resp.read()
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers.items()), err.read()


RUN_HEADERS = {
    "Authorization": "Bearer secret-remote-token",
    "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
}


def _post_run(base_url, frame):
    return _http_request(f"{base_url}/v1/run", method="POST", body=frame, headers=RUN_HEADERS)


def test_canonical_ai_scripts_matches_dispatcher_allowlist():
    assert frozenset(remote_server._CANONICAL_AI_SCRIPTS) == (
        dispatcher.AI_ALLOWED_SCRIPTS - dispatcher.AI_LOCAL_ONLY_SCRIPTS
    )


def test_remote_server_never_advertises_a_local_only_script():
    assert dispatcher.AI_LOCAL_ONLY_SCRIPTS
    assert not (remote_server._REMOTE_ALLOWED_SCRIPTS & dispatcher.AI_LOCAL_ONLY_SCRIPTS)
    assert dispatcher.AI_LOCAL_ONLY_SCRIPTS <= dispatcher.AI_ALLOWED_SCRIPTS


def test_local_only_scripts_bundles_are_not_advertised_remotely():
    assert "stem-separation" not in remote_server._AI_BUNDLE_IDS
    assert "upscale-enhance" in remote_server._AI_BUNDLE_IDS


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


def test_the_read_timeout_is_on_by_default(running_remote_server):
    server, _ = running_remote_server
    assert server.read_timeout_s == remote_server.DEFAULT_READ_TIMEOUT_S
    # Node's default agent drops an idle socket after 5 seconds, and the worker
    # has to be the slower of the two.
    assert remote_server.DEFAULT_READ_TIMEOUT_S > 5


def test_hangs_up_on_a_client_that_never_sends_a_request(impatient_remote_server):
    server, _ = impatient_remote_server
    assert _send_and_read_until_closed(server, b"") == b""


def test_hangs_up_on_a_client_that_stalls_inside_its_headers(impatient_remote_server):
    server, _ = impatient_remote_server
    half_a_request = b"GET /v1/capabilities HTTP/1.1\r\nHost: wor"
    assert _send_and_read_until_closed(server, half_a_request) == b""


def test_a_refused_request_does_not_wait_forever_for_its_body(impatient_remote_server):
    # A refused request still has its body drained, and a client that promises
    # one and never sends it must not hold the thread.
    server, _ = impatient_remote_server
    raw = _send_and_read_until_closed(server, _run_request_head(64, token="wrong-token"))
    status, body = _split_response(raw)
    assert status == 401
    assert json.loads(body)["error"] == "unauthorized"


def test_a_body_that_stalls_is_a_408(impatient_remote_server):
    server, _ = impatient_remote_server
    frame = _remove_bg_frame()
    raw = _send_and_read_until_closed(server, _run_request_head(len(frame)) + frame[:-3])
    status, body = _split_response(raw)
    assert status == 408
    assert json.loads(body)["error"] == "request_timeout"
    assert _response_headers(raw)["Connection"] == "close"


def test_a_drip_fed_header_cannot_hold_the_handler(impatient_remote_server):
    server, _ = impatient_remote_server
    raw, closed, elapsed = _drip_and_read_until_closed(
        server, b"GET /livez HTTP/1.1\r\n", b"H", STALL_TIMEOUT_S / 2
    )
    assert closed, "the worker kept a drip-fed header read open past the read timeout"
    assert raw == b""
    assert elapsed < 4 * STALL_TIMEOUT_S


def test_a_drip_fed_body_cannot_hold_the_handler(impatient_remote_server):
    server, _ = impatient_remote_server
    frame = _remove_bg_frame()
    raw, closed, elapsed = _drip_and_read_until_closed(
        server, _run_request_head(len(frame)), frame, STALL_TIMEOUT_S / 2
    )
    assert closed, "the worker kept a drip-fed body read open past the read timeout"
    status, body = _split_response(raw)
    assert status == 408
    assert json.loads(body)["error"] == "request_timeout"
    assert _response_headers(raw)["Connection"] == "close"
    assert elapsed < 4 * STALL_TIMEOUT_S


def test_a_body_making_steady_progress_keeps_its_read_budget(
    impatient_remote_server, monkeypatch
):
    server, _ = impatient_remote_server
    monkeypatch.setattr(remote_server, "MIN_READ_PROGRESS_BYTES", 64)
    monkeypatch.setattr(dispatcher, "_run_script_main", lambda _name, _args: ("{}", 0))
    frame = _remove_bg_frame()
    address = ("127.0.0.1", server.server_address[1])
    with socket.create_connection(address, timeout=10) as client:
        client.settimeout(10)
        client.sendall(_run_request_head(len(frame)))
        for offset in range(0, len(frame), 64):
            client.sendall(frame[offset : offset + 64])
            if offset + 64 < len(frame):
                time.sleep(0.4)
        raw = b""
        while b"\r\n\r\n" not in raw:
            raw += client.recv(4096)
        head, _, body = raw.partition(b"\r\n\r\n")
        assert int(head.split(b" ", 2)[1]) == 200
        content_length = int(_response_headers(raw)["Content-Length"])
        while len(body) < content_length:
            body += client.recv(4096)
        assert _unpack_frame(body[:content_length])[0]["exitCode"] == 0


def test_a_drip_fed_refused_upload_drain_cannot_hold_the_handler(impatient_remote_server):
    server, _ = impatient_remote_server
    raw, closed, elapsed = _drip_and_read_until_closed(
        server,
        _run_request_head(1024, token="wrong-token"),
        b"x" * 1024,
        STALL_TIMEOUT_S / 2,
    )
    assert closed, "the worker kept a drip-fed refusal drain open past the read timeout"
    status, body = _split_response(raw)
    assert status == 401
    assert json.loads(body)["error"] == "unauthorized"
    assert elapsed < 4 * STALL_TIMEOUT_S


def test_a_kept_alive_connection_is_timed_again_after_a_run(
    impatient_remote_server, monkeypatch
):
    # The run turned the timeout off. A connection the client then leaves
    # open and idle has to be closed all the same.
    server, _ = impatient_remote_server
    monkeypatch.setattr(dispatcher, "_run_script_main", lambda _name, _args: ("{}", 0))
    frame = _remove_bg_frame()
    raw = _send_and_read_until_closed(server, _run_request_head(len(frame)) + frame)
    status, body = _split_response(raw)
    assert status == 200
    assert _unpack_frame(body)[0]["exitCode"] == 0


def test_the_result_is_written_in_chunks_each_under_a_timeout(
    impatient_remote_server, monkeypatch
):
    # A timeout on sendall() counts against the whole call, so the response is
    # written in chunks with the timeout armed again for each one. That keeps
    # a large result going to a slow reader from being cut off partway while
    # still bounding a client that stops reading.
    server, base_url = impatient_remote_server
    assert server.read_timeout_s > 0
    blob_size = 2 * 1024 * 1024 + 123

    def big_output(_name, args):
        with open(args[-1], "wb") as f:
            f.write(b"x" * blob_size)
        return "{}", 0

    monkeypatch.setattr(dispatcher, "_run_script_main", big_output)
    writes = []
    send_frame = remote_server.RemoteAiRequestHandler._send_binary_frame

    def recording_send(handler, header_obj, blobs):
        original_wfile = handler.wfile
        observed = []

        class RecordingWriter:
            def write(self, data):
                observed.append((handler.connection.gettimeout(), len(data)))
                return original_wfile.write(data)

            def flush(self):
                return original_wfile.flush()

        handler.wfile = RecordingWriter()
        try:
            assert handler.connection.gettimeout() is None
            send_frame(handler, header_obj, blobs)
        finally:
            handler.wfile = original_wfile
        writes.append(observed)

    monkeypatch.setattr(
        remote_server.RemoteAiRequestHandler, "_send_binary_frame", recording_send
    )

    status, _, raw = _post_run(base_url, _remove_bg_frame())
    assert status == 200
    assert _unpack_frame(raw)[1][0][1] == b"x" * blob_size
    assert writes and writes[0]
    observed = writes[0]
    assert all(timeout == server.read_timeout_s for timeout, _ in observed)
    assert max(length for _, length in observed) <= remote_server.RESPONSE_WRITE_CHUNK_BYTES
    assert sum(length for _, length in observed) > blob_size


def test_a_client_that_stops_reading_does_not_hold_the_handler(
    impatient_remote_server, monkeypatch, worker_log_output
):
    server, _ = impatient_remote_server

    def big_output(_name, args):
        with open(args[-1], "wb") as f:
            f.write(b"x" * (16 * 1024 * 1024))
        return "{}", 0

    monkeypatch.setattr(dispatcher, "_run_script_main", big_output)
    finished = threading.Event()
    closed = []
    send_frame = remote_server.RemoteAiRequestHandler._send_binary_frame

    def recording_send(handler, header_obj, blobs):
        try:
            send_frame(handler, header_obj, blobs)
        finally:
            closed.append(handler.close_connection)
            finished.set()

    monkeypatch.setattr(
        remote_server.RemoteAiRequestHandler, "_send_binary_frame", recording_send
    )
    frame = _remove_bg_frame()
    client = socket.create_connection(("127.0.0.1", server.server_address[1]), timeout=10)
    try:
        client.sendall(_run_request_head(len(frame)) + frame)
        assert finished.wait(timeout=5.0), (
            "the handler is still blocked sending to a client that stopped reading"
        )
    finally:
        client.close()
    assert closed == [True]
    assert worker_log_output.getvalue() == ""


class _FakeConnection:
    def __init__(self):
        self.timeout = None
        self.timeouts = []

    def settimeout(self, value):
        self.timeout = value
        self.timeouts.append(value)

    def gettimeout(self):
        return self.timeout


class _StallingWFile:
    def __init__(self, connection, fail_on_write):
        self.connection = connection
        self.fail_on_write = fail_on_write
        self.writes = []

    def write(self, data):
        self.writes.append((self.connection.gettimeout(), len(data)))
        if len(self.writes) >= self.fail_on_write:
            raise TimeoutError("write timed out")
        return len(data)

    def flush(self):
        return None


def test_body_read_budget_needs_a_full_progress_window(monkeypatch):
    clock = [100.0]
    monkeypatch.setattr(remote_server.time, "monotonic", lambda: clock[0])
    connection = _FakeConnection()
    budget = remote_server._BodyReadBudget(connection, 30.0)

    clock[0] = 129.0
    budget.record(remote_server.MIN_READ_PROGRESS_BYTES - 1)
    budget.arm()
    assert connection.gettimeout() == pytest.approx(1.0)

    clock[0] = 129.5
    budget.record(1)
    budget.arm()
    assert connection.gettimeout() == pytest.approx(30.0)

    clock[0] = 160.0
    with pytest.raises(TimeoutError):
        budget.arm()


def test_body_read_budget_does_not_bank_a_fast_burst(monkeypatch):
    clock = [100.0]
    monkeypatch.setattr(remote_server.time, "monotonic", lambda: clock[0])
    connection = _FakeConnection()
    budget = remote_server._BodyReadBudget(connection, 30.0)

    budget.record(10 * remote_server.MIN_READ_PROGRESS_BYTES)
    budget.arm()
    assert connection.gettimeout() == pytest.approx(30.0)

    clock[0] = 131.0
    with pytest.raises(TimeoutError):
        budget.arm()


def _stalling_handler(fail_on_write):
    handler = object.__new__(remote_server.RemoteAiRequestHandler)
    handler.connection = _FakeConnection()
    handler.wfile = _StallingWFile(handler.connection, fail_on_write=fail_on_write)
    handler.server = types.SimpleNamespace(read_timeout_s=1.0)
    handler.close_connection = False
    handler.request_version = "HTTP/1.1"
    handler.requestline = "GET / HTTP/1.1"
    handler._linger_remaining = 0
    return handler


@pytest.mark.parametrize("fail_on_write", [1, 2])
def test_a_timed_out_json_write_closes_the_connection_quietly(fail_on_write):
    handler = _stalling_handler(fail_on_write)
    handler._linger_remaining = 8 * 1024 * 1024

    handler._send_json(500, {"error": "run_internal"})

    assert handler.close_connection is True
    assert len(handler.wfile.writes) == fail_on_write
    assert [timeout for timeout, _ in handler.wfile.writes] == [1.0] * fail_on_write
    assert handler._linger_remaining == 0
    # A refusal path that drains its upload after the timed-out send must not
    # put the handler back into a blocking drain or lingering close.
    handler._drain_unread_body(8 * 1024 * 1024)
    assert handler._linger_remaining == 0


def test_a_timed_out_binary_frame_write_stops_sending_remaining_blobs():
    handler = _stalling_handler(fail_on_write=4)

    handler._send_binary_frame({"ok": True}, [b"first", b"second"])

    assert handler.close_connection is True
    assert len(handler.wfile.writes) == 4
    assert [timeout for timeout, _ in handler.wfile.writes] == [1.0] * 4
    assert handler._linger_remaining == 0


def test_run_answers_an_unforeseen_failure_with_a_500(
    running_remote_server, monkeypatch, worker_log_output
):
    _, base_url = running_remote_server

    def full_disk(_self, _dest_path, _size):
        raise OSError(errno.ENOSPC, "No space left on device")

    with monkeypatch.context() as patched:
        patched.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", full_disk)
        status, _, raw = _post_run(base_url, _remove_bg_frame())
    assert status == 500
    body = json.loads(raw)
    assert body["error"] == "run_internal"
    assert "No space left on device" not in body["message"]
    logged = worker_log_output.getvalue().splitlines()
    assert len(logged) == 1
    assert "No space left on device" in logged[0]

    # The worker is still there for the next request.
    monkeypatch.setattr(dispatcher, "_run_script_main", lambda _name, _args: ("{}", 0))
    status, _, _ = _post_run(base_url, _remove_bg_frame())
    assert status == 200


def _post_large_body(server, path, body, headers):
    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
    try:
        connection.request("POST", path, body=body, headers=headers)
        response = connection.getresponse()
        return response.status, dict(response.getheaders()), json.loads(response.read())
    finally:
        connection.close()


def test_a_wrong_token_large_upload_reaches_the_client(running_remote_server):
    # Closing with megabytes unread resets the connection before the client
    # can read the 401, which then looks like the worker had gone away.
    server, _ = running_remote_server
    status, headers, body = _post_large_body(
        server,
        "/v1/run",
        b"x" * (6 * 1024 * 1024),
        {
            "Authorization": "Bearer wrong-token",
            "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
        },
    )
    assert status == 401
    assert body["error"] == "unauthorized"
    assert headers["Connection"] == "close"


def test_an_oversized_large_upload_reaches_the_client(running_remote_server):
    server, _ = running_remote_server
    status, headers, body = _post_large_body(
        server,
        "/v1/run",
        b"x" * (6 * 1024 * 1024),
        RUN_HEADERS,
    )
    assert status == 413
    assert body["error"] == "payload_too_large"
    assert headers["Connection"] == "close"


def test_a_wrong_content_type_large_upload_reaches_the_client(
    running_remote_server, monkeypatch
):
    server, _ = running_remote_server
    monkeypatch.setattr(server, "max_request_bytes", 16 * 1024 * 1024)
    status, headers, body = _post_large_body(
        server,
        "/v1/run",
        b"x" * (6 * 1024 * 1024),
        {
            "Authorization": "Bearer secret-remote-token",
            "Content-Type": "application/octet-stream",
        },
    )
    assert status == 415
    assert body["error"] == "unsupported_media_type"
    assert headers["Connection"] == "close"


def test_a_malformed_frame_in_a_large_upload_reaches_the_client(
    running_remote_server, monkeypatch
):
    server, _ = running_remote_server
    monkeypatch.setattr(server, "max_request_bytes", 16 * 1024 * 1024)
    malformed = struct.pack(">I", 4) + b"nope" + b"x" * (6 * 1024 * 1024 - 8)
    status, headers, body = _post_large_body(server, "/v1/run", malformed, RUN_HEADERS)
    assert status == 400
    assert body["error"] == "malformed_frame"
    assert headers["Connection"] == "close"


def _record_linger_completion(monkeypatch):
    completed = threading.Event()
    original = remote_server.RemoteAiRequestHandler._linger_close

    def recording(handler, remaining):
        try:
            original(handler, remaining)
        finally:
            completed.set()

    monkeypatch.setattr(remote_server.RemoteAiRequestHandler, "_linger_close", recording)
    return completed


def test_a_refused_large_upload_stops_lingering_without_progress(
    running_remote_server, monkeypatch
):
    monkeypatch.setattr(remote_server, "LINGER_TOTAL_S", 30.0)
    monkeypatch.setattr(remote_server, "LINGER_IDLE_S", 0.2)
    completed = _record_linger_completion(monkeypatch)
    server, _ = running_remote_server
    started = time.monotonic()
    raw = _send_and_read_until_closed(
        server, _run_request_head(8 * 1024 * 1024, token="wrong-token")
    )
    status, body = _split_response(raw)
    assert status == 401
    assert json.loads(body)["error"] == "unauthorized"
    assert completed.wait(5.0)
    assert time.monotonic() - started < 5.0


def test_a_refused_large_upload_linger_has_a_total_cap(running_remote_server, monkeypatch):
    monkeypatch.setattr(remote_server, "LINGER_TOTAL_S", 0.5)
    monkeypatch.setattr(remote_server, "LINGER_IDLE_S", 30.0)
    completed = _record_linger_completion(monkeypatch)
    server, _ = running_remote_server
    connection = socket.create_connection(("127.0.0.1", server.server_address[1]), timeout=10)
    try:
        connection.sendall(_run_request_head(8 * 1024 * 1024, token="wrong-token"))
        raw = b""
        while b"\r\n\r\n" not in raw:
            piece = connection.recv(4096)
            assert piece
            raw += piece
        assert raw.split(b"\r\n", 1)[0].split(b" ")[1] == b"401"
        started = time.monotonic()
        while not completed.is_set() and time.monotonic() - started < 2.0:
            try:
                connection.send(b"x" * 1024)
            except OSError:
                break
        assert completed.wait(3.0)
        assert time.monotonic() - started < 3.0
    finally:
        connection.close()


def test_a_failure_early_in_a_large_upload_still_reaches_the_client(
    running_remote_server, monkeypatch
):
    # Closing a socket with megabytes of upload unread resets the connection
    # before the client reads any status, so the worker reads the rest first.
    server, _ = running_remote_server
    monkeypatch.setattr(server, "max_request_bytes", 16 * 1024 * 1024)

    def full_disk(_self, _dest_path, _size):
        raise OSError(errno.ENOSPC, "No space left on device")

    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
    try:
        with monkeypatch.context() as patched:
            patched.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", full_disk)
            connection.request(
                "POST",
                "/v1/run",
                body=_remove_bg_frame(b"x" * (6 * 1024 * 1024)),
                headers=RUN_HEADERS,
            )
            response = connection.getresponse()
            assert response.status == 500
            assert json.loads(response.read())["error"] == "run_internal"
        # Read to its end, the upload leaves the connection ready for the next request.
        kept = connection.sock
        assert kept is not None
        connection.request("GET", "/livez")
        assert connection.getresponse().status == 200
        assert connection.sock is kept
    finally:
        connection.close()


def test_a_client_that_leaves_mid_response_is_not_an_internal_error(
    running_remote_server, monkeypatch, worker_log_output
):
    server, _ = running_remote_server
    monkeypatch.setattr(dispatcher, "_run_script_main", lambda _name, _args: ("{}", 0))

    def client_left(_self, _header_obj, _blobs):
        raise BrokenPipeError(errno.EPIPE, "Broken pipe")

    monkeypatch.setattr(remote_server.RemoteAiRequestHandler, "_send_binary_frame", client_left)

    frame = _remove_bg_frame()
    assert _send_and_read_until_closed(server, _run_request_head(len(frame)) + frame) == b""
    assert worker_log_output.getvalue() == ""


def test_a_client_that_resets_mid_upload_is_not_an_internal_error(
    running_remote_server, monkeypatch, worker_log_output
):
    server, _ = running_remote_server

    def client_reset(_self, _dest_path, _size):
        raise ConnectionResetError(errno.ECONNRESET, "Connection reset by peer")

    monkeypatch.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", client_reset)

    frame = _remove_bg_frame()
    assert _send_and_read_until_closed(server, _run_request_head(len(frame)) + frame) == b""
    assert worker_log_output.getvalue() == ""


def test_a_concurrent_warning_does_not_enter_a_running_tools_stderr(
    running_remote_server, monkeypatch, worker_log_output
):
    _, base_url = running_remote_server
    tool_started = threading.Event()
    release_tool = threading.Event()

    def slow_tool(_name, _args):
        tool_started.set()
        assert release_tool.wait(timeout=10)
        sys.stderr.write("tool stderr line\n")
        sys.stderr.flush()
        return json.dumps({"success": True}), 0

    monkeypatch.setattr(dispatcher, "_run_script_main", slow_tool)
    first_response = {}

    def run_first():
        first_response["value"] = _post_run(base_url, _remove_bg_frame())

    first_thread = threading.Thread(target=run_first, daemon=True)
    first_thread.start()
    try:
        assert tool_started.wait(timeout=10)

        def full_disk(_self, _dest_path, _size):
            raise OSError(errno.ENOSPC, "No space left on device")

        with monkeypatch.context() as patched:
            patched.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", full_disk)
            second_status, _, _ = _post_run(base_url, _remove_bg_frame())
        assert second_status == 500
        remote_ocr._warn("OCR warning while the tool runs")
    finally:
        release_tool.set()
        first_thread.join(timeout=10)

    assert not first_thread.is_alive()
    status, _, raw = first_response["value"]
    assert status == 200
    header, _ = _unpack_frame(raw)
    assert header["stderr"] == "tool stderr line"
    logged = worker_log_output.getvalue()
    assert "/v1/run failed" in logged
    assert "OCR warning while the tool runs" in logged
    assert "tool stderr line" not in logged


def test_a_handler_traceback_goes_to_the_worker_log(running_remote_server, worker_log_output):
    server, _ = running_remote_server
    try:
        raise RuntimeError("handler blew up")
    except RuntimeError:
        server.handle_error(None, ("127.0.0.1", 5555))

    logged = worker_log_output.getvalue()
    assert "Exception occurred during processing of request" in logged
    assert "RuntimeError: handler blew up" in logged


# The harness stubs the framework probe; these tests want the real one.
_REAL_GPU_FRAMEWORKS_AVAILABLE = gpu.gpu_frameworks_available
CUDA = ["CUDAExecutionProvider", "CPUExecutionProvider"]
AUTH_HEADERS = {"Authorization": "Bearer secret-remote-token"}


@pytest.fixture
def worker_runtime_hooks(monkeypatch):
    """Install the worker's runtime hooks and put pytest's back afterwards."""
    monkeypatch.setattr(warnings, "showwarning", warnings.showwarning)
    monkeypatch.setattr(logging, "lastResort", logging.lastResort)
    monkeypatch.setattr(threading, "excepthook", threading.excepthook)
    monkeypatch.setattr(threading.Thread, "start", threading.Thread.start)
    remote_server._install_runtime_hooks()
    yield


def _run_a_tool(base_url, monkeypatch, *, in_tool=lambda: None, beside_it=lambda: None):
    """Run one tool and return its response header.

    in_tool runs on the tool's thread, inside its stderr capture. beside_it runs
    on the caller's thread while that capture is still held.
    """
    tool_started = threading.Event()
    release_tool = threading.Event()

    def slow_tool(_name, _args):
        tool_started.set()
        assert release_tool.wait(timeout=10)
        in_tool()
        sys.stderr.write("tool stderr line\n")
        sys.stderr.flush()
        return json.dumps({"success": True}), 0

    monkeypatch.setattr(dispatcher, "_run_script_main", slow_tool)
    response = {}

    def run_tool():
        response["value"] = _post_run(base_url, _remove_bg_frame())

    tool_thread = threading.Thread(target=run_tool, daemon=True)
    tool_thread.start()
    try:
        assert tool_started.wait(timeout=10)
        beside_it()
    finally:
        release_tool.set()
        tool_thread.join(timeout=10)

    assert not tool_thread.is_alive()
    status, _, raw = response["value"]
    assert status == 200
    header, _ = _unpack_frame(raw)
    return header


def _fake_cuda_stack(monkeypatch, capability=(8, 9), arch_list=("sm_80", "sm_86")):
    """A torch and an onnxruntime that both report a usable CUDA device."""

    class FakeCuda:
        def is_available(self):
            return True

        def get_device_name(self, _index):
            return "Fake RTX"

        def get_device_capability(self, _index):
            return capability

        def get_arch_list(self):
            return list(arch_list)

    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.setitem(
        sys.modules,
        "torch",
        types.SimpleNamespace(cuda=FakeCuda(), version=types.SimpleNamespace(cuda="12.6")),
    )
    monkeypatch.setitem(
        sys.modules,
        "onnxruntime",
        types.SimpleNamespace(get_available_providers=lambda: list(CUDA)),
    )
    monkeypatch.setitem(sys.modules, "ctranslate2", None)
    monkeypatch.setattr(gpu, "_cuda_driver_usable", lambda: True)
    monkeypatch.setattr(gpu, "preload_wheel_cuda_libraries", lambda: ())
    monkeypatch.setattr(gpu, "_nvidia_smi_gpu_name", lambda: "Fake RTX")
    monkeypatch.setattr(gpu, "gpu_frameworks_available", _REAL_GPU_FRAMEWORKS_AVAILABLE)


def test_session_cache_evictions_stay_out_of_a_running_tools_stderr(
    running_remote_server, monkeypatch, worker_log_output
):
    _, base_url = running_remote_server
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", str(1024 * 1024))
    session_cache.get_session("birefnet-general", CUDA, object, 1024)
    session_cache.get_session("u2net", CUDA, object, 1024)

    header = _run_a_tool(
        base_url,
        monkeypatch,
        # What the dispatcher does before a script that keeps no sessions.
        in_tool=lambda: session_cache.evict_all("running upscale"),
        beside_it=lambda: session_cache.forget("u2net", CUDA, "onnxruntime dropped CUDA"),
    )

    assert header["stderr"] == "tool stderr line"
    logged = worker_log_output.getvalue()
    assert "[session-cache] evicted u2net (onnxruntime dropped CUDA)" in logged
    assert "[session-cache] evicted all sessions (running upscale)" in logged


def test_capabilities_during_a_run_reuses_the_last_gpu_probe(
    running_remote_server, monkeypatch, worker_log_output
):
    _, base_url = running_remote_server
    _fake_cuda_stack(monkeypatch)
    status, _, raw = _http_request(f"{base_url}/v1/capabilities", headers=AUTH_HEADERS)
    assert status == 200
    assert json.loads(raw.decode("utf-8"))["gpuFrameworks"] == {
        "torch": True,
        "onnx": True,
        "ctranslate2": False,
    }
    logged_before = worker_log_output.getvalue()

    def probe_if_called():
        # What a native GPU probe can write straight to fd 2.
        os.write(2, b"native library line\n")
        raise AssertionError("capabilities re-probed the GPU during a tool run")

    monkeypatch.setattr(remote_server, "_probe_gpu_status", probe_if_called)
    probe = {}

    def ask_for_capabilities():
        status, _, raw = _http_request(f"{base_url}/v1/capabilities", headers=AUTH_HEADERS)
        probe["status"] = status
        probe["payload"] = json.loads(raw.decode("utf-8"))

    header = _run_a_tool(base_url, monkeypatch, beside_it=ask_for_capabilities)

    assert probe["status"] == 200
    assert probe["payload"]["gpu"] is True
    assert probe["payload"]["gpuFrameworks"] == {"torch": True, "onnx": True, "ctranslate2": False}
    assert header["stderr"] == "tool stderr line"
    assert worker_log_output.getvalue() == logged_before


def test_a_capabilities_probe_reports_an_unusable_torch_wheel_on_the_worker_log(
    running_remote_server, monkeypatch, worker_log_output
):
    # A tool that asks torch_gpu_available() tells its own user why it runs on
    # the CPU. The same finding from a capabilities probe is nobody's tool output.
    _, base_url = running_remote_server
    _fake_cuda_stack(monkeypatch, capability=(12, 0), arch_list=("sm_80", "sm_90"))

    status, _, raw = _http_request(f"{base_url}/v1/capabilities", headers=AUTH_HEADERS)

    assert status == 200
    assert json.loads(raw.decode("utf-8"))["gpu"] is True
    infos = [
        json.loads(line)["info"]
        for line in worker_log_output.getvalue().splitlines()
        if line.startswith('{"info"')
    ]
    assert len(infos) == 1
    assert "sm_120" in infos[0]


def test_a_background_thread_traceback_stays_out_of_a_running_tools_stderr(
    running_remote_server, monkeypatch, worker_log_output
):
    _, base_url = running_remote_server
    monkeypatch.setattr(threading, "excepthook", remote_server._log_thread_exception)

    def crash_in_a_thread():
        def warm_up():
            raise RuntimeError("warmup blew up")

        thread = threading.Thread(target=warm_up, name="ocr-warmup")
        thread.start()
        thread.join(timeout=10)

    header = _run_a_tool(base_url, monkeypatch, beside_it=crash_in_a_thread)

    assert header["stderr"] == "tool stderr line"
    logged = worker_log_output.getvalue()
    assert "Exception in thread ocr-warmup" in logged
    assert "RuntimeError: warmup blew up" in logged


def test_a_concurrent_warning_stays_out_of_a_running_tools_stderr(
    running_remote_server, monkeypatch, worker_runtime_hooks, worker_log_output
):
    _, base_url = running_remote_server

    header = _run_a_tool(
        base_url,
        monkeypatch,
        beside_it=lambda: warnings.warn("probe warned", RuntimeWarning),
    )

    assert header["stderr"] == "tool stderr line"
    logged = worker_log_output.getvalue()
    assert "RuntimeWarning: probe warned" in logged
    assert "tool stderr line" not in logged


def test_a_tools_own_warning_stays_in_its_stderr(
    running_remote_server, monkeypatch, worker_runtime_hooks, worker_log_output
):
    _, base_url = running_remote_server

    header = _run_a_tool(
        base_url,
        monkeypatch,
        in_tool=lambda: warnings.warn("tool warned", UserWarning),
    )

    assert "UserWarning: tool warned" in header["stderr"]
    assert "tool stderr line" in header["stderr"]
    assert "UserWarning: tool warned" not in worker_log_output.getvalue()


def test_a_concurrent_log_record_stays_out_of_a_running_tools_stderr(
    running_remote_server, monkeypatch, worker_runtime_hooks, worker_log_output
):
    _, base_url = running_remote_server
    logger = logging.getLogger("snapotter-worker-concurrent-log-test")
    monkeypatch.setattr(logger, "propagate", False)
    monkeypatch.setattr(logger, "handlers", [])

    header = _run_a_tool(
        base_url,
        monkeypatch,
        beside_it=lambda: logger.warning("probe logged"),
    )

    assert header["stderr"] == "tool stderr line"
    logged = worker_log_output.getvalue()
    assert "probe logged" in logged
    assert "tool stderr line" not in logged


def test_a_tools_own_log_record_stays_in_its_stderr(
    running_remote_server, monkeypatch, worker_runtime_hooks, worker_log_output
):
    _, base_url = running_remote_server
    logger = logging.getLogger("snapotter-worker-tool-log-test")
    monkeypatch.setattr(logger, "propagate", False)
    monkeypatch.setattr(logger, "handlers", [])

    header = _run_a_tool(
        base_url,
        monkeypatch,
        in_tool=lambda: logger.warning("tool logged"),
    )

    assert "tool logged" in header["stderr"]
    assert "tool stderr line" in header["stderr"]
    assert "tool logged" not in worker_log_output.getvalue()


def test_a_tool_owned_helper_thread_traceback_stays_in_its_stderr(
    running_remote_server, monkeypatch, worker_runtime_hooks, worker_log_output
):
    _, base_url = running_remote_server

    def start_crashing_helper():
        def helper():
            raise RuntimeError("helper blew up")

        thread = threading.Thread(target=helper, name="tool-helper", daemon=True)
        thread.start()
        thread.join(timeout=10)

    header = _run_a_tool(base_url, monkeypatch, in_tool=start_crashing_helper)

    assert "Exception in thread tool-helper" in header["stderr"]
    assert "RuntimeError: helper blew up" in header["stderr"]
    assert "helper blew up" not in worker_log_output.getvalue()


def test_main_keeps_a_crashing_warmup_thread_on_the_worker_log(monkeypatch, worker_log_output):
    def broken_capability():
        raise RuntimeError("runtime descriptor unreadable")

    class FakeServer:
        server_address = ("127.0.0.1", 4242)
        ocr_worker = types.SimpleNamespace(capability=broken_capability)

        def serve_forever(self):
            for thread in threading.enumerate():
                if thread.name == "ocr-warmup":
                    thread.join(timeout=10)

        def server_close(self):
            pass

    # setattr to the current value so monkeypatch puts the hooks back afterwards.
    monkeypatch.setattr(threading, "excepthook", threading.excepthook)
    monkeypatch.setattr(warnings, "showwarning", warnings.showwarning)
    monkeypatch.setattr(logging, "lastResort", logging.lastResort)
    monkeypatch.setattr(threading.Thread, "start", threading.Thread.start)
    monkeypatch.setattr(signal, "signal", lambda *_args: None)
    monkeypatch.setattr(session_cache, "start_idle_reaper", lambda: None)
    monkeypatch.setattr(dispatcher, "_init_tracing", lambda: None)
    monkeypatch.setattr(remote_server, "create_remote_server", lambda **_kwargs: FakeServer())
    monkeypatch.setattr(remote_server, "_probe_gpu_status", lambda: (False, {}))

    assert remote_server.main([]) == 0

    assert warnings.showwarning is remote_server._route_warning
    assert isinstance(logging.lastResort, remote_server._WorkerLastResort)
    assert threading.excepthook is remote_server._log_thread_exception
    assert threading.Thread.start is remote_server._start_thread_inheriting_capture
    logged = worker_log_output.getvalue()
    assert "Exception in thread ocr-warmup" in logged
    assert "RuntimeError: runtime descriptor unreadable" in logged
    assert any(line.startswith('{"ready": true') for line in logged.splitlines())


def test_a_failure_after_the_response_started_is_not_answered_twice(
    running_remote_server, monkeypatch
):
    server, _ = running_remote_server
    monkeypatch.setattr(dispatcher, "_run_script_main", lambda _name, _args: ("{}", 0))
    send_frame = remote_server.RemoteAiRequestHandler._send_binary_frame

    def send_then_fail(handler, header_obj, blobs):
        send_frame(handler, header_obj, blobs)
        raise RuntimeError("failed after the frame went out")

    monkeypatch.setattr(remote_server.RemoteAiRequestHandler, "_send_binary_frame", send_then_fail)
    # socketserver prints the traceback of what the handler re-raises.
    monkeypatch.setattr(server, "handle_error", lambda _request, _address: None)

    frame = _remove_bg_frame()
    raw = _send_and_read_until_closed(server, _run_request_head(len(frame)) + frame)
    assert raw.count(b"HTTP/1.1 ") == 1
    assert b"run_internal" not in raw


def test_unknown_post_drains_body_so_kept_alive_connection_serves_next_request(
    running_remote_server,
):
    server, _ = running_remote_server
    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
    try:
        connection.request(
            "POST",
            "/v1/unknown",
            body=b'{"hello":"world"}',
            headers={
                "Authorization": "Bearer secret-remote-token",
                "Content-Type": "application/json",
            },
        )
        first = connection.getresponse()
        assert first.status == 404
        assert json.loads(first.read())["error"] == "not_found"

        kept = connection.sock
        assert kept is not None
        connection.request("GET", "/livez")
        second = connection.getresponse()
        assert second.status == 200
        assert json.loads(second.read()) == {"status": "ok"}
        assert connection.sock is kept
    finally:
        connection.close()


def test_unknown_post_large_body_closes_cleanly_with_linger(
    running_remote_server, monkeypatch
):
    server, _ = running_remote_server
    monkeypatch.setattr(remote_server, "UNREAD_BODY_DRAIN_LIMIT_BYTES", 1024)
    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
    try:
        connection.request(
            "POST",
            "/v1/unknown",
            body=b"x" * 8192,
            headers={
                "Authorization": "Bearer secret-remote-token",
                "Content-Type": "application/json",
            },
        )
        first = connection.getresponse()
        assert first.status == 404
        assert first.getheader("Connection") == "close"
        assert json.loads(first.read())["error"] == "not_found"

        connection.request("GET", "/livez")
        second = connection.getresponse()
        assert second.status == 200
        assert json.loads(second.read()) == {"status": "ok"}
    finally:
        connection.close()


@pytest.mark.parametrize(
    "raw_request",
    [
        (
            b"POST /v1/unknown HTTP/1.1\r\n"
            b"Host: worker\r\n"
            b"Content-Length: nope\r\n\r\n"
            b'{"hello":"world"}'
        ),
        (
            b"POST /v1/unknown HTTP/1.1\r\n"
            b"Host: worker\r\n"
            b"Content-Length: -5\r\n\r\n"
        ),
        (
            b"POST /v1/unknown HTTP/1.1\r\n"
            b"Host: worker\r\n"
            b"Transfer-Encoding: chunked\r\n\r\n"
            b"5\r\nhello\r\n0\r\n\r\n"
        ),
    ],
)
def test_unknown_post_unframed_body_closes_connection(running_remote_server, raw_request):
    server, _ = running_remote_server
    raw = _send_and_read_until_closed(server, raw_request)
    status, body = _split_response(raw)
    assert status == 404
    assert json.loads(body)["error"] == "not_found"
    assert _response_headers(raw).get("Connection") == "close"
    assert raw.count(b"HTTP/1.1 ") == 1
