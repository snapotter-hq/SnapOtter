#!/usr/bin/env python3
"""Writes /etc/snapotter/image-env from the image config on stdin
(`docker image inspect --format '{{json .Config}}'`). docker export drops the
image's ENV and WORKDIR (spec 4.1 item 1), so every desktop boot path sources
this file before entrypoint.sh. The image config is public, so nothing secret
passes through here.
"""
import json
import re
import shlex
import sys

KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")

config = json.load(sys.stdin) or {}
print("# The image's ENV and WORKDIR, which docker export drops. Written by")
print("# docker/desktop/image-env.py; boot paths source it before entrypoint.sh.")
for entry in config.get("Env") or []:
    key, sep, value = entry.partition("=")
    if not sep or not KEY.fullmatch(key):
        sys.exit(f"image-env.py: unexpected Env entry {entry!r}")
    print(f"export {key}={shlex.quote(value)}")
workdir = config.get("WorkingDir") or ""
if workdir:
    print(f"cd {shlex.quote(workdir)}")
