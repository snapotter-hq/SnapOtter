"""Contract tests for session_cache: the byte budget, LRU eviction, the
providers-in-key rule, per-call-option passthrough, and idle eviction that
never races an in-flight request. No GPU or ONNX needed; sessions are plain
objects and the clock is passed in."""
import os
import sys
import threading
import weakref

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import session_cache  # noqa: E402

CUDA = ["CUDAExecutionProvider", "CPUExecutionProvider"]
CPU = ["CPUExecutionProvider"]
MB = 1024 * 1024


class Session:
    pass


@pytest.fixture(autouse=True)
def fresh_cache(monkeypatch):
    session_cache._entries.clear()
    session_cache._used_this_request.clear()
    session_cache._busy = False
    monkeypatch.setattr(session_cache, "_auto_budget_cache", None)
    monkeypatch.delenv(session_cache.DISPATCHER_ENV, raising=False)
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", str(100 * MB))
    monkeypatch.delenv("AI_SESSION_IDLE_TIMEOUT", raising=False)
    yield
    session_cache._entries.clear()
    session_cache._busy = False


def counting_factory():
    made = []

    def create():
        made.append(Session())
        return made[-1]

    return create, made


def test_second_call_reuses_the_session():
    create, made = counting_factory()
    a = session_cache.get_session("m", CUDA, create, 10 * MB)
    b = session_cache.get_session("m", CUDA, create, 10 * MB)
    assert a is b
    assert len(made) == 1


def test_providers_are_part_of_the_key():
    create, made = counting_factory()
    cuda = session_cache.get_session("m", CUDA, create, 10 * MB)
    cpu = session_cache.get_session("m", CPU, create, 10 * MB)
    assert cuda is not cpu
    assert len(made) == 2


def test_call_options_bypass_the_cache():
    create, _ = counting_factory()
    a = session_cache.get_session("m", CUDA, create, 10 * MB, sess_options="x")
    b = session_cache.get_session("m", CUDA, create, 10 * MB, sess_options="x")
    assert a is not b
    assert not session_cache._entries


def test_unknown_cost_is_not_cached():
    create, _ = counting_factory()
    session_cache.get_session("m", CUDA, create, None)
    assert not session_cache._entries


def test_session_larger_than_budget_is_built_but_not_cached():
    create, made = counting_factory()
    session_cache.get_session("big", CUDA, create, 101 * MB)
    assert len(made) == 1
    assert not session_cache._entries


def test_oversized_session_makes_room_instead_of_loading_beside_the_cache():
    create, made = counting_factory()
    session_cache.get_session("small", CUDA, create, 30 * MB)
    ref = weakref.ref(made[0])
    del made[:]
    session_cache.get_session("big", CUDA, create, 101 * MB)
    assert not session_cache._entries
    assert ref() is None


def test_cpu_sessions_are_cached_only_with_an_explicit_budget(monkeypatch):
    monkeypatch.delenv("AI_SESSION_CACHE_BYTES")
    monkeypatch.setattr(session_cache, "_auto_budget", lambda: 100 * MB)
    assert session_cache.budget_bytes(CPU) == 0
    assert session_cache.budget_bytes(CUDA) == 100 * MB
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", str(50 * MB))
    assert session_cache.budget_bytes(CPU) == 50 * MB


def test_evict_all_reports_whether_it_freed_anything():
    assert session_cache.evict_all("empty") is False
    create, _ = counting_factory()
    session_cache.get_session("a", CUDA, create, 10 * MB)
    assert session_cache.evict_all("full") is True


def test_no_gpu_probe_result_is_memoized(monkeypatch):
    monkeypatch.setenv(session_cache.DISPATCHER_ENV, "1")
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    calls = []
    monkeypatch.setattr(session_cache, "_total_vram_bytes", lambda: calls.append(1) or 0)
    assert session_cache._auto_budget() == 0
    assert session_cache._auto_budget() == 0
    assert len(calls) == 1


def test_per_request_process_skips_the_vram_probe(monkeypatch):
    monkeypatch.delenv(session_cache.DISPATCHER_ENV, raising=False)
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    monkeypatch.delenv("AI_SESSION_CACHE_BYTES")
    calls = []
    monkeypatch.setattr(session_cache, "_total_vram_bytes", lambda: calls.append(1) or 10_000 * MB)
    assert session_cache._auto_budget() == 0
    assert session_cache.budget_bytes(CUDA) == 0
    assert calls == []


