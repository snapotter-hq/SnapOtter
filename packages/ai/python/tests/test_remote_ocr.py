"""Accurate OCR on the remote AI worker (issue #6351).

A fake v3 runtime generation stands in for the signed OCR pack: a real
descriptor, a committed activation marker, pinned files, and an entrypoint
that speaks the JSON-lines worker protocol. Everything else is the real
remote_ocr and remote_server code.
"""

import contextlib
import errno
import fcntl
import hashlib
import http.client
import io
import json
import os
import resource
import shlex
import socket
import struct
import sys
import threading
import time
import types
import zlib

import pytest

os.environ.setdefault("DISPATCHER_PROFILE", "docs")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import gpu  # noqa: E402
import remote_ocr  # noqa: E402
import remote_server  # noqa: E402
import worker_log  # noqa: E402

TARGET = "linux-amd64-cpu-py312"
GENERATION = "gen-a"
TOKEN = "worker-token"
WAIT_S = 20

# The fake entrypoint picks a behaviour off settings.language, a field the
# worker forwards to the child untouched.
ENTRYPOINT = r'''
import json
import os
import sys
import time


def respond(request, **fields):
    envelope = {"protocolVersion": 1, "requestId": request["requestId"], **fields}
    sys.stdout.write(json.dumps(envelope) + "\n")
    sys.stdout.flush()


for line in iter(sys.stdin.readline, ""):
    request = json.loads(line)
    script, args = request["script"], request["args"]
    settings = json.loads(args[1])
    mode = settings.get("language", "auto")
    if mode == "sleep":
        open("busy", "w").close()
        time.sleep(300)
    if mode == "park":
        open("busy", "w").close()
        while not os.path.exists("release"):
            time.sleep(0.02)
    if mode == "crash":
        sys.stderr.write("model file is corrupt\n")
        sys.stderr.flush()
        os._exit(3)
    if mode == "flood":
        sys.stdout.write("x" * (9 * 1024 * 1024))
        sys.stdout.flush()
        time.sleep(300)
    if mode == "fail":
        respond(
            request,
            ok=False,
            error={"code": "invalid-request", "message": "quality is not supported"},
        )
        continue
    result = {"pid": os.getpid(), "script": script, "settings": settings, "cwd": os.getcwd()}
    if mode == "env":
        result["env"] = dict(os.environ)
    result["text"] = "x" * 1_000_001 if mode == "big" else "recognized text"
    if script == "ocr":
        result["inputPath"] = args[0]
        with open(args[0], "rb") as handle:
            result["inputBytes"] = len(handle.read())
    else:
        pages = json.loads(args[0])
        result["pages"] = len(pages)
        result["pageArgs"] = pages
        out_dir = settings.get("pdfOutputDir")
        if out_dir:
            written = []
            for page in pages:
                path = os.path.join(out_dir, "ocr-page-%d.pdf" % page["page"])
                with open(path, "wb") as handle:
                    handle.write(b"%PDF-fake page " + str(page["page"]).encode())
                written.append({"page": page["page"], "path": path})
            if mode == "escape":
                written[0]["path"] = os.path.abspath(__file__)
            result["pdfPages"] = written
    respond(request, ok=True, result=result)
'''


def _sha256(data):
    return hashlib.sha256(data).hexdigest()


def _python_wrapper():
    # The child gets a fixed environment with no PATH, and the descriptor's
    # pythonPath has to be a regular file inside the generation, so the fake
    # venv python is a wrapper around this interpreter. It carries the loader
    # path along because a toolcache python may not start without it.
    lines = ["#!/bin/sh"]
    for name in ("LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"):
        if os.environ.get(name):
            lines.append(f"{name}={shlex.quote(os.environ[name])}; export {name}")
    lines.append(f'exec {shlex.quote(sys.executable)} "$@"')
    return ("\n".join(lines) + "\n").encode()


class FakeRuntime:
    def __init__(self, ai_dir):
        self.ai_dir = ai_dir
        self.v3 = ai_dir / "v3"

    def root(self, generation=GENERATION):
        return self.v3 / "runtimes" / "ocr" / TARGET / generation

    def install(self, generation=GENERATION, *, version="1.2.3", models=None):
        root = self.root(generation)
        prefix = f"runtimes/ocr/{TARGET}/{generation}"
        model_bytes = models or {
            "pp-ocrv5-server-det": b"det-" + generation.encode(),
            "pp-ocrv5-server-rec": b"rec-" + generation.encode(),
        }
        files = {
            "venv/bin/python": _python_wrapper(),
            "ocr_runtime_entrypoint.py": ENTRYPOINT.encode(),
            "ocr_runtime.py": b"# adapter\n",
            **{f"models/{model_id}.onnx": data for model_id, data in model_bytes.items()},
        }
        for relative, data in files.items():
            path = root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            path.chmod(0o755 if relative.endswith("python") else 0o644)

        index = json.dumps({"generation": generation}).encode()
        (self.v3 / "indexes").mkdir(parents=True, exist_ok=True)
        (self.v3 / "indexes" / f"{_sha256(index)}.json").write_bytes(index)

        def pinned(relative):
            data = files[relative]
            return {"path": f"{prefix}/{relative}", "sha256": _sha256(data), "size": len(data)}

        return {
            "schemaVersion": 1,
            "family": "ocr",
            "generation": generation,
            "status": "ready",
            "activatedAt": "2026-12-01T00:00:00Z",
            "artifact": {
                "version": version,
                "target": TARGET,
                "platform": "linux",
                "arch": "amd64",
                "sha256": _sha256(generation.encode()),
                "signedIndex": {
                    "path": f"indexes/{_sha256(index)}.json",
                    "sha256": _sha256(index),
                    "size": len(index),
                },
                "models": {model_id: _sha256(data) for model_id, data in model_bytes.items()},
                "modelFiles": {
                    model_id: pinned(f"models/{model_id}.onnx") for model_id in model_bytes
                },
            },
            "runtime": {
                "pythonPath": f"{prefix}/venv/bin/python",
                "entrypoint": f"{prefix}/ocr_runtime_entrypoint.py",
                "integrityFiles": {
                    "python": pinned("venv/bin/python"),
                    "entrypoint": pinned("ocr_runtime_entrypoint.py"),
                    "adapter": pinned("ocr_runtime.py"),
                },
            },
            "compatibility": {"protocolVersion": 1, "snapotterVersion": "2.4.0"},
            "capabilities": {
                "qualities": ["balanced", "best"],
                "providers": ["CPUExecutionProvider"],
                "searchablePdf": True,
            },
            "health": {"status": "healthy", "checkedAt": "2026-12-01T00:00:00Z"},
        }

    def activate(self, descriptor, *, status="committed"):
        # Indented on purpose: the descriptor is pinned by digest, not by form.
        raw = json.dumps(descriptor, indent=2).encode()
        marker = {
            "schemaVersion": 1,
            "family": "ocr",
            "status": status,
            "activatedGeneration": descriptor["generation"],
            "activatedDescriptorSha256": _sha256(raw),
            "previousDescriptorB64": None,
            "previousGeneration": None,
            "previousIndexPath": None,
        }
        for directory, data in (
            ("active", raw),
            ("rollback", (json.dumps(marker, sort_keys=True, separators=(",", ":")) + "\n").encode()),
        ):
            (self.v3 / directory).mkdir(parents=True, exist_ok=True)
            (self.v3 / directory / "ocr.json").write_bytes(data)
        return descriptor


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    monkeypatch.setattr(remote_ocr, "_host_target", lambda: TARGET)
    for name in ("MAX_OCR_INPUT_PIXELS", "MAX_OCR_PDF_PAGES", "AI_SIDECAR_IDLE_TIMEOUT"):
        monkeypatch.delenv(name, raising=False)
    return FakeRuntime(tmp_path)


