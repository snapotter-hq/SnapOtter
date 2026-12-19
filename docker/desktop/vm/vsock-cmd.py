#!/usr/bin/env python3
"""Sends one command to the VM guest through vfkit's vsock unix socket.

Usage: vsock-cmd.py <socket> <ping|stop>
It never half-closes the socket: it sends one line and reads until the guest
closes. No reply at all means vfkit could not reach the guest's port 6.
"""
import socket
import sys

path, command = sys.argv[1], sys.argv[2]
chunks = []
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
    s.settimeout(15)
    try:
        s.connect(path)
        s.sendall(command.encode() + b"\n")
        while True:
            chunk = s.recv(65536)
            if not chunk:
                break
            chunks.append(chunk)
    except OSError as e:
        sys.exit(f"no reply ({e}): the guest's port 6 did not answer")
reply = b"".join(chunks).decode(errors="replace")
if not reply:
    sys.exit("no reply: vfkit accepted the connection but the guest's port 6 did not answer")
sys.stdout.write(reply)
