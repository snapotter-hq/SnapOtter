"""Private stderr for the sidecar's own log lines.

While a tool runs, the remote worker captures its stderr by swapping fd 2 and
sys.stderr for a pipe. The server's own warnings and tracebacks must not
follow that swap, or they end up in a running request's captured stderr.
They write to a private dup of the real fd 2 taken at import time instead.

The session cache and the GPU probes log here too: both run inside that
window, on the tool's thread or on another request's. In a local sidecar
nothing swaps fd 2, so these lines reach the bridge's stderr as before.
"""

from __future__ import annotations

import os
import threading
from typing import TextIO

_LOCK = threading.Lock()


def _open_log_stream() -> TextIO:
    try:
        fd = os.dup(2)
    except OSError:
        # Started with fd 2 closed. Every AI script imports this module, and a
        # log line with nowhere to go is no reason to fail one.
        return open(os.devnull, "w", encoding="utf-8")
    return os.fdopen(fd, "w", encoding="utf-8", errors="replace", buffering=1)


_log_stream: TextIO = _open_log_stream()


def write(text: str) -> None:
    with _LOCK:
        _log_stream.write(text)
        _log_stream.flush()