@pytest.fixture
def active(runtime):
    runtime.activate(runtime.install())
    return runtime


@contextlib.contextmanager
def _running_server(runtime, monkeypatch):
    monkeypatch.setattr(gpu, "gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "gpu_frameworks_available", lambda: {})
    # Must never reach the OCR child: its environment is built from scratch.
    monkeypatch.setenv("AI_REMOTE_TOKEN", TOKEN)
    instance = remote_server.create_remote_server(
        host="127.0.0.1",
        port=0,
        token=TOKEN,
        max_request_bytes=32 * 1024 * 1024,
        installed_path=str(runtime.ai_dir / "installed.json"),
    )
    thread = threading.Thread(
        target=instance.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
    )
    thread.start()
    try:
        yield instance
    finally:
        instance.shutdown()
        instance.server_close()
        thread.join(timeout=5)


@pytest.fixture
def server(runtime, monkeypatch):
    with _running_server(runtime, monkeypatch) as instance:
        yield instance


@pytest.fixture
def worker_log_output(monkeypatch):
    stream = io.StringIO()
    monkeypatch.setattr(worker_log, "_log_stream", stream)
    return stream


def _png(width=4, height=4):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    rows = b"".join(b"\x00" + b"\xff" * width for _ in range(min(height, 64)))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def _frame(header, blobs=()):
    raw = json.dumps(header).encode()
    return struct.pack(">I", len(raw)) + raw + b"".join(blobs)


def _request(instance, method, path, body=None, *, token=TOKEN):
    connection = http.client.HTTPConnection("127.0.0.1", instance.server_address[1], timeout=60)
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if body is not None:
        headers["Content-Type"] = remote_server.BINARY_FRAME_CONTENT_TYPE
    try:
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


OCR_HEADERS = {
    "Authorization": f"Bearer {TOKEN}",
    "Content-Type": remote_server.BINARY_FRAME_CONTENT_TYPE,
}


def _ocr_body(png):
    header = {
        "script": "ocr",
        "input": "in_0",
        "settings": {"quality": "best"},
        "files": [{"slot": "in_0", "filename": "page-0.png", "size": len(png)}],
    }
    return _frame(header, [png])


def _post_ocr(instance, header, blobs, **kwargs):
    files = [
        {"slot": f"in_{index}", "filename": f"page-{index}.png", "size": len(blob)}
        for index, blob in enumerate(blobs)
    ]
    return _request(
        instance, "POST", "/v1/ocr", _frame({**header, "files": files}, blobs), **kwargs
    )


def _ocr_image(instance, settings=None, *, png=None, token=TOKEN, **header):
    return _post_ocr(
        instance,
        {"script": "ocr", "input": "in_0", "settings": settings or {"quality": "best"}, **header},
        [png if png is not None else _png()],
        token=token,
    )


def _ocr_pdf(instance, settings=None, *, pages=2, **header):
    return _post_ocr(
        instance,
        {
            "script": "ocr_pdf",
            "settings": settings or {"quality": "best"},
            "pages": [
                {"page": index + 1, "slot": f"in_{index}", "dpi": 300} for index in range(pages)
            ],
            **header,
        },
        [_png() for _ in range(pages)],
    )


def _ok(response):
    """Unpack a 200 frame into (header, result, [pdf page bytes])."""
    status, raw = response
    assert status == 200, raw[:400]
    (header_len,) = struct.unpack(">I", raw[:4])
    header = json.loads(raw[4 : 4 + header_len])
    tail = raw[4 + header_len :]
    if not header["ok"]:
        assert tail == b""
        return header, None, []
    result = json.loads(tail[: header["resultSize"]])
    offset = header["resultSize"]
    blobs = []
    for page in header["pdfPages"]:
        blobs.append(tail[offset : offset + page["size"]])
        offset += page["size"]
    assert offset == len(tail)
    return header, result, blobs


def _error(response, status):
    actual, raw = response
    assert actual == status, raw[:400]
    return json.loads(raw)


def _wait_until(condition, what):
    deadline = time.monotonic() + WAIT_S
    while not condition():
        assert time.monotonic() < deadline, f"timed out waiting for {what}"
        time.sleep(0.02)


def _alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def _unavailable(ai_dir):
    with pytest.raises(remote_ocr.OcrRuntimeUnavailable) as caught:
        remote_ocr.read_active_ocr_runtime(ai_dir)
    return caught.value


def test_reads_the_committed_runtime(active):
    found = remote_ocr.read_active_ocr_runtime(active.ai_dir)

    assert found.generation == GENERATION
    assert found.artifact_version == "1.2.3"
    assert found.runtime_root == str(active.root())
    assert found.python_path == str(active.root() / "venv" / "bin" / "python")
    assert found.entrypoint == str(active.root() / "ocr_runtime_entrypoint.py")
    assert remote_ocr.capability_block(found) == {
        "available": True,
        "protocolVersion": 1,
        "generation": GENERATION,
        "artifactVersion": "1.2.3",
        "target": TARGET,
        "qualities": ["balanced", "best"],
        "providers": ["CPUExecutionProvider"],
        "models": ["pp-ocrv5-server-det", "pp-ocrv5-server-rec"],
        "searchablePdf": True,
        "snapotterVersion": "2.4.0",
    }


def test_a_host_without_the_pack_is_not_installed(runtime):
    assert _unavailable(runtime.ai_dir).reason == "not-installed"
    (runtime.v3 / "active").mkdir(parents=True)
    assert _unavailable(runtime.ai_dir).reason == "not-installed"


def test_an_unsupported_host_never_reads_runtime_state(active, monkeypatch):
    monkeypatch.setattr(remote_ocr, "_host_target", lambda: None)
    assert _unavailable(active.ai_dir).reason == "unsupported-host"


def _pending_marker(runtime, descriptor):
    runtime.activate(descriptor, status="pending")


def _missing_marker(runtime, descriptor):
    runtime.activate(descriptor)
    (runtime.v3 / "rollback" / "ocr.json").unlink()


def _marker_for_another_descriptor(runtime, descriptor):
    runtime.activate(descriptor)
    descriptor["artifact"]["version"] = "9.9.9"
    (runtime.v3 / "active" / "ocr.json").write_text(json.dumps(descriptor))


def _tampered_model(runtime, descriptor):
    runtime.activate(descriptor)
    (runtime.root() / "models" / "pp-ocrv5-server-rec.onnx").write_bytes(b"rec-gen-b")


def _tampered_entrypoint(runtime, descriptor):
    runtime.activate(descriptor)
    path = runtime.root() / "ocr_runtime_entrypoint.py"
    path.write_bytes(path.read_bytes().replace(b"recognized", b"replaced!!"))


def _symlinked_entrypoint(runtime, descriptor):
    runtime.activate(descriptor)
    path = runtime.root() / "ocr_runtime_entrypoint.py"
    real = runtime.ai_dir / "elsewhere.py"
    path.rename(real)
    path.symlink_to(real)


def _hardlinked_model(runtime, descriptor):
    runtime.activate(descriptor)
    os.link(
        runtime.root() / "models" / "pp-ocrv5-server-det.onnx", runtime.ai_dir / "second-link"
    )


def _python_outside_the_generation(runtime, descriptor):
    outside = runtime.v3 / "runtimes" / "ocr" / TARGET / "gen-z" / "python"
    outside.parent.mkdir(parents=True)
    outside.write_bytes(_python_wrapper())
    relative = f"runtimes/ocr/{TARGET}/gen-z/python"
    descriptor["runtime"]["pythonPath"] = relative
    descriptor["runtime"]["integrityFiles"]["python"]["path"] = relative
    runtime.activate(descriptor)


def _traversing_python_path(runtime, descriptor):
    relative = f"runtimes/ocr/{TARGET}/{GENERATION}/../{GENERATION}/venv/bin/python"
    descriptor["runtime"]["pythonPath"] = relative
    descriptor["runtime"]["integrityFiles"]["python"]["path"] = relative
    runtime.activate(descriptor)


def _built_for_another_target(runtime, descriptor):
    descriptor["artifact"]["target"] = "linux-arm64-cpu-py312"
    descriptor["artifact"]["arch"] = "arm64"
    runtime.activate(descriptor)


def _unhealthy(runtime, descriptor):
    descriptor["health"]["status"] = "failed"
    runtime.activate(descriptor)


def _missing_signed_index(runtime, descriptor):
    runtime.activate(descriptor)
    (runtime.v3 / descriptor["artifact"]["signedIndex"]["path"]).unlink()


def _oversized_descriptor(runtime, descriptor):
    descriptor["padding"] = "x" * remote_ocr.ACTIVE_DESCRIPTOR_MAX_BYTES
    runtime.activate(descriptor)


def _symlinked_active_directory(runtime, descriptor):
    runtime.activate(descriptor)
    (runtime.v3 / "active").rename(runtime.v3 / "active-real")
    (runtime.v3 / "active").symlink_to(runtime.v3 / "active-real")


@pytest.mark.parametrize(
    "break_it",
    [
        _pending_marker,
        _missing_marker,
        _marker_for_another_descriptor,
        _tampered_model,
        _tampered_entrypoint,
        _symlinked_entrypoint,
        _hardlinked_model,
        _python_outside_the_generation,
        _traversing_python_path,
        _built_for_another_target,
        _unhealthy,
        _missing_signed_index,
        _oversized_descriptor,
        _symlinked_active_directory,
    ],
)
def test_refuses_a_runtime_it_cannot_vouch_for(runtime, break_it):
    break_it(runtime, runtime.install())
    assert _unavailable(runtime.ai_dir).reason == "invalid-runtime"


def test_capabilities_advertise_the_runtime(server, active):
    status, raw = _request(server, "GET", "/v1/capabilities")
    assert status == 200
    block = json.loads(raw)["ocrRuntime"]
    assert block["available"] is True
    assert block["generation"] == GENERATION
    assert block["qualities"] == ["balanced", "best"]


def test_capabilities_say_when_there_is_no_runtime(server):
    status, raw = _request(server, "GET", "/v1/capabilities")
    assert status == 200
    assert json.loads(raw)["ocrRuntime"] == {"available": False, "reason": "not-installed"}


def test_ocr_needs_the_token(server, active):
    assert _error(_ocr_image(server, token=None), 401)["error"] == "unauthorized"


def test_ocr_without_a_runtime_is_a_409(server):
    body = _error(_ocr_image(server), 409)
    assert body["error"] == "ocr_runtime_unavailable"
    assert body["reason"] == "not-installed"


def test_recognizes_an_image_in_the_runtime_child(server, active):
    png = _png()
    header, result, blobs = _ok(_ocr_image(server, {"quality": "best", "enhance": True}, png=png))

    assert header["ok"] is True
    assert header["runtime"] == {
        "generation": GENERATION,
        "artifactVersion": "1.2.3",
        "target": TARGET,
        "providers": ["CPUExecutionProvider"],
        "models": {
            "pp-ocrv5-server-det": _sha256(b"det-gen-a"),
            "pp-ocrv5-server-rec": _sha256(b"rec-gen-a"),
        },
    }
    assert blobs == []
    assert result["text"] == "recognized text"
    assert result["script"] == "ocr"
    assert result["settings"] == {"quality": "best", "enhance": True}
    assert result["inputBytes"] == len(png)
    assert result["cwd"] == os.path.realpath(active.root())
    # Staged in the server's own temp dir, gone once the response is built.
    assert result["inputPath"].endswith("input_0.png")
    assert not os.path.exists(result["inputPath"])


def test_the_child_runs_in_the_runtime_environment_only(server, active):
    _, result, _ = _ok(_ocr_image(server, {"quality": "best", "language": "env"}))
    env = result["env"]

    assert env["SNAPOTTER_RUNTIME_ROOT"] == str(active.root())
    assert env["SNAPOTTER_OCR_GENERATION"] == GENERATION
    assert env["SNAPOTTER_OCR_ARTIFACT_VERSION"] == "1.2.3"
    assert env["SNAPOTTER_OCR_RUNTIME_TARGET"] == TARGET
    assert env["SNAPOTTER_OCR_PROTOCOL_VERSION"] == "1"
    assert json.loads(env["SNAPOTTER_OCR_PROVIDERS_JSON"]) == ["CPUExecutionProvider"]
    assert list(json.loads(env["SNAPOTTER_OCR_MODELS_JSON"])) == [
        "pp-ocrv5-server-det",
        "pp-ocrv5-server-rec",
    ]
    assert env["SNAPOTTER_NETWORK_DISABLED"] == "1"
    assert env["HF_HUB_OFFLINE"] == "1"
    assert "AI_REMOTE_TOKEN" not in env
    assert "HOME" not in env


def test_reuses_the_child_until_the_active_runtime_changes(server, active):
    _, first, _ = _ok(_ocr_image(server))
    _, second, _ = _ok(_ocr_image(server))
    assert second["pid"] == first["pid"]

    active.activate(active.install("gen-b", version="1.3.0"))
    header, third, _ = _ok(_ocr_image(server))
    assert third["pid"] != first["pid"]
    assert header["runtime"]["generation"] == "gen-b"
    assert header["runtime"]["artifactVersion"] == "1.3.0"
    _wait_until(lambda: not _alive(first["pid"]), "the old generation's child to exit")


def test_recognizes_pdf_pages_and_returns_the_text_layers(server, active):
    header, result, blobs = _ok(
        _ocr_pdf(
            server,
            {"quality": "balanced", "maxPages": 10, "includeLines": True, "pdfOutputDir": "/etc"},
            pdfOutput=True,
        )
    )

    assert result["pages"] == 2
    assert [page["page"] for page in result["pageArgs"]] == [1, 2]
    assert all(page["dpi"] == 300 for page in result["pageArgs"])
    assert header["pdfPages"] == [{"page": 1, "size": 16}, {"page": 2, "size": 16}]
    assert blobs == [b"%PDF-fake page 1", b"%PDF-fake page 2"]
    # Worker paths stay on the worker, and the caller never chooses one.
    assert "pdfPages" not in result
    assert result["settings"]["pdfOutputDir"] != "/etc"
    assert "snapotter-remote-ocr-" in result["settings"]["pdfOutputDir"]
    assert not os.path.exists(result["settings"]["pdfOutputDir"])


def test_pdf_pages_without_a_text_layer_request_write_nothing(server, active):
    header, result, blobs = _ok(_ocr_pdf(server, {"quality": "best", "pdfOutputDir": "/etc"}))
    assert header["pdfPages"] == []
    assert blobs == []
    assert "pdfOutputDir" not in result["settings"]


def test_refuses_an_input_that_is_not_a_png(server, active):
    body = _error(_ocr_image(server, png=b"GIF89a" + b"\x00" * 64), 400)
    assert body["error"] == "ocr_input_not_png"


def test_enforces_its_own_pixel_limit(server, active, monkeypatch):
    monkeypatch.setenv("MAX_OCR_INPUT_PIXELS", "100")
    assert _error(_ocr_image(server, png=_png(20, 20)), 413)["error"] == "ocr_input_too_large"
    _ok(_ocr_image(server, png=_png(10, 10)))

    monkeypatch.setenv("MAX_OCR_INPUT_PIXELS", "0")
    _ok(_ocr_image(server, png=_png(20, 20)))
    too_wide = _png(remote_ocr.MAX_INPUT_SIDE + 1, 1)
    assert _error(_ocr_image(server, png=too_wide), 413)["error"] == "ocr_input_too_large"


def test_enforces_its_own_page_limit(server, active, monkeypatch):
    monkeypatch.setenv("MAX_OCR_PDF_PAGES", "2")
    assert _error(_ocr_pdf(server, pages=3), 413)["error"] == "ocr_too_many_pages"

    _, result, _ = _ok(_ocr_pdf(server, {"quality": "best", "maxPages": 50}))
    assert result["settings"]["maxPages"] == 2
    _, result, _ = _ok(_ocr_pdf(server, {"quality": "best", "maxPages": 1}, pages=1))
    assert result["settings"]["maxPages"] == 1


def _record_staged_files(monkeypatch):
    staged = []
    stage_file = remote_server.RemoteAiRequestHandler._stage_file

    def recording_stage(handler, dest_path, size):
        stage_file(handler, dest_path, size)
        staged.append(dest_path)

    monkeypatch.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", recording_stage)
    return staged


def test_the_default_queue_limit_allows_one_running_and_eight_waiting(tmp_path):
    worker = remote_ocr.OcrWorker(tmp_path)
    slots = remote_ocr.DEFAULT_MAX_QUEUE + 1
    assert [worker.admit() for _ in range(slots)] == [True] * slots
    assert worker.admit() is False
    worker.release()
    assert worker.admit() is True
    for _ in range(slots):
        worker.release()


def test_caps_queued_ocr_requests_with_503_busy(active, monkeypatch):
    monkeypatch.setenv("AI_REMOTE_MAX_OCR_QUEUE", "1")
    staged = _record_staged_files(monkeypatch)
    with _running_server(active, monkeypatch) as server:
        results = {}

        def parked(key):
            results[key] = _ocr_image(server, {"quality": "best", "language": "park"})

        first = threading.Thread(target=parked, args=("first",), daemon=True)
        first.start()
        _wait_until((active.root() / "busy").exists, "the first OCR request to start")

        second = threading.Thread(target=parked, args=("second",), daemon=True)
        second.start()
        _wait_until(lambda: len(staged) >= 2, "the second request to stage and queue")

        third = _ocr_image(server, {"quality": "best"}, timeoutMs=1000)
        body = _error(third, 503)
        assert body["error"] == "ocr_busy"
        assert len(staged) == 2

        (active.root() / "release").write_text("go")
        first.join(timeout=WAIT_S)
        second.join(timeout=WAIT_S)
        assert not first.is_alive() and not second.is_alive()
        _ok(results["first"])
        _ok(results["second"])
        # The waiting slot is released when the requests finish.
        _ok(_ocr_image(server, {"quality": "best"}))
        assert len(staged) == 3


def test_a_busy_refusal_early_in_a_large_upload_still_reaches_the_client(active, monkeypatch):
    monkeypatch.setenv("AI_REMOTE_MAX_OCR_QUEUE", "1")
    staged = _record_staged_files(monkeypatch)
    with _running_server(active, monkeypatch) as server:
        results = {}

        def parked(key):
            results[key] = _ocr_image(server, {"quality": "best", "language": "park"})

        first = threading.Thread(target=parked, args=("first",), daemon=True)
        first.start()
        _wait_until((active.root() / "busy").exists, "the first OCR request to start")
        second = threading.Thread(target=parked, args=("second",), daemon=True)
        second.start()
        _wait_until(lambda: len(staged) >= 2, "the second request to stage and queue")

        connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=60)
        try:
            connection.request(
                "POST", "/v1/ocr", body=_ocr_body(b"x" * (6 * 1024 * 1024)), headers=OCR_HEADERS
            )
            response = connection.getresponse()
            assert response.status == 503
            assert json.loads(response.read())["error"] == "ocr_busy"
            assert len(staged) == 2
        finally:
            connection.close()
            (active.root() / "release").write_text("go")
            first.join(timeout=WAIT_S)
            second.join(timeout=WAIT_S)
        _ok(results["first"])
        _ok(results["second"])