def test_per_request_process_still_honors_explicit_budget(monkeypatch):
    monkeypatch.delenv(session_cache.DISPATCHER_ENV, raising=False)
    calls = []
    monkeypatch.setattr(session_cache, "_total_vram_bytes", lambda: calls.append(1) or 10_000 * MB)
    assert session_cache.budget_bytes(CUDA) == 100 * MB
    assert calls == []


def test_unpinned_gpu_uses_the_smallest_card(monkeypatch):
    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    _fake_smi(monkeypatch, "24576\n12288\n")
    assert session_cache._total_vram_bytes() == 12288 * MB
    monkeypatch.setenv("CUDA_VISIBLE_DEVICES", "GPU-8f2a1c0e-0000-0000-0000-000000000000")
    assert session_cache._total_vram_bytes() == 12288 * MB


def test_budget_of_one_byte_disables_caching(monkeypatch):
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", "1")
    create, made = counting_factory()
    session_cache.get_session("m", CUDA, create, 10 * MB)
    session_cache.get_session("m", CUDA, create, 10 * MB)
    assert len(made) == 2


def test_no_gpu_and_no_env_budget_means_no_caching(monkeypatch):
    monkeypatch.delenv("AI_SESSION_CACHE_BYTES")
    monkeypatch.setattr(session_cache, "_auto_budget", lambda: 0)
    create, made = counting_factory()
    session_cache.get_session("m", CPU, create, 1 * MB)
    session_cache.get_session("m", CPU, create, 1 * MB)
    assert len(made) == 2


def test_forced_cpu_override_zeroes_the_auto_budget(monkeypatch):
    monkeypatch.setenv(session_cache.DISPATCHER_ENV, "1")
    monkeypatch.setenv("SNAPOTTER_GPU", "0")
    assert session_cache._auto_budget() == 0


def test_two_tools_exceeding_the_budget_evict_the_least_recently_used():
    create, _ = counting_factory()
    session_cache.get_session("a", CUDA, create, 60 * MB)
    session_cache.get_session("b", CUDA, create, 60 * MB)
    assert [k[0] for k in session_cache._entries] == ["b"]


def test_a_hit_refreshes_recency():
    create, _ = counting_factory()
    session_cache.get_session("a", CUDA, create, 40 * MB)
    session_cache.get_session("b", CUDA, create, 40 * MB)
    session_cache.get_session("a", CUDA, create, 40 * MB)
    session_cache.get_session("c", CUDA, create, 40 * MB)
    assert sorted(k[0] for k in session_cache._entries) == ["a", "c"]


def test_eviction_actually_releases_the_session():
    create, made = counting_factory()
    session_cache.get_session("a", CUDA, create, 60 * MB)
    ref = weakref.ref(made.pop())
    session_cache.get_session("b", CUDA, create, 60 * MB)
    assert ref() is None


def test_forget_drops_only_the_named_key():
    create, made = counting_factory()
    session_cache.get_session("m", CUDA, create, 10 * MB)
    session_cache.get_session("other", CUDA, create, 10 * MB)
    assert session_cache.forget("m", CUDA, "test") is True
    assert session_cache.forget("m", CUDA, "test") is False
    assert [k[0] for k in session_cache._entries] == ["other"]
    session_cache.get_session("m", CUDA, create, 10 * MB)
    assert len(made) == 3


def test_forget_leaves_the_session_usable_by_its_caller():
    create, _ = counting_factory()
    held = session_cache.get_session("m", CUDA, create, 10 * MB)
    session_cache.forget("m", CUDA, "test")
    assert isinstance(held, Session)
    assert not session_cache._used_this_request


def test_evict_all_clears_everything():
    create, _ = counting_factory()
    session_cache.get_session("a", CUDA, create, 10 * MB)
    session_cache.get_session("b", CUDA, create, 10 * MB)
    session_cache.evict_all("test")
    assert not session_cache._entries


def test_idle_eviction_drops_only_stale_entries(monkeypatch):
    monkeypatch.setenv("AI_SESSION_IDLE_TIMEOUT", "60")
    create, _ = counting_factory()
    session_cache.get_session("old", CUDA, create, 10 * MB)
    session_cache.get_session("new", CUDA, create, 10 * MB)
    now = session_cache._entries[("new", tuple(CUDA))].last_used
    session_cache._entries[("old", tuple(CUDA))].last_used = now - 61
    assert session_cache.evict_idle(now) == 1
    assert [k[0] for k in session_cache._entries] == ["new"]


