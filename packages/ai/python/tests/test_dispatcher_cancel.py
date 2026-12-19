"""Cooperative cancellation of one request on the shared dispatcher (#6432).

A cancel sentinel written by the bridge makes a watcher interrupt the script's
main thread with KeyboardInterrupt. The dispatcher turns that into a canceled
response and keeps its warm process alive for the next request instead of
taking every other AI job down with it.
"""
import json
import os
import sys
import threading
import time

os.environ.setdefault("DISPATCHER_PROFILE", "docs")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import dispatcher  # noqa: E402


def test_cancel_file_interrupts_running_script_and_returns_canceled(tmp_path, monkeypatch):
    marker = tmp_path / "cleanup.txt"
    (tmp_path / "probe.py").write_text(
        "import sys, time\n"
        "print('[probe] started', file=sys.stderr, flush=True)\n"
        "try:\n"
        "    for _ in range(100):\n"
        "        time.sleep(0.05)\n"
        "except KeyboardInterrupt:\n"
        "    print('[probe] interrupted', file=sys.stderr, flush=True)\n"
        "    raise\n"
        "finally:\n"
        "    with open(sys.argv[1], 'w') as f:\n"
        "        f.write('cleaned')\n"
    )
    monkeypatch.setattr(dispatcher, "__file__", str(tmp_path / "dispatcher.py"))
    monkeypatch.setattr(dispatcher, "ALLOWED_SCRIPTS", set(dispatcher.ALLOWED_SCRIPTS) | {"probe"})

    cancel_file = tmp_path / "snapotter-ai-cancel-probe.flag"

    def request_cancel():
        time.sleep(0.2)
        cancel_file.write_text("1")

    timer = threading.Thread(target=request_cancel)
    timer.start()
    started = time.monotonic()
    try:
        out, code = dispatcher._run_script_main(
            "probe", [str(marker)], cancel_file=str(cancel_file)
        )
    finally:
        timer.join(timeout=5)
    elapsed = time.monotonic() - started

    assert code == 1
    assert json.loads(out) == {"success": False, "error": "canceled"}
    assert not cancel_file.exists()
    assert marker.read_text() == "cleaned"
    assert elapsed < 4


def test_cancel_response_survives_a_script_that_redirected_stdout(tmp_path, monkeypatch):
    (tmp_path / "probe.py").write_text(
        "import os, time\n"
        "saved = os.dup(1)\n"
        "os.dup2(2, 1)\n"
        "try:\n"
        "    for _ in range(100):\n"
        "        time.sleep(0.05)\n"
        "except KeyboardInterrupt:\n"
        "    os.close(saved)\n"
        "    raise\n"
    )
    monkeypatch.setattr(dispatcher, "__file__", str(tmp_path / "dispatcher.py"))
    monkeypatch.setattr(dispatcher, "ALLOWED_SCRIPTS", set(dispatcher.ALLOWED_SCRIPTS) | {"probe"})

    cancel_file = tmp_path / "snapotter-ai-cancel-probe.flag"

    def request_cancel():
        time.sleep(0.2)
        cancel_file.write_text("1")

    timer = threading.Thread(target=request_cancel)
    timer.start()
    try:
        out, code = dispatcher._run_script_main("probe", [], cancel_file=str(cancel_file))
    finally:
        timer.join(timeout=5)

    assert code == 1
    assert json.loads(out) == {"success": False, "error": "canceled"}


def test_main_ignores_a_cancel_path_outside_the_temp_directory(monkeypatch, tmp_path):
    import gpu
    import io
    import session_cache

    monkeypatch.delenv(session_cache.DISPATCHER_ENV, raising=False)
    monkeypatch.setattr(gpu, "gpu_available", lambda: False)
    monkeypatch.setattr(gpu, "gpu_frameworks_available", lambda: {})
    monkeypatch.setattr(session_cache, "start_idle_reaper", lambda: None)
    calls = []

    def fake_run(script_name, args):
        calls.append((script_name, args))
        return json.dumps({"success": True}), 0

    monkeypatch.setattr(dispatcher, "_run_script_main", fake_run)
    outside = tmp_path / "snapotter-ai-cancel-00000000-0000-0000-0000-000000000000.flag"
    outside.write_text("1")
    monkeypatch.setattr(
        sys,
        "stdin",
        io.StringIO(
            json.dumps(
                {
                    "id": "r1",
                    "script": "doc_health",
                    "args": [],
                    "_cancelFile": str(outside),
                }
            )
            + "\n"
        ),
    )

    dispatcher.main()

    assert calls == [("doc_health", [])]
    assert outside.exists()