def test_a_busy_refusal_is_sent_before_the_upload_finishes(active, monkeypatch):
    monkeypatch.setenv("AI_REMOTE_MAX_OCR_QUEUE", "1")
    staged = _record_staged_files(monkeypatch)
    with _running_server(active, monkeypatch) as server:
        results = {}

        def parked(key):
            results[key] = _ocr_image(server, {"quality": "best", "language": "park"})

        first = threading.Thread(target=parked, args=("first",), daemon=True)
        first.start()
        _wait_until((active.root() / "busy").exists, "the first OCR request to start")
        second = threading.Thread(target=parked, args=("second",), daemon=True)
        second.start()
        _wait_until(lambda: len(staged) >= 2, "the second request to stage and queue")

        head = "".join(
            f"{line}\r\n"
            for line in (
                "POST /v1/ocr HTTP/1.1",
                "Host: worker",
                *(f"{name}: {value}" for name, value in OCR_HEADERS.items()),
                "Content-Length: 1048576",
                "",
            )
        ).encode()
        connection = socket.create_connection(
            ("127.0.0.1", server.server_address[1]), timeout=10
        )
        try:
            connection.sendall(head + b"x" * 1024)
            raw = b""
            while b"\r\n\r\n" not in raw:
                piece = connection.recv(4096)
                assert piece
                raw += piece
            assert raw.split(b"\r\n", 1)[0].split(b" ")[1] == b"503"
            assert len(staged) == 2
        finally:
            connection.close()
            (active.root() / "release").write_text("go")
            first.join(timeout=WAIT_S)
            second.join(timeout=WAIT_S)
        _ok(results["first"])
        _ok(results["second"])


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