def test_idle_eviction_never_runs_during_a_request(monkeypatch):
    monkeypatch.setenv("AI_SESSION_IDLE_TIMEOUT", "60")
    create, _ = counting_factory()
    session_cache.request_started()
    session_cache.get_session("m", CUDA, create, 10 * MB)
    entry = session_cache._entries[("m", tuple(CUDA))]
    started = entry.last_used
    assert session_cache.evict_idle(started + 10_000) == 0
    # A long job must not count as idle time: finishing refreshes last_used.
    entry.last_used = started - 1_000
    session_cache.request_finished()
    assert entry.last_used > started - 1_000
    assert session_cache.evict_idle(entry.last_used + 59) == 0
    assert session_cache._entries
    # `(last_used + 60) - last_used` can round to 59.999... in float, so step a
    # hair past the timeout instead of asserting on an unrepresentable boundary.
    assert session_cache.evict_idle(entry.last_used + 60.001) == 1


# --- eviction log lines (issue #6511) ---------------------------------------
#
# The remote worker swaps sys.stderr for a pipe while a tool runs, and the
# cache is evicted from inside that window. A line printed to sys.stderr would
# be returned to the API as that tool's own output.

def _log_lines(worker_log_output, capsys):
    assert capsys.readouterr().err == ""
    return worker_log_output.getvalue().splitlines()


def test_making_room_is_logged_off_stderr(worker_log_output, capsys):
    create, _ = counting_factory()
    session_cache.get_session("first", CUDA, create, 60 * MB)
    session_cache.get_session("second", CUDA, create, 60 * MB)
    assert _log_lines(worker_log_output, capsys) == [
        "[session-cache] evicted first to fit a new session"
    ]


def test_evict_all_is_logged_off_stderr(worker_log_output, capsys):
    create, _ = counting_factory()
    session_cache.get_session("m", CUDA, create, 10 * MB)
    session_cache.evict_all("out of memory")
    assert _log_lines(worker_log_output, capsys) == [
        "[session-cache] evicted all sessions (out of memory)"
    ]


def test_forget_is_logged_off_stderr(worker_log_output, capsys):
    create, _ = counting_factory()
    session_cache.get_session("m", CUDA, create, 10 * MB)
    session_cache.forget("m", CUDA, "onnxruntime dropped CUDA")
    assert _log_lines(worker_log_output, capsys) == [
        "[session-cache] evicted m (onnxruntime dropped CUDA)"
    ]


def test_idle_eviction_is_logged_off_stderr(monkeypatch, worker_log_output, capsys):
    monkeypatch.setenv("AI_SESSION_IDLE_TIMEOUT", "60")
    create, _ = counting_factory()
    session_cache.get_session("m", CUDA, create, 10 * MB)
    last_used = session_cache._entries[("m", tuple(CUDA))].last_used
    assert session_cache.evict_idle(last_used + 61) == 1
    assert _log_lines(worker_log_output, capsys) == [
        "[session-cache] evicted m after 60s idle"
    ]


def test_a_failing_idle_sweep_is_logged_off_stderr(monkeypatch, worker_log_output, capsys):
    sweeps = []

    def failing_sweep():
        sweeps.append(1)
        if len(sweeps) > 1:
            # Not an Exception, so it ends the reaper thread after one failure.
            raise SystemExit
        raise RuntimeError("nvidia-smi went away")

    # pytest's own hook would report the SystemExit; the default one ignores it.
    monkeypatch.setattr(threading, "excepthook", threading.__excepthook__)
    monkeypatch.setattr(session_cache, "_reaper", None)
    monkeypatch.setattr(session_cache, "_REAPER_POLL_S", 0)
    monkeypatch.setattr(session_cache, "evict_idle", failing_sweep)
    session_cache.start_idle_reaper()
    session_cache._reaper.join(timeout=10)

    assert not session_cache._reaper.is_alive()
    assert _log_lines(worker_log_output, capsys) == [
        "[session-cache] idle eviction failed: nvidia-smi went away"
    ]


def test_failed_create_leaves_no_entry():
    def boom():
        raise RuntimeError("load failed")

    with pytest.raises(RuntimeError):
        session_cache.get_session("m", CUDA, boom, 10 * MB)
    assert not session_cache._entries


def test_session_cost_scales_with_file_size_and_provider(tmp_path):
    onnx = tmp_path / "m.onnx"
    onnx.write_bytes(b"x" * 1000)
    assert session_cache.session_cost(str(onnx), CUDA) == 1000 * 8
    assert session_cache.session_cost(str(onnx), CPU) == 1000 * 4
    assert session_cache.session_cost(str(tmp_path / "missing.onnx"), CUDA) is None


