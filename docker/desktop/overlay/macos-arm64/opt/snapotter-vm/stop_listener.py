#!/usr/bin/env python3
"""Guest end of the host-to-guest control channel on vsock port 6.

vfkit (--device virtio-vsock,port=6,socketURL=...,connect) dials this port each
time the host connects to the unix socket. One command per connection: the host
sends one line, reads the reply, and this side closes the connection. Port 6 is
below 1024, so only root in the guest can bind it.
"""
import os
import signal
import socket

PORT = 6


def handle(command):
    """Return the reply and the signal to send PID 1 once the reply is out."""
    if command == "ping":
        return "pong\n", None
    if command == "stop":
        # s6-overlay's PID 1: SIGUSR1 runs stage 3, then powers off. SIGTERM
        # would halt instead, and PID 1 exiting panics a VM kernel (spike A2).
        return "ok\n", signal.SIGUSR1
    return f"unknown command {command!r}\n", None


def read_command(conn):
    data = b""
    while b"\n" not in data and len(data) < 64:
        chunk = conn.recv(64)
        if not chunk:
            break
        data += chunk
    return data.decode(errors="replace").strip()


def serve(server):
    while True:
        try:
            conn, _ = server.accept()
        except OSError:  # a failed accept must not take the stop channel down either
            continue
        sig = None
        with conn:
            conn.settimeout(10)
            try:
                reply, sig = handle(read_command(conn))
            except Exception as e:  # a bad request must not take the stop channel down
                reply = f"error: {e}\n"
            try:
                conn.sendall(reply.encode())
            except OSError:
                pass
        if sig is not None:
            os.kill(1, sig)


def main():
    server = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM)
    server.bind((socket.VMADDR_CID_ANY, PORT))
    server.listen(4)
    print(f"control-listener: vsock port {PORT} ready", flush=True)
    serve(server)


if __name__ == "__main__":
    main()