def test_a_busy_refusal_of_a_large_upload_stops_draining_when_the_client_stalls(
    active, monkeypatch
):
    monkeypatch.setenv("AI_REMOTE_MAX_OCR_QUEUE", "1")
    monkeypatch.setattr(remote_server, "LINGER_IDLE_S", 0.2)
    completed = _record_linger_completion(monkeypatch)
    staged = _record_staged_files(monkeypatch)
    with _running_server(active, monkeypatch) as server:
        results = {}

        def parked(key):
            results[key] = _ocr_image(server, {"quality": "best", "language": "park"})

        first = threading.Thread(target=parked, args=("first",), daemon=True)
        first.start()
        _wait_until((active.root() / "busy").exists, "the first OCR request to start")
        second = threading.Thread(target=parked, args=("second",), daemon=True)
        second.start()
        _wait_until(lambda: len(staged) >= 2, "the second request to stage and queue")

        head = "".join(
            f"{line}\r\n"
            for line in (
                "POST /v1/ocr HTTP/1.1",
                "Host: worker",
                *(f"{name}: {value}" for name, value in OCR_HEADERS.items()),
                "Content-Length: 8388608",
                "",
            )
        ).encode()
        connection = socket.create_connection(
            ("127.0.0.1", server.server_address[1]), timeout=10
        )
        try:
            connection.sendall(head + b"x" * 1024)
            raw = b""
            while b"\r\n\r\n" not in raw:
                piece = connection.recv(4096)
                assert piece
                raw += piece
            assert raw.split(b"\r\n", 1)[0].split(b" ")[1] == b"503"
            # The refusal must not read all 8 MiB from a client that stalls.
            assert completed.wait(5.0)
        finally:
            connection.close()
            (active.root() / "release").write_text("go")
            first.join(timeout=WAIT_S)
            second.join(timeout=WAIT_S)
        _ok(results["first"])
        _ok(results["second"])


