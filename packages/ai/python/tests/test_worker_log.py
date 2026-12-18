import os
import subprocess
import sys

import pytest

PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


@pytest.mark.skipif(os.name != "posix", reason="closes fd 2 through /bin/sh")
def test_a_script_started_with_stderr_closed_still_runs():
    # Every AI script imports worker_log through gpu or session_cache, so an
    # import that needs fd 2 would take the script down with it.
    probe = (
        "import gpu, session_cache, worker_log; "
        "worker_log.write('dropped\\n'); print('ran')"
    )

    result = subprocess.run(
        ["/bin/sh", "-c", 'exec "$0" -c "$1" 2>&-', sys.executable, probe],
        cwd=PY_DIR,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stdout
    assert result.stdout == "ran\n"
