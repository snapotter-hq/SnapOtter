#!/usr/bin/env python3
"""Checks a linux-amd64 runtime tar stream on stdin against the export rules.
Usage: zstd -dc --long=27 <artifact> | check-runtime-tar.py <runtime-version>
"""
import stat
import sys
import tarfile

rv = sys.argv[1]
want_text = {
    "etc/hosts": "127.0.0.1\tlocalhost\n127.0.1.1\tsnapotter\n::1\tlocalhost ip6-localhost ip6-loopback\n",
    "etc/hostname": "snapotter\n",
    "etc/resolv.conf": "",
    "etc/snapotter/runtime-version": f"{rv}\n",
}
shims = {f"opt/snapotter-desktop/shim/{n}" for n in ("s6-setuidgid", "chown", "install", "halt")}
seen_text, names, failures = {}, set(), []
entries = setid = caps = 0
image_env = bootstrap = ""
BOOTSTRAP = "usr/local/bin/embedded-postgres-bootstrap.sh"
RUN_DIR_FIX = "install -d -o postgres -g postgres -m 2775 /run/postgresql"
GUARD = "app/apps/api/src/plugins/desktop-guard.ts"
suexec_setuid = False
with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as tar:
    for member in tar:
        name = member.name[2:] if member.name.startswith("./") else member.name
        names.add(name)
        entries += 1
        if member.ischr() or member.isblk() or member.isfifo():
            failures.append(f"special file {name}")
        if member.isreg() and member.mode & (stat.S_ISUID | stat.S_ISGID):
            setid += 1
            if name.endswith("/command/s6-overlay-suexec") and member.mode & stat.S_ISUID and member.uid == 0:
                suexec_setuid = True
        if "SCHILY.xattr.security.capability" in member.pax_headers:
            caps += 1
        if name in shims and (
            not member.isreg() or member.mode & 0o7777 != 0o755 or member.uid != 0 or member.gid != 0
        ):
            failures.append(f"{name} must be a root-owned 0755 file")
        if member.isreg() and (name in want_text or name in ("etc/snapotter/image-env", BOOTSTRAP)):
            text = tar.extractfile(member).read().decode()
            if name == "etc/snapotter/image-env":
                image_env = text
            elif name == BOOTSTRAP:
                bootstrap = text
            else:
                seen_text[name] = text
for name, text in want_text.items():
    if seen_text.get(name) != text:
        failures.append(f"{name} is {seen_text.get(name)!r}, want {text!r}")
if ".dockerenv" in names:
    failures.append("/.dockerenv is still there")
if shims - names:
    failures.append(f"missing shims: {sorted(shims - names)}")
lines = image_env.splitlines()
if "export SNAPOTTER_OFFICIAL_CONTAINER=1" not in lines:
    failures.append("image-env lacks SNAPOTTER_OFFICIAL_CONTAINER=1")
if not lines or not lines[-1].startswith("cd "):
    failures.append("image-env does not end with the WORKDIR cd")
# assemble-rootfs.sh refuses images without these; checked again here so a
# tar built some other way can't slip through.
if RUN_DIR_FIX not in bootstrap.splitlines():
    failures.append("the image predates the /run/postgresql fix (#4504)")
if GUARD not in names:
    failures.append("the image has no desktop guard")
if not suexec_setuid:
    failures.append("s6-overlay-suexec lost its setuid bit")
if caps == 0:
    failures.append("no file kept its security.capability xattr")
if "usr/local/bin/entrypoint.sh" not in names:
    failures.append("no usr/local/bin/entrypoint.sh")
for failure in failures:
    print(f"FAIL {failure}")
if failures:
    sys.exit(1)
print(f"tar checks passed: {entries} entries, {setid} set-id files, {caps} with file capabilities")