def test_zero_ocr_queue_limit_is_unlimited(active, monkeypatch):
    monkeypatch.setenv("AI_REMOTE_MAX_OCR_QUEUE", "0")
    staged = _record_staged_files(monkeypatch)
    with _running_server(active, monkeypatch) as server:
        results = {}

        def parked(key):
            results[key] = _ocr_image(server, {"quality": "best", "language": "park"})

        first = threading.Thread(target=parked, args=("first",), daemon=True)
        first.start()
        _wait_until((active.root() / "busy").exists, "the first OCR request to start")

        waiters = [threading.Thread(target=parked, args=(f"w{i}",), daemon=True) for i in range(3)]
        for thread in waiters:
            thread.start()
        _wait_until(lambda: len(staged) >= 4, "all waiters to stage and queue")

        (active.root() / "release").write_text("go")
        for thread in [first, *waiters]:
            thread.join(timeout=WAIT_S)
            assert not thread.is_alive()
        for key in ("first", "w0", "w1", "w2"):
            _ok(results[key])


def test_a_runtime_error_keeps_the_child(server, active):
    _, before, _ = _ok(_ocr_image(server))
    header, result, _ = _ok(_ocr_image(server, {"quality": "best", "language": "fail"}))
    assert header["ok"] is False
    assert header["error"] == {"code": "invalid-request", "message": "quality is not supported"}
    assert result is None
    _, after, _ = _ok(_ocr_image(server))
    assert after["pid"] == before["pid"]


