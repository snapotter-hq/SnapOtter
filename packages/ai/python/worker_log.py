"""Private stderr for the remote AI worker's own log lines.

While a tool runs, the worker captures its stderr by swapping fd 2 and
sys.stderr for a pipe. The server's own warnings and tracebacks must not
follow that swap, or they end up in a running request's captured stderr.
They write to a private dup of the real fd 2 taken at import time instead.
"""

from __future__ import annotations

import os
import threading
from typing import TextIO

_LOCK = threading.Lock()
_log_stream: TextIO = os.fdopen(
    os.dup(2), "w", encoding="utf-8", errors="replace", buffering=1
)


def write(text: str) -> None:
    with _LOCK:
        _log_stream.write(text)
        _log_stream.flush()
