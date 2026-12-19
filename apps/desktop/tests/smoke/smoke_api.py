#!/usr/bin/env python3
"""Runs SnapOtter tools through the desktop session cookie, like the window.

  smoke_api.py run   <session.json> <section>/<tool> <settings-json> <out> <input>...
  smoke_api.py batch <session.json> <section>/<tool> <settings-json> <out.zip> <input>...
  smoke_api.py get   <session.json> <url-path> <out>
  smoke_api.py code  <session.json> <url-path> [host-header]

run and batch print one JSON line: {"http": 200 or 202, "downloadUrl": ..., "bytes": N,
"sha256": ..., "result": <the final payload>}. A 202 is followed over SSE to the
terminal frame, which carries the download URL (tool-factory.ts, batch.ts).
Standard library only, so it runs on any test machine.
"""
import hashlib
import http.client
import json
import mimetypes
import os
import sys
import uuid


def session(path):
    with open(path) as f:
        s = json.load(f)
    return int(s["port"]), s["token"]


def conn(port):
    return http.client.HTTPConnection("127.0.0.1", port, timeout=900)


def headers(port, token, extra=None):
    h = {"Host": f"127.0.0.1:{port}", "Cookie": f"snapotter-desktop={token}"}
    h.update(extra or {})
    return h


def multipart(fields, files):
    boundary = uuid.uuid4().hex
    out = bytearray()
    for name, value in fields:
        out += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode()
    for path in files:
        mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
        name = os.path.basename(path)
        out += f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n".encode()
        with open(path, "rb") as f:
            out += f.read()
        out += b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return bytes(out), f"multipart/form-data; boundary={boundary}"


def find_key(value, key):
    if isinstance(value, dict):
        if key in value:
            return value[key]
        value = list(value.values())
    if isinstance(value, list):
        for item in value:
            found = find_key(item, key)
            if found is not None:
                return found
    return None


def follow(port, token, job_id):
    c = conn(port)
    c.request("GET", f"/api/v1/jobs/{job_id}/progress", headers=headers(port, token, {"Accept": "text/event-stream"}))
    r = c.getresponse()
    last = None
    for raw in r:
        line = raw.decode(errors="replace").strip()
        if not line.startswith("data: "):
            continue
        frame = json.loads(line[6:])
        last = frame
        if find_key(frame, "downloadUrl") or find_key(frame, "error") or frame.get("phase") in ("failed", "complete"):
            if find_key(frame, "downloadUrl") or frame.get("phase") == "failed" or find_key(frame, "error"):
                break
    return last


def save(port, token, url, out):
    c = conn(port)
    c.request("GET", url, headers=headers(port, token))
    r = c.getresponse()
    data = r.read()
    if r.status != 200:
        sys.exit(f"GET {url} answered {r.status}")
    with open(out, "wb") as f:
        f.write(data)
    return len(data), hashlib.sha256(data).hexdigest()


def run(sess, tool, settings, out, inputs, batch):
    port, token = session(sess)
    body, ctype = multipart([("settings", settings)], inputs)
    path = f"/api/v1/tools/{tool}" + ("/batch" if batch else "")
    c = conn(port)
    c.request("POST", path, body=body, headers=headers(port, token, {"Content-Type": ctype}))
    r = c.getresponse()
    data = r.read()
    if batch and r.status == 200 and r.getheader("Content-Type", "").startswith("application/zip"):
        with open(out, "wb") as f:
            f.write(data)
        print(json.dumps({"http": 200, "downloadUrl": None, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "result": None}))
        return
    if r.status not in (200, 202):
        sys.exit(f"POST {path} answered {r.status}: {data[:300]!r}")
    payload = json.loads(data)
    if r.status == 202:
        payload = follow(port, token, payload["jobId"])
    url = find_key(payload, "downloadUrl")
    if not url:
        sys.exit(f"{tool} produced no download: {json.dumps(payload)[:500]}")
    size, digest = save(port, token, url, out)
    print(json.dumps({"http": r.status, "downloadUrl": url, "bytes": size, "sha256": digest, "result": payload}))


def main():
    cmd = sys.argv[1]
    if cmd in ("run", "batch"):
        run(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6:], cmd == "batch")
    elif cmd == "get":
        port, token = session(sys.argv[2])
        size, digest = save(port, token, sys.argv[3], sys.argv[4])
        print(json.dumps({"bytes": size, "sha256": digest}))
    elif cmd == "code":
        port, token = session(sys.argv[2])
        c = conn(port)
        h = headers(port, token)
        if len(sys.argv) > 4:
            h["Host"] = sys.argv[4]
        c.request("GET", sys.argv[3], headers=h)
        print(c.getresponse().status)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