def test_a_request_past_its_deadline_is_a_504_and_kills_the_child(server, active):
    _, before, _ = _ok(_ocr_image(server))
    started = time.monotonic()
    body = _error(_ocr_image(server, {"quality": "best", "language": "sleep"}, timeoutMs=1000), 504)
    assert body["error"] == "ocr_runtime_timeout"
    assert time.monotonic() - started < WAIT_S
    assert not _alive(before["pid"])

    _, after, _ = _ok(_ocr_image(server))
    assert after["pid"] != before["pid"]


def test_a_crashed_child_is_a_500_and_is_replaced(server, active):
    body = _error(_ocr_image(server, {"quality": "best", "language": "crash"}), 500)
    assert body["error"] == "ocr_runtime_crashed"
    assert "exited with code 3" in body["message"]
    _, after, _ = _ok(_ocr_image(server))
    assert after["text"] == "recognized text"


def test_a_child_that_floods_stdout_is_stopped(server, active):
    body = _error(_ocr_image(server, {"quality": "best", "language": "flood"}), 500)
    assert body["error"] == "ocr_runtime_crashed"
    assert "stdout exceeded" in body["message"]


def test_oversized_text_never_leaves_the_worker(server, active):
    body = _error(_ocr_image(server, {"quality": "best", "language": "big"}), 500)
    assert "safety limit" in body["message"]


def test_a_text_layer_outside_the_output_directory_is_refused(server, active):
    body = _error(
        _ocr_pdf(server, {"quality": "best", "language": "escape"}, pdfOutput=True), 500
    )
    assert body["error"] == "ocr_runtime_crashed"
    assert "searchable PDF pages" in body["message"]


def test_a_child_that_died_while_idle_is_replaced_once(server, active):
    _, before, _ = _ok(_ocr_image(server))
    os.kill(before["pid"], 9)
    _, after, _ = _ok(_ocr_image(server))
    assert after["pid"] != before["pid"]


def test_a_client_that_hangs_up_cancels_the_run(server, active):
    _, before, _ = _ok(_ocr_image(server))
    png = _png()
    body = _frame(
        {
            "script": "ocr",
            "input": "in_0",
            "settings": {"quality": "best", "language": "sleep"},
            "files": [{"slot": "in_0", "filename": "input.png", "size": len(png)}],
        },
        [png],
    )
    with socket.create_connection(("127.0.0.1", server.server_address[1])) as client:
        client.sendall(
            b"POST /v1/ocr HTTP/1.1\r\nHost: worker\r\n"
            + f"Authorization: Bearer {TOKEN}\r\n".encode()
            + f"Content-Type: {remote_server.BINARY_FRAME_CONTENT_TYPE}\r\n".encode()
            + f"Content-Length: {len(body)}\r\n\r\n".encode()
            + body
        )
        # Hanging up before the child has the request cancels nothing worth
        # killing, so wait until it is mid-run.
        _wait_until((active.root() / "busy").exists, "the child to start the request")
    _wait_until(lambda: not _alive(before["pid"]), "the abandoned run to be killed")
    _, after, _ = _ok(_ocr_image(server))
    assert after["pid"] != before["pid"]


def test_an_idle_child_exits(server, active, monkeypatch):
    monkeypatch.setenv("AI_SIDECAR_IDLE_TIMEOUT", "0.2")
    _, result, _ = _ok(_ocr_image(server))
    _wait_until(lambda: not _alive(result["pid"]), "the idle child to exit")
    _, again, _ = _ok(_ocr_image(server))
    assert again["pid"] != result["pid"]