def test_env_parsing_falls_back_on_garbage(monkeypatch):
    monkeypatch.setenv("AI_SESSION_IDLE_TIMEOUT", "soon")
    assert session_cache.idle_timeout_s() == session_cache.AUTO_IDLE_TIMEOUT_S
    monkeypatch.setenv("AI_SESSION_IDLE_TIMEOUT", "-5")
    assert session_cache.idle_timeout_s() == session_cache.AUTO_IDLE_TIMEOUT_S


def test_reaper_loop_never_evicts_a_session_mid_request(monkeypatch):
    import threading
    import time

    monkeypatch.setenv("AI_SESSION_IDLE_TIMEOUT", "1")
    create, made = counting_factory()
    stop = threading.Event()

    def hammer():
        while not stop.is_set():
            # Far-future clock: everything looks idle, so only the busy flag protects it.
            session_cache.evict_idle(time.monotonic() + 10_000)

    t = threading.Thread(target=hammer)
    t.start()
    try:
        for _ in range(200):
            session_cache.request_started()
            session = session_cache.get_session("m", CUDA, create, 10 * MB)
            time.sleep(0.001)
            assert session_cache.get_session("m", CUDA, create, 10 * MB) is session
            session_cache.request_finished()
    finally:
        stop.set()
        t.join()


def _fake_smi(monkeypatch, stdout, returncode=0):
    import subprocess
    import types

    monkeypatch.setitem(sys.modules, "torch", None)  # import torch raises ImportError
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *a, **k: types.SimpleNamespace(returncode=returncode, stdout=stdout),
    )


def test_total_vram_falls_back_to_nvidia_smi_without_torch(monkeypatch):
    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    _fake_smi(monkeypatch, "24576\n")
    assert session_cache._total_vram_bytes() == 24576 * MB


def test_total_vram_reads_the_visible_device(monkeypatch):
    monkeypatch.setenv("CUDA_VISIBLE_DEVICES", "1")
    _fake_smi(monkeypatch, "12288\n24576\n")
    assert session_cache._total_vram_bytes() == 24576 * MB


@pytest.mark.parametrize("hidden", ["", "-1"])
def test_hidden_gpus_mean_no_vram(monkeypatch, hidden):
    monkeypatch.setenv("CUDA_VISIBLE_DEVICES", hidden)
    _fake_smi(monkeypatch, "24576\n")
    assert session_cache._total_vram_bytes() == 0


def test_missing_nvidia_smi_means_no_vram(monkeypatch):
    import subprocess

    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    monkeypatch.setitem(sys.modules, "torch", None)

    def boom(*a, **k):
        raise FileNotFoundError("nvidia-smi")

    monkeypatch.setattr(subprocess, "run", boom)
    assert session_cache._total_vram_bytes() == 0


def test_auto_budget_is_forty_percent_of_vram_and_memoized(monkeypatch):
    calls = []
    monkeypatch.setenv(session_cache.DISPATCHER_ENV, "1")
    monkeypatch.setattr(session_cache, "_auto_budget_cache", None)
    monkeypatch.setattr(
        session_cache, "_total_vram_bytes", lambda: calls.append(1) or 10_000 * MB
    )
    monkeypatch.delenv("SNAPOTTER_GPU", raising=False)
    assert session_cache._auto_budget() == 4_000 * MB
    session_cache._auto_budget()
    assert len(calls) == 1



def test_device_vram_reads_total_and_free_from_nvidia_smi(monkeypatch):
    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    _fake_smi(monkeypatch, "12282, 11520\n")
    assert session_cache.device_vram_bytes() == (12282 * MB, 11520 * MB)


def test_device_vram_reads_the_visible_device(monkeypatch):
    monkeypatch.setenv("CUDA_VISIBLE_DEVICES", "1")
    _fake_smi(monkeypatch, "8192, 7000\n24576, 23000\n")
    assert session_cache.device_vram_bytes() == (24576 * MB, 23000 * MB)


def test_device_vram_is_unknown_when_the_gpu_cannot_be_pinned(monkeypatch):
    # The smaller card must not stand in for the one ORT runs on.
    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    _fake_smi(monkeypatch, "24576, 23000\n8192, 7000\n")
    assert session_cache.device_vram_bytes() == (0, 0)


@pytest.mark.parametrize("hidden", ["", "-1"])
def test_device_vram_is_unknown_when_gpus_are_hidden(monkeypatch, hidden):
    monkeypatch.setenv("CUDA_VISIBLE_DEVICES", hidden)
    _fake_smi(monkeypatch, "12282, 11520\n")
    assert session_cache.device_vram_bytes() == (0, 0)


def test_device_vram_is_unknown_when_nvidia_smi_fails(monkeypatch):
    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    _fake_smi(monkeypatch, "", returncode=9)
    assert session_cache.device_vram_bytes() == (0, 0)
