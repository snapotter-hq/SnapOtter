import io
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import session_cache  # noqa: E402
import worker_log  # noqa: E402

# Set by CI's Python sidecar job, which installs every optional module these
# suites gate on. A skip for a missing module there means an install broke and
# a suite silently stopped running, which is how most of this directory ran
# nowhere for months (#1630). Local runs leave it unset and skip as before.
STRICT_DEPS_ENV = "REQUIRE_PYTHON_TEST_DEPS"
_missing_module_skips = []


def _note_missing_module(reason, nodeid):
    if os.environ.get(STRICT_DEPS_ENV) != "1":
        return
    text = str(reason)
    if "could not import" in text:
        _missing_module_skips.append(f"{nodeid}: {text}")


def pytest_collectreport(report):
    # A module-level pytest.importorskip skips the whole module before any item
    # exists, so its reason only reaches this hook.
    if report.outcome == "skipped":
        _note_missing_module(report.longrepr, report.nodeid)


def pytest_runtest_logreport(report):
    # The huggingface_hub gate runs inside one test rather than at import.
    if report.skipped:
        _note_missing_module(report.longrepr, report.nodeid)


def pytest_sessionfinish(session, exitstatus):
    if exitstatus == 0 and _missing_module_skips:
        print(f"\n{STRICT_DEPS_ENV}=1 but these suites skipped for a missing module:")
        for skip in _missing_module_skips:
            print(f"  {skip}")
        session.exitstatus = pytest.ExitCode.TESTS_FAILED


@pytest.fixture(autouse=True)
def isolate_session_cache(monkeypatch):
    """Keep sessions from leaking between tests.

    A GPU host has a non-zero automatic budget, so tests that fake a model file
    would otherwise start caching it. Tests that exercise the cache set their
    own budget.
    """
    monkeypatch.setenv("AI_SESSION_CACHE_BYTES", "1")
    monkeypatch.delenv(session_cache.DISPATCHER_ENV, raising=False)
    session_cache._entries.clear()
    session_cache._used_this_request.clear()
    session_cache._busy = False
    session_cache._auto_budget_cache = None
    yield
    session_cache._entries.clear()
    session_cache._busy = False
    session_cache._auto_budget_cache = None


@pytest.fixture
def worker_log_output(monkeypatch):
    """What the process wrote to its own log, which is not sys.stderr."""
    stream = io.StringIO()
    monkeypatch.setattr(worker_log, "_log_stream", stream)
    return stream