def _lock_path(runtime, generation=GENERATION):
    return runtime.v3 / "locks" / "generations" / "ocr" / f"{generation}.lock"


def test_holds_the_generation_lock_while_the_child_lives(server, active):
    _ok(_ocr_image(server))
    fd = os.open(_lock_path(active), os.O_RDWR)
    try:
        # What install_runtime.recover_and_gc needs before it removes a generation.
        with pytest.raises(BlockingIOError):
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        server.ocr_worker.close()
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    finally:
        os.close(fd)


def test_does_not_start_in_a_generation_being_collected(server, active, worker_log_output):
    path = _lock_path(active)
    path.parent.mkdir(parents=True)
    fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o660)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        body = _error(_ocr_image(server), 409)
        assert body["error"] == "ocr_runtime_unavailable"
    finally:
        os.close(fd)
    _ok(_ocr_image(server))
    assert "Accurate OCR request refused (invalid-runtime)" in worker_log_output.getvalue()


@pytest.mark.parametrize(
    "raw",
    [b"[" * 200_000, b'{"timeoutMs": ' + b"9" * 5_000 + b"}", b"\xff"],
    ids=["nesting past the recursion limit", "integer past the digit limit", "bad UTF-8"],
)
def test_a_frame_header_json_cannot_parse_is_a_400(server, active, raw):
    body = _error(_request(server, "POST", "/v1/ocr", struct.pack(">I", len(raw)) + raw), 400)
    assert body["error"] == "malformed_frame"
    _ok(_ocr_image(server))


def test_an_unforeseen_failure_is_a_500_and_not_a_dropped_connection(
    server, active, monkeypatch, worker_log_output
):
    def full_disk(_self, _dest_path, _size):
        raise OSError(errno.ENOSPC, "No space left on device")

    with monkeypatch.context() as patched:
        patched.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", full_disk)
        body = _error(_ocr_image(server), 500)
    assert body["error"] == "ocr_internal"
    assert "No space left on device" not in body["message"]
    assert "No space left on device" in worker_log_output.getvalue()
    _ok(_ocr_image(server))


def test_a_malformed_frame_in_a_large_ocr_upload_reaches_the_client(server, active):
    body = struct.pack(">I", 4) + b"nope" + b"x" * (6 * 1024 * 1024 - 8)
    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=60)
    try:
        connection.request("POST", "/v1/ocr", body=body, headers=OCR_HEADERS)
        response = connection.getresponse()
        assert response.status == 400
        assert response.getheader("Connection") == "close"
        assert json.loads(response.read())["error"] == "malformed_frame"
    finally:
        connection.close()


def test_an_unavailable_runtime_refusal_on_a_large_ocr_upload_reaches_the_client(server):
    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=60)
    try:
        connection.request(
            "POST", "/v1/ocr", body=_ocr_body(b"x" * (6 * 1024 * 1024)), headers=OCR_HEADERS
        )
        response = connection.getresponse()
        assert response.status == 409
        assert response.getheader("Connection") == "close"
        assert json.loads(response.read())["error"] == "ocr_runtime_unavailable"
    finally:
        connection.close()


def test_a_failure_early_in_a_large_upload_still_reaches_the_client(server, active, monkeypatch):
    # Closing a socket with megabytes of upload unread resets the connection
    # before the client reads any status, so the worker reads the rest first.
    def full_disk(_self, _dest_path, _size):
        raise OSError(errno.ENOSPC, "No space left on device")

    connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=60)
    try:
        with monkeypatch.context() as patched:
            patched.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", full_disk)
            connection.request(
                "POST", "/v1/ocr", body=_ocr_body(b"x" * (6 * 1024 * 1024)), headers=OCR_HEADERS
            )
            response = connection.getresponse()
            assert response.status == 500
            assert json.loads(response.read())["error"] == "ocr_internal"
        # Read to its end, the upload leaves the connection ready for the next request.
        kept = connection.sock
        assert kept is not None
        connection.request("GET", "/livez")
        assert connection.getresponse().status == 200
        assert connection.sock is kept
    finally:
        connection.close()


def test_an_upload_that_stalls_is_a_408(server, active, monkeypatch):
    monkeypatch.setattr(server, "read_timeout_s", 1.0)
    body = _ocr_body(_png())
    head = "".join(
        f"{line}\r\n"
        for line in (
            "POST /v1/ocr HTTP/1.1",
            "Host: worker",
            *(f"{name}: {value}" for name, value in OCR_HEADERS.items()),
            f"Content-Length: {len(body)}",
            "",
        )
    ).encode()
    address = ("127.0.0.1", server.server_address[1])
    # The client's own timeout only bounds a failing run.
    with socket.create_connection(address, timeout=10) as client:
        client.sendall(head + body[:-3])
        raw = b""
        while piece := client.recv(65536):
            raw += piece
    status_line, _, rest = raw.partition(b"\r\n")
    assert status_line.split(b" ")[1] == b"408", raw[:400]
    assert json.loads(rest.partition(b"\r\n\r\n")[2])["error"] == "request_timeout"


def test_a_client_that_resets_mid_upload_is_not_an_internal_error(
    server, active, monkeypatch, worker_log_output
):
    def client_reset(_self, _dest_path, _size):
        raise ConnectionResetError(errno.ECONNRESET, "Connection reset by peer")

    monkeypatch.setattr(remote_server.RemoteAiRequestHandler, "_stage_file", client_reset)
    # No status at all: the worker hangs up on a client it believes is gone.
    with pytest.raises(ConnectionError):
        _ocr_image(server)
    assert worker_log_output.getvalue() == ""


def test_the_ocr_answer_is_written_under_a_timeout(server, active, monkeypatch):
    # The timeout stays off while the runtime works, and the response writer
    # arms it for each write so a slow reader keeps making progress while a
    # client that stops reading is dropped.
    assert server.read_timeout_s > 0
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
    _ok(_ocr_image(server))
    assert writes and writes[0]
    observed = writes[0]
    assert all(timeout == server.read_timeout_s for timeout, _ in observed)
    assert max(length for _, length in observed) <= remote_server.RESPONSE_WRITE_CHUNK_BYTES


