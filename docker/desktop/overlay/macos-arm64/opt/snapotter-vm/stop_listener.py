#!/usr/bin/env python3
"""Guest end of the host-to-guest control channel on vsock port 6.

vfkit (--device virtio-vsock,port=6,socketURL=...,connect) dials this port each
time the host connects to the unix socket. One command per connection: the host
sends one line, reads the reply, and this side closes the connection. Port 6 is
below 1024, so only root in the guest can bind it.

Boots with snapotter.test_control=1 (test builds only, plan 4 Task 13) also
answer mem, net, diag, fill <MiB> and unfill; snapotter.test_ignore_stop=1
turns stop into a no-op so the Mac's HardStop path can be tested. Without
those flags the listener answers ping, stop and settime only.
"""
import os
import re
import signal
import socket
import subprocess
import time
import urllib.error
import urllib.request

PORT = 6


FILL_FILE = "/data/.vm-fill"
GATEWAY_API = "http://192.168.127.1/services/forwarder/all"
DIAG = (
    "grep -E ' / | /data | /tmp ' /proc/mounts",
    "touch /.diag-write-test 2>&1 && echo 'ROOT WRITABLE' || true",
    "cat /proc/swaps",
    "grep -H . /sys/block/vd*/serial",
    "cat /sys/fs/cgroup/cgroup.controllers",
    "grep 'open files' /proc/1/limits",
    "stat -c '%U %a' /tmp",
    "date -u +%s",
)
# Off unless main() reads the flags from /proc/cmdline, so handle(command)
# alone behaves exactly as Plan 2's listener did.
DEFAULT_STATE = {"test_control": False, "ignore_stop": False, "port": None}


def settime(arg, clock=time):
    """Set the guest clock from the Mac's (unix milliseconds) past 1 s of drift."""
    if not re.fullmatch(r"[0-9]{10,16}", arg):
        return "error: settime wants unix milliseconds\n"
    target = int(arg) / 1000
    drift = target - clock.time()
    if abs(drift) >= 1:
        clock.clock_settime(clock.CLOCK_REALTIME, target)
    return f"ok drift_ms={round(drift * 1000)}\n"


def mem():
    info = {}
    with open("/proc/meminfo") as f:
        for line in f:
            key, rest = line.split(":", 1)
            info[key] = rest.split()[0]
    with open("/proc/vmstat") as f:
        vmstat = dict(line.split() for line in f)
    keys = ("MemTotal", "MemAvailable", "SwapTotal", "SwapFree")
    fields = " ".join(f"{k}_kB={info[k]}" for k in keys)
    return f"{fields} oom_kill={vmstat.get('oom_kill', 'n/a')}\n"


def probe(url):
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            return str(response.status)
    except urllib.error.HTTPError as e:
        return str(e.code)
    except OSError as e:
        return f"unreachable ({type(e).__name__})"


def net(api_port):
    lines = [
        f"gateway-api {probe(GATEWAY_API)}",
        # gvproxy maps 192.168.127.254 to 127.0.0.2 on the Mac, where nothing listens.
        f"host-loopback {probe(f'http://192.168.127.254:{api_port}/api/v1/readyz')}",
    ]
    try:
        lines.append(f"dns huggingface.co {socket.getaddrinfo('huggingface.co', 443, socket.AF_INET)[0][4][0]}")
    except OSError as e:
        lines.append(f"dns huggingface.co failed: {e}")
    return "\n".join(lines) + "\n"


def diag():
    out = []
    for cmd in DIAG:
        r = subprocess.run(["sh", "-c", cmd], capture_output=True, text=True, timeout=10)
        out.append(f"$ {cmd}\n{r.stdout}{r.stderr}")
    return "".join(out)


def fill(arg):
    if not re.fullmatch(r"[0-9]{1,5}", arg):
        return "error: fill wants MiB\n"
    with open(FILL_FILE, "wb") as f:
        for _ in range(int(arg)):
            f.write(os.urandom(1 << 20))
        f.flush()
        os.fsync(f.fileno())
    return f"ok filled {arg} MiB\n"


def unfill():
    try:
        os.remove(FILL_FILE)
    except FileNotFoundError:
        pass
    os.sync()
    return "ok\n"


def handle(command, state=None):
    """Return the reply and the signal to send PID 1 once the reply is out."""
    state = state or DEFAULT_STATE
    name, _, arg = command.partition(" ")
    if command == "ping":
        return "pong\n", None
    if command == "stop":
        if state["ignore_stop"]:
            return "ignored\n", None
        # s6-overlay's PID 1: SIGUSR1 runs stage 3, then powers off. SIGTERM
        # would halt instead, and PID 1 exiting panics a VM kernel (spike A2).
        return "ok\n", signal.SIGUSR1
    if name == "settime":
        return settime(arg), None
    if state["test_control"]:
        if command == "mem":
            return mem(), None
        if command == "net":
            return net(state["port"]), None
        if command == "diag":
            return diag(), None
        if name == "fill":
            return fill(arg), None
        if command == "unfill":
            return unfill(), None
    return f"unknown command {command!r}\n", None


def read_command(conn):
    data = b""
    while b"\n" not in data and len(data) < 64:
        chunk = conn.recv(64)
        if not chunk:
            break
        data += chunk
    return data.decode(errors="replace").strip()


def serve(server, state):
    while True:
        try:
            conn, _ = server.accept()
        except OSError:  # a failed accept must not take the stop channel down either
            continue
        sig = None
        with conn:
            conn.settimeout(10)
            try:
                reply, sig = handle(read_command(conn), state)
            except Exception as e:  # a bad request must not take the stop channel down
                reply = f"error: {e}\n"
            try:
                conn.sendall(reply.encode())
            except OSError:
                pass
        if sig is not None:
            os.kill(1, sig)


def main():
    with open("/proc/cmdline") as f:
        flags = set(f.read().split())
    state = {
        "test_control": "snapotter.test_control=1" in flags,
        "ignore_stop": "snapotter.test_ignore_stop=1" in flags,
        # The API's port, from the launch env vm-init.sh loaded before starting
        # this listener; PORT above is the vsock port, a different thing.
        "port": os.environ.get("PORT"),
    }
    server = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM)
    server.bind((socket.VMADDR_CID_ANY, PORT))
    server.listen(4)
    print(f"control-listener: vsock port {PORT} ready", flush=True)
    serve(server, state)


if __name__ == "__main__":
    main()
