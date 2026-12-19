#!/usr/bin/env python3
"""Serves desktop runtime artifacts to the test fleet, with HTTP range support.

Usage: serve-runtime.py <root> [--port 18400] [--bind 0.0.0.0] [--drop-once-after BYTES]

Only for fleet tests: nothing here is published. GET and HEAD only, regular
files under <root> only, no directory listings. --drop-once-after cuts the
first full GET of each file after BYTES bytes, so a client's resume path runs.
"""
import argparse
import os
import re
import socket
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

RANGE = re.compile(r"^bytes=(\d+)-(\d*)$")
CHUNK = 1 << 20


class Handler(BaseHTTPRequestHandler):
    server_version = "snapotter-runtime-test"
    root = "."
    drop_after = None
    dropped = set()
    lock = threading.Lock()

    def resolve(self):
        decoded = unquote(urlsplit(self.path).path)
        if "\x00" in decoded:
            return None
        parts = [p for p in decoded.split("/") if p]
        if not parts or any(p in (".", "..") for p in parts):
            return None
        real = os.path.realpath(os.path.join(self.root, *parts))
        if not real.startswith(os.path.realpath(self.root) + os.sep) or not os.path.isfile(real):
            return None
        return real

    def do_HEAD(self):
        self.respond(send_body=False)

    def do_GET(self):
        self.respond(send_body=True)

    def refuse_range(self, size):
        self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
        self.send_header("Content-Range", f"bytes */{size}")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def respond(self, send_body):
        path = self.resolve()
        if path is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        size = os.path.getsize(path)
        start, end, status = 0, size - 1, HTTPStatus.OK
        header = self.headers.get("Range")
        if header:
            match = RANGE.match(header.strip())
            if not match or int(match.group(1)) >= size:
                self.refuse_range(size)
                return
            start = int(match.group(1))
            if match.group(2):
                end = min(int(match.group(2)), size - 1)
            if end < start:
                self.refuse_range(size)
                return
            status = HTTPStatus.PARTIAL_CONTENT
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == HTTPStatus.PARTIAL_CONTENT:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if not send_body:
            return
        limit = length
        if self.drop_after is not None and not header:
            with self.lock:
                if path not in self.dropped:
                    self.dropped.add(path)
                    limit = min(length, self.drop_after)
        with open(path, "rb") as f:
            f.seek(start)
            remaining = limit
            while remaining > 0:
                chunk = f.read(min(CHUNK, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)
        if limit < length:
            # A short body behind a full Content-Length: the client sees the
            # connection close mid-transfer, as on a dropped network.
            self.wfile.flush()
            # Let the client drain what was sent, so the resume point is the
            # cut rather than whatever it had read when the close arrived.
            time.sleep(0.25)
            self.close_connection = True
            self.connection.shutdown(socket.SHUT_RDWR)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("root")
    parser.add_argument("--port", type=int, default=18400)
    parser.add_argument("--bind", default="0.0.0.0")
    parser.add_argument("--drop-once-after", type=int)
    args = parser.parse_args()
    if not os.path.isdir(args.root):
        sys.exit(f"serve-runtime.py: {args.root} is not a directory")
    Handler.root = os.path.realpath(args.root)
    Handler.drop_after = args.drop_once_after
    httpd = ThreadingHTTPServer((args.bind, args.port), Handler)
    print(f"serving {Handler.root} on http://{args.bind}:{httpd.server_address[1]}", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