def test_a_runtime_that_cannot_be_inspected_leaves_the_rest_of_capabilities(
    server, active, monkeypatch
):
    def unreadable(_ai_dir):
        raise OSError(errno.EIO, "Input/output error")

    monkeypatch.setattr(remote_ocr, "read_active_ocr_runtime", unreadable)
    status, raw = _request(server, "GET", "/v1/capabilities")
    assert status == 200
    capabilities = json.loads(raw)
    assert capabilities["ocrRuntime"] == {"available": False, "reason": "probe-failed"}
    assert capabilities["protocolVersion"] == 1


def test_a_live_client_on_a_high_descriptor_is_not_taken_for_gone():
    # select() cannot watch a descriptor numbered 1024 or above, and a worker
    # with many connections open gets there without any help.
    high = 1500
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    if hard != resource.RLIM_INFINITY and hard <= high:
        pytest.skip("the descriptor limit is too low to open a high descriptor")
    near, far = socket.socketpair()
    lifted = None
    try:
        if soft <= high:
            resource.setrlimit(resource.RLIMIT_NOFILE, (high + 1, hard))
        lifted = socket.socket(fileno=os.dup2(near.fileno(), high))
        handler = types.SimpleNamespace(connection=lifted)
        assert remote_server.RemoteAiRequestHandler._client_gone(handler) is False
        far.close()
        assert remote_server.RemoteAiRequestHandler._client_gone(handler) is True
    finally:
        for sock in (lifted, near, far):
            if sock is not None:
                sock.close()
        resource.setrlimit(resource.RLIMIT_NOFILE, (soft, hard))


def _plan(header, slots=("in_0",), max_pages=50):
    return remote_ocr.plan_request(header, list(slots), max_pages=max_pages)


@pytest.mark.parametrize(
    "header",
    [
        {"script": "remove_bg", "input": "in_0"},
        {"script": "ocr"},
        {"script": "ocr", "input": "in_1"},
        {"script": "ocr", "input": "in_0", "settings": []},
        {"script": "ocr", "input": "in_0", "timeoutMs": "soon"},
        {"script": "ocr", "input": "in_0", "timeoutMs": 10**400},
        {"script": "ocr_pdf"},
        {"script": "ocr_pdf", "pages": []},
        {"script": "ocr_pdf", "pages": [{"page": 0, "slot": "in_0"}]},
        {"script": "ocr_pdf", "pages": [{"page": True, "slot": "in_0"}]},
        {"script": "ocr_pdf", "pages": [{"page": 1, "slot": "in_9"}]},
        {"script": "ocr_pdf", "pages": [{"page": 1, "slot": "in_0", "dpi": 0}]},
        {"script": "ocr_pdf", "pages": [{"page": 1, "slot": "in_0", "dpi": 10**400}]},
        {"script": "ocr_pdf", "pages": [{"page": 1, "slot": "in_0"}], "pdfOutput": "yes"},
        {
            "script": "ocr_pdf",
            "pages": [{"page": 1, "slot": "in_0"}],
            "settings": {"maxPages": -1},
        },
    ],
)
def test_refuses_a_malformed_request(header):
    with pytest.raises(remote_ocr.OcrRequestError) as caught:
        _plan(header)
    assert caught.value.status == 400


def test_every_uploaded_page_is_used_exactly_once():
    pages = [{"page": 1, "slot": "in_0"}, {"page": 2, "slot": "in_0"}]
    with pytest.raises(remote_ocr.OcrRequestError):
        _plan({"script": "ocr_pdf", "pages": pages}, slots=("in_0", "in_1"))
    with pytest.raises(remote_ocr.OcrRequestError):
        _plan({"script": "ocr_pdf", "pages": pages[:1]}, slots=("in_0", "in_1"))
    with pytest.raises(remote_ocr.OcrRequestError):
        _plan({"script": "ocr", "input": "in_0"}, slots=("in_0", "in_1"))


def test_only_known_settings_reach_the_child():
    plan = _plan(
        {
            "script": "ocr",
            "input": "in_0",
            "settings": {"quality": "best", "pdfOutputDir": "/etc", "modelDir": "/tmp/evil"},
        }
    )
    assert plan.settings == {"quality": "best"}


@pytest.mark.parametrize(
    ("requested", "worker_max", "expected"),
    [(None, 50, 50), (0, 50, 50), (10, 50, 10), (80, 50, 50), (None, 0, None), (0, 0, 0), (7, 0, 7)],
)
def test_the_stricter_page_cap_wins(requested, worker_max, expected):
    settings = {} if requested is None else {"maxPages": requested}
    plan = _plan(
        {"script": "ocr_pdf", "pages": [{"page": 1, "slot": "in_0"}], "settings": settings},
        max_pages=worker_max,
    )
    assert plan.settings.get("maxPages") == expected


def test_request_timeouts_are_clamped():
    def timeout(value):
        return _plan({"script": "ocr", "input": "in_0", "timeoutMs": value}).timeout_s

    assert _plan({"script": "ocr", "input": "in_0"}).timeout_s == remote_ocr.DEFAULT_TIMEOUT_S
    assert timeout(1) == remote_ocr.MIN_TIMEOUT_S
    assert timeout(90_000) == 90
    assert timeout(10**12) == remote_ocr.MAX_TIMEOUT_S


@pytest.mark.parametrize(
    ("raw", "expected"),
    [(None, 600), ("", 600), ("  ", 600), ("0", 0), ("45", 45), ("-1", 600), ("soon", 600), ("nan", 600)],
)
def test_idle_timeout_reads_like_the_api_dispatcher(raw, expected):
    env = {} if raw is None else {"AI_SIDECAR_IDLE_TIMEOUT": raw}
    assert remote_ocr.idle_timeout_s(env) == expected