def test_cancel_path_validation_requires_bridge_name_in_tempdir(tmp_path):
    import tempfile
    import uuid

    valid = os.path.join(tempfile.gettempdir(), f"snapotter-ai-cancel-{uuid.uuid4()}.flag")
    assert dispatcher._is_valid_cancel_file(valid)
    assert not dispatcher._is_valid_cancel_file(os.path.join(str(tmp_path), os.path.basename(valid)))
    assert not dispatcher._is_valid_cancel_file(os.path.join(tempfile.gettempdir(), "cancel.flag"))
    assert not dispatcher._is_valid_cancel_file(None)


def test_queued_request_with_an_existing_sentinel_is_canceled_before_it_runs(tmp_path, monkeypatch):
    marker = tmp_path / "ran"
    (tmp_path / "probe.py").write_text(
        "import sys\n" "open(sys.argv[1], 'w').write('ran')\n"
    )
    monkeypatch.setattr(dispatcher, "__file__", str(tmp_path / "dispatcher.py"))
    monkeypatch.setattr(dispatcher, "ALLOWED_SCRIPTS", set(dispatcher.ALLOWED_SCRIPTS) | {"probe"})
    cancel_file = tmp_path / "snapotter-ai-cancel-00000000-0000-0000-0000-000000000000.flag"
    cancel_file.write_text("1")

    out, code = dispatcher._run_script_main(
        "probe", [str(marker)], cancel_file=str(cancel_file)
    )

    assert code == 1
    assert json.loads(out) == {"success": False, "error": "canceled"}
    assert not marker.exists()
    assert not cancel_file.exists()


def test_cancel_after_partial_stdout_is_not_counted_as_a_failure(tmp_path, monkeypatch):
    (tmp_path / "probe.py").write_text(
        "import time\n"
        "print('partial', end='', flush=True)\n"
        "try:\n"
        "    for _ in range(100):\n"
        "        time.sleep(0.05)\n"
        "except KeyboardInterrupt:\n"
        "    raise\n"
    )
    monkeypatch.setattr(dispatcher, "__file__", str(tmp_path / "dispatcher.py"))
    monkeypatch.setattr(dispatcher, "ALLOWED_SCRIPTS", set(dispatcher.ALLOWED_SCRIPTS) | {"probe"})
    cancel_file = tmp_path / "snapotter-ai-cancel-probe.flag"

    def request_cancel():
        time.sleep(0.2)
        cancel_file.write_text("1")

    timer = threading.Thread(target=request_cancel)
    timer.start()
    try:
        out, code = dispatcher._run_script_main("probe", [], cancel_file=str(cancel_file))
    finally:
        timer.join(timeout=5)

    assert code == 1
    assert out.splitlines()[-1] == json.dumps({"success": False, "error": "canceled"})
    assert dispatcher._extract_failure_detail(out, code) == ("ignored", "")


def test_no_cancel_file_lets_the_script_finish(tmp_path, monkeypatch):
    (tmp_path / "probe.py").write_text("print('{}')\n".format('{"success": true}'))
    monkeypatch.setattr(dispatcher, "__file__", str(tmp_path / "dispatcher.py"))
    monkeypatch.setattr(dispatcher, "ALLOWED_SCRIPTS", set(dispatcher.ALLOWED_SCRIPTS) | {"probe"})

    out, code = dispatcher._run_script_main("probe", [])

    assert (out, code) == ('{"success": true}', 0)
