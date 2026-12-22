#!/usr/bin/env python3
"""Fleet acceptance for the macOS desktop app (Plan 4 Task 17).

run-acceptance.sh runs one phase per call with the environment set; this file
prints PASS, FAIL and note lines and exits 1 on any FAIL. It mirrors the Linux
harness (apps/desktop/e2e/linux/acceptance.mjs): same phases where they apply,
same check names. WKWebView has no WebDriver, so real input goes through
System Events (ax.js) and the page itself is never scripted; everything that
needs a request goes through the session cookie, like the window.

  PHASE=install | launch | setup | smoke | first | relaunch | crash | applequit | ocr | updater | uninstall

Standard library only and Python 3.9, so it runs on a Mac without Node.
"""
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

E = os.environ
PHASE = E["PHASE"]
APP = E["APP"]
APP_ID = E["APP_ID"]
REPO = E["REPO"]
EV = E["EVIDENCE"]
DATA = E["DATA_ROOT"]
VM = os.path.join(DATA, "vm")
SESSION_FILE = E["SNAPOTTER_TEST_SESSION_FILE"]
SMOKE_API = E["SMOKE_API"]
GUI = E.get("GUI") == "1"
HERE = os.path.dirname(os.path.abspath(__file__))
FX = os.path.join(REPO, "tests", "fixtures")
STATE = os.path.join(EV, "state.json")
DOWNLOADS = os.path.expanduser("~/Downloads")
UID = os.getuid()
failed = 0


def check(name, ok, detail=""):
    global failed
    print(f"{'PASS' if ok else 'FAIL'} {PHASE}: {name}{f' ({detail})' if detail else ''}", flush=True)
    if not ok:
        failed += 1


def note(text):
    print(f"note {PHASE}: {text}", flush=True)


class Fatal(Exception):
    pass


def sh(*args, timeout=60):
    try:
        return subprocess.run(
            list(args), capture_output=True, text=True, timeout=timeout
        ).stdout.strip()
    except (subprocess.TimeoutExpired, OSError):
        return ""


def read(path):
    try:
        with open(path, errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def sha_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def wait_for(what, fn, secs, every=0.5):
    end = time.time() + secs
    last = None
    while time.time() < end:
        try:
            v = fn()
            if v:
                return v
        except Fatal:
            raise
        except Exception as e:  # the thing isn't there yet
            last = e
        time.sleep(every)
    raise Fatal(f"timed out waiting for {what}{f': {last}' if last else ''}")


def ax(*args, secs=30):
    """One ax.js command; raises with its stderr on failure. Never hangs past secs + 30."""
    try:
        r = subprocess.run(
            ["osascript", "-l", "JavaScript", os.path.join(HERE, "ax.js"), *args],
            capture_output=True,
            text=True,
            timeout=secs + 30,
        )
    except subprocess.TimeoutExpired:
        raise Fatal(f"ax {args[0]} hung (a permission prompt waiting for a click?)")
    if r.returncode != 0:
        raise Fatal(f"ax {' '.join(args[:3])}: {r.stderr.strip()[-300:]}")
    return r.stdout.strip()


def press(label, secs=30):
    return ax("press", APP_ID, label, str(secs), secs=secs)


def shell_cfg():
    return json.loads(read(os.path.join(DATA, "shell.json")) or "{}")


def runtime_log():
    return read(os.path.join(DATA, "logs", "runtime.log"))


def shell_log():
    return read(os.path.join(DATA, "logs", "shell.log"))


def shell_lines_since(t0):
    """shell.log lines stamped at or after t0 (it rotates at each start)."""
    out = []
    for line in shell_log().splitlines():
        stamp, _, text = line.partition(" ")
        if stamp.isdigit() and int(stamp) >= int(t0):
            out.append(text)
    return out


def backend_log():
    return read(os.path.join(VM, "logs", "backend.log"))


# ---- processes ----------------------------------------------------------

def exe():
    """The shell's binary name, from the installed bundle (absent before install)."""
    return sh("/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable", f"{APP}/Contents/Info.plist")


def ps_rows():
    rows = []
    for line in sh("ps", "-axww", "-o", "pid=,ppid=,args=").splitlines():
        parts = line.strip().split(None, 2)
        if len(parts) == 3:
            rows.append(parts)
    return rows


def shell_pids():
    """This user's app shell (vfkit and gvproxy also live in Contents/MacOS)."""
    name = exe()
    if not name:
        return []
    me = f"{APP}/Contents/MacOS/{name}"
    out = []
    for pid, _, args in ps_rows():
        if args == me or args.startswith(me + " "):
            out.append(pid)
    return out


def vm_procs():
    """vfkit and gvproxy from the installed bundle. Their run dir moves
    (vm/run, the per-user temp dir or /tmp, Task 13's fix), so the binary's
    path is the stable way to find them."""
    helpers = tuple(f"{APP}/Contents/MacOS/{h} " for h in ("vfkit", "gvproxy"))
    return [f"{pid} {args[:120]}" for pid, _, args in ps_rows() if args.startswith(helpers)]


def vfkit_count():
    return sum(1 for p in vm_procs() if "vfkit" in p)


def vz_count():
    return len([p for p in sh("pgrep", "-f", "com.apple.Virtualization.VirtualMachine").split() if p])


def descendants(roots):
    children = {}
    for pid, ppid, args in ps_rows():
        children.setdefault(ppid, []).append((pid, args))
    out, queue = [], list(roots)
    while queue:
        for pid, args in children.get(queue.pop(0), []):
            out.append(f"{pid} {args[:80]}")
            queue.append(pid)
    return out


def alive(procs):
    left = []
    for p in procs:
        try:
            os.kill(int(p.split()[0]), 0)
            left.append(p)
        except OSError:
            pass
    return left


def survivors(procs, secs=15):
    end = time.time() + secs
    left = alive(procs)
    while left and time.time() < end:
        time.sleep(0.25)
        left = alive(procs)
    return left


def launch(extra_env=(), args=()):
    """Opens the app as Finder would, with Plan 3's four fleet-test inputs (I7)."""
    try:
        os.remove(SESSION_FILE)
    except FileNotFoundError:
        pass
    env = [
        f"SNAPOTTER_TEST_RUNTIME_BASE={E['SNAPOTTER_TEST_RUNTIME_BASE']}",
        f"SNAPOTTER_TEST_PUBKEY={E['SNAPOTTER_TEST_PUBKEY']}",
        f"SNAPOTTER_TEST_RUNTIME_VERSION={E['SNAPOTTER_TEST_RUNTIME_VERSION']}",
        f"SNAPOTTER_TEST_SESSION_FILE={SESSION_FILE}",
    ]
    if E.get("MEMORY_MIB"):
        env.append(f"SNAPOTTER_TEST_VM_MEMORY_MIB={E['MEMORY_MIB']}")
    cmd = ["open", "-n", "-a", APP]
    for kv in [*env, *extra_env]:
        cmd += ["--env", kv]
    if args:
        cmd += ["--args", *args]
    subprocess.run(cmd, check=True, timeout=60)
    return wait_for("the app process", shell_pids, 30)


def session():
    with open(SESSION_FILE) as f:
        s = json.load(f)
    return int(s["port"]), s["token"]


def wait_ready(secs):
    wait_for("the session file (runtime ready)", lambda: os.path.getsize(SESSION_FILE) > 0, secs, 1)
    return session()


# ---- HTTP through the session cookie --------------------------------------


def http(path, port, token=None, host=None, method="GET"):
    """Status code of a request to the runtime, with an optional cookie and Host."""
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method)
    if token is not None:
        req.add_header("Cookie", f"snapotter-desktop={token}")
    if host:
        req.add_header("Host", host)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except OSError as e:
        return str(e), b""


def api_json(path, port, token):
    code, body = http(path, port, token)
    return json.loads(body) if code == 200 else {"status": code}


def smoke_api(*args, secs=900):
    """Plan 4 Task 13's tool runner: one JSON line, or a non-zero exit."""
    r = subprocess.run(
        [sys.executable, "-I", SMOKE_API, *args], capture_output=True, text=True, timeout=secs
    )
    if r.returncode != 0:
        raise Fatal(f"smoke_api {' '.join(args[:3])}: {(r.stderr or r.stdout).strip()[-300:]}")
    return json.loads(r.stdout.strip().splitlines()[-1])


def magic(path, n=8):
    with open(path, "rb") as f:
        return f.read(n)


# ---- downloads --------------------------------------------------------------


def downloads_now():
    try:
        return set(os.listdir(DOWNLOADS))
    except OSError as e:
        raise Fatal(f"can't list ~/Downloads ({e}); see the preflight")


def new_download(before, what, suffix="", secs=300):
    seen = {}

    def ready():
        for f in os.listdir(DOWNLOADS):
            if f in before or f.startswith(".") or f.endswith((".download", ".part", ".crdownload")):
                continue
            if suffix and not f.endswith(suffix):
                continue
            size = os.path.getsize(os.path.join(DOWNLOADS, f))
            if size > 0 and seen.get(f) == size:
                return os.path.join(DOWNLOADS, f)
            seen[f] = size
        return None

    print(
        "ATTENDED: if macOS asks whether SnapOtter may access the Downloads folder, click Allow"
        " (once per new ad-hoc build)",
        flush=True,
    )
    return wait_for(what, ready, secs, 0.5)


DOWNLOAD_URL = re.compile(r'"url":"(/api/v1/download/[^"?]+)"')


def logged_downloads():
    return DOWNLOAD_URL.findall(runtime_log())


# ---- the checks every phase shares ------------------------------------------


def host_and_token_checks(port, token):
    """The same requests as the Linux harness's first phase."""
    code = lambda *a, **k: http(*a, **k)[0]  # noqa: E731
    check(
        "a foreign Host is refused, even with the token",
        code("/api/v1/settings", port, token, f"evil.example:{port}") == 403,
    )
    check(
        "a foreign Host is refused on the token-free health route",
        code("/api/v1/health", port, None, f"evil.example:{port}") == 403,
    )
    check("a request without the token is refused", code("/api/v1/settings", port) == 401)
    check("a wrong token is refused", code("/api/v1/settings", port, "wrong") == 401)
    check(
        "the session exchange refuses a wrong token",
        code("/__desktop/session?t=wrong", port) == 403,
    )
    check("the token works for a harness", code("/api/v1/settings", port, token) == 200)
    check(
        "localhost is the window's other allowed spelling",
        code("/api/v1/settings", port, token, f"localhost:{port}") == 200,
    )


def acl_check():
    """WKWebView has no WebDriver, so the page can't be made to call invoke().
    The ACL is the same file on every OS; the Linux run probes it live."""
    cap = json.loads(read(os.path.join(REPO, "apps/desktop/src-tauri/capabilities/default.json")))
    check(
        "the runtime's origin gets no capability (no remote entry, main window only)",
        "remote" not in cap and cap.get("windows") == ["main"],
        json.dumps({k: cap.get(k) for k in ("windows", "remote")}),
    )
    note("the live IPC denial from the runtime's page is covered by the Linux WebDriver run")


def port_listening(port):
    return sh("lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN") != ""


def quit_with(how, baseline_vz):
    pids = shell_pids()
    tree = descendants(pids)
    port = shell_cfg().get("port")
    t0 = time.time() - 1
    note(f"before quit by {how}: {len(pids)} app process(es), {len(tree)} under them")
    started = time.time()
    if how == "cmd+q":
        ax("key", APP_ID, "q", "command")
    else:
        for p in pids:
            os.kill(int(p), signal.SIGTERM)
    wait_for("the app to exit", lambda: not shell_pids(), 60, 0.25)
    took = time.time() - started
    note(f"the app exited {took:.1f} s after {how}")
    with open(os.path.join(EV, "timings.txt"), "a") as f:
        f.write(f"{PHASE}: quit by {how} to gone {took:.1f} s\n")
    left = survivors(tree)
    check(f"quit by {how}: no process the app started is left", not left, ", ".join(left))
    left_vm = survivors(vm_procs())
    check(f"quit by {how}: no vfkit or gvproxy is left", not left_vm, ", ".join(left_vm))
    end = time.time() + 15
    while vz_count() > baseline_vz and time.time() < end:
        time.sleep(0.25)
    check(f"quit by {how}: our VZ process is gone", vz_count() <= baseline_vz, str(vz_count()))
    log = runtime_log()
    check(f"quit by {how}: the guest powered off cleanly", "reboot: Power down" in log)
    check(f"quit by {how}: Postgres shut down", "database system is shut down" in log)
    if port:
        check(f"quit by {how}: the app port {port} is free", not port_listening(port))
    else:
        check(f"quit by {how}: shell.json names the app port", False)
    check(f"quit by {how}: the shell logged it", "quitting" in shell_lines_since(t0))


def quit_before_runtime(how):
    pids = shell_pids()
    tree = descendants(pids)
    if how == "cmd+q":
        ax("key", APP_ID, "q", "command")
    else:
        for p in pids:
            os.kill(int(p), signal.SIGTERM)
    wait_for("the app to exit", lambda: not shell_pids(), 60, 0.25)
    left = survivors(tree)
    check(f"{how} quits with no process left", not left, ", ".join(left))
    check(f"{how}: no VM was started", not vm_procs(), ", ".join(vm_procs()))


def nothing_downloaded():
    d = os.path.join(DATA, "downloads")
    return not os.path.isdir(d) or not os.listdir(d)


def save_state(**kv):
    st = json.loads(read(STATE) or "{}")
    st.update(kv)
    with open(STATE, "w") as f:
        json.dump(st, f, indent=2)


# ---- phases -------------------------------------------------------------


def install():
    dmg = E.get("DMG")
    if not dmg or not os.path.isfile(dmg):
        raise Fatal("DMG=<the fleet .dmg> is required for the install phase")
    if shell_pids() or vm_procs():
        raise Fatal("SnapOtter or its VM is running; quit it first")
    mnt = tempfile.mkdtemp(prefix="snapotter-dmg-")
    subprocess.run(["hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mnt, dmg], check=True, capture_output=True)
    try:
        check("the .dmg holds SnapOtter.app", os.path.isdir(f"{mnt}/SnapOtter.app"))
        check("the .dmg has the Applications link", os.path.islink(f"{mnt}/Applications"))
        shutil.rmtree(APP, ignore_errors=True)
        subprocess.run(["ditto", f"{mnt}/SnapOtter.app", APP], check=True)
    finally:
        subprocess.run(["hdiutil", "detach", mnt], capture_output=True)
        os.rmdir(mnt)
    r = subprocess.run(["codesign", "--verify", "--deep", "--strict", APP], capture_output=True, text=True)
    check("the installed app's signature verifies", r.returncode == 0, r.stderr.strip()[-200:])
    main = f"{APP}/Contents/MacOS/{exe()}"
    with open(main, "rb") as f:
        check("the build is a fleet-test build", b"snapotter-fleet-test-build" in f.read())
    doc_types = subprocess.run(
        ["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleDocumentTypes", f"{APP}/Contents/Info.plist"],
        capture_output=True,
        text=True,
    )
    check(
        "the bundle registers document types for Open With",
        doc_types.returncode == 0 and "png" in doc_types.stdout.lower(),
        doc_types.stderr.strip()[-120:],
    )
    for helper in ("vfkit", "gvproxy"):
        check(f"{helper} ships in Contents/MacOS", os.access(f"{APP}/Contents/MacOS/{helper}", os.X_OK))
    if subprocess.run(["xattr", "-p", "com.apple.quarantine", APP], capture_output=True).returncode == 0:
        note("the app carries a quarantine flag; an ad-hoc build needs it stripped (docs: Gatekeeper)")
        subprocess.run(["xattr", "-dr", "com.apple.quarantine", APP])
    note(f"spctl on an ad-hoc build: {sh('spctl', '--assess', '--type', 'execute', APP).splitlines()[:1] or 'rejected (expected)'}")
    note(f"installed sha256 of the .dmg: {sha_file(dmg)}")


def launch_phase():
    """No GUI scripting: the app starts, says it's a fleet build, downloads
    nothing before Start, and a SIGTERM (a logout) quits it cleanly."""
    if os.path.exists(os.path.join(DATA, "shell.json")):
        note("shell.json exists, so this may not be a first launch")
    t0 = time.time() - 1
    launch()
    wait_for("the shell's start line", lambda: any(x.endswith(" starting") for x in shell_lines_since(t0)), 30)
    check("the shell log says it's a fleet test build", "snapotter-fleet-test-build" in shell_lines_since(t0))
    try:
        wait_for("a window on screen", lambda: window_on_screen() not in ("0", "unknown", ""), 60, 1)
        check("the app shows a window", True)
    except Fatal as e:
        check("the app shows a window", False, str(e))
    check("nothing downloads before Start", nothing_downloaded())
    check("no VM before Start", not vm_procs(), ", ".join(vm_procs()))
    quit_before_runtime("SIGTERM")


def window_on_screen():
    """Counts the app's on-screen windows with CoreGraphics (no grant needed for this)."""
    pids = ",".join(shell_pids()) or "0"
    js = (
        'ObjC.import("CoreGraphics"); const pids = [' + pids + '];'
        "const l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0)));"
        "l.filter((w) => pids.includes(w.kCGWindowOwnerPID) && w.kCGWindowLayer === 0).length"
    )
    return sh("osascript", "-l", "JavaScript", "-e", js, timeout=20) or "unknown"


def setup_card():
    title = ax("wait-window", APP_ID, "60", secs=60)
    with open(os.path.join(EV, "window-title.txt"), "w") as f:
        f.write(title + "\n")
    check("the window says it's a fleet test build", title.endswith(" (fleet test)"), title)
    ax("present", APP_ID, E["LABEL_START"], "120", secs=120)
    ax("present", APP_ID, E["LABEL_ANALYTICS"], "10", secs=10)
    with open(os.path.join(EV, f"ax-{PHASE}-setup.txt"), "w") as f:
        f.write(ax("dump", APP_ID, secs=120))


def smoke():
    launch()
    setup_card()
    check("the setup card shows Start and the analytics box", True)
    check("nothing downloads before Start", nothing_downloaded())
    quit_before_runtime("cmd+q")


def upload(path, names, every=False):
    """Uploads through the real open panel, then waits for the page to show
    the files. The panel can hand WebKit the files (it logs a sandbox
    extension for them) while the page never sees a change event, so one
    more pick follows a miss; the second miss fails the step."""
    for attempt in (1, 2):
        press(E["LABEL_UPLOAD"])
        ax("choose", APP_ID, path, *(["all"] if every else []), secs=60)
        try:
            ax("present", APP_ID, "|".join(names), "15", secs=15)
            return
        except Fatal:
            if attempt == 2:
                raise Fatal(f"the page never showed {', '.join(names)} after two picks")
            note(f"the open panel closed without {', '.join(names)}; picking again")


def check_resumed(serve, rv):
    """serve-runtime.py logs a 200 for the transfer it cut and a 206 for the resume."""
    if not E.get("DROP_AFTER"):
        note("the server didn't cut a transfer; the drop-and-resume check is skipped")
        return
    rootfs = f"/snapotter-runtime-{rv}-macos-arm64-rootfs.img.zst "
    lines = [line for line in serve.splitlines() if rootfs in line]
    full = next((i for i, line in enumerate(lines) if '" 200 ' in line), -1)
    resumed = any('" 206 ' in line for line in lines[full + 1 :]) if full >= 0 else False
    check(
        "the first download was cut and resumed with a Range request",
        resumed,
        f"{len(lines)} request(s) for the rootfs",
    )


def ui_image(port, token):
    """Real input: one image through the tool page, then its download."""
    before = downloads_now()
    logged = len(logged_downloads())
    ax("type-into", APP_ID, E["LABEL_SEARCH"], E["LABEL_TOOL"], "30", secs=30)
    press(E["LABEL_TOOL"])
    upload(os.path.join(FX, "image/formats/sample.png"), ["sample.png"])
    press(E["LABEL_SUBMIT"], 60)
    press(E["LABEL_DOWNLOAD"], 180)
    image = new_download(before, "the image result")
    check("the UI download is a PNG", magic(image) == b"\x89PNG\r\n\x1a\n", image)
    urls = wait_for("the download request in the runtime log", lambda: logged_downloads()[logged:], 30)
    code, body = http(urls[-1], port, token)
    kept = code == 200 and hashlib.sha256(body).hexdigest() == sha_file(image)
    check("the download is the output the runtime kept", kept, urls[-1])
    save_state(image=image, image_sha=sha_file(image))
    return [[urls[-1], sha_file(image)]] if kept else []


def ui_zip(pair):
    """Real input: two files in one pick, one ZIP."""
    # After a result the page offers "+ Add more", not the upload button;
    # clearing the list brings the upload button back and keeps the ZIP to
    # the two files picked here.
    press(E["LABEL_CLEAR"])
    before = downloads_now()
    upload(pair, ["a.png", "b.jpg"], every=True)
    press(E["LABEL_SUBMIT"], 60)
    press(E["LABEL_ZIP"], 300)
    z = new_download(before, "the batch ZIP", ".zip")
    with zipfile.ZipFile(z) as zf:
        n = len(zf.namelist())
    check("the multi-file result is one ZIP with both files", n >= 2, f"{z} {n}")
    with open(os.path.join(EV, "ax-after-zip.txt"), "w") as f:
        f.write(ax("dump", APP_ID, secs=120))


def first():
    # The smoke phase leaves shell.json behind (opened and quit before Start),
    # so "first" means no runtime and no data disk yet, not an empty folder.
    if os.path.exists(os.path.join(VM, "runtimes")) or os.path.exists(os.path.join(VM, "data.img")) or not nothing_downloaded():
        raise Fatal("the first phase needs no installed runtime yet (FRESH=1)")
    baseline_vz = vz_count()
    t0 = time.time()
    launch()
    setup_card()
    ticked = ax("value", APP_ID, E["LABEL_ANALYTICS"], "10", secs=10)
    press(E["LABEL_ANALYTICS"])
    unticked = ax("value", APP_ID, E["LABEL_ANALYTICS"], "10", secs=10)
    check("the analytics box unticks from a real press", (ticked, unticked) == ("1", "0"), f"{ticked} -> {unticked}")
    press(E["LABEL_START"])
    check("Start setup takes a real press", True)
    port, token = wait_ready(40 * 60)
    took = time.time() - t0
    note(f"first run: launch to ready in {took:.0f} s")
    with open(os.path.join(EV, "timings.txt"), "a") as f:
        f.write(f"first run to readiness: {took:.1f} s\n")
    ax("present", APP_ID, E["LABEL_SEARCH"], "120", secs=120)
    check("the window shows SnapOtter's search box", True)

    fixture = os.path.join(FX, "image/formats/sample.png")
    subprocess.run(["open", "-a", APP, fixture], check=True, timeout=30)
    try:
        ax("present", APP_ID, "sample.png", "30", secs=30)
        check("open -a loads the file into the upload list", True)
    except Fatal as e:
        check("open -a loads the file into the upload list", False, str(e)[-160:])

    serve = read(E.get("SERVE_LOG", ""))
    rv = E["SNAPOTTER_TEST_RUNTIME_VERSION"]
    check("the runtime came from the loopback server", f"/{rv}/runtime-manifest.json.sig" in serve)
    check_resumed(serve, rv)
    rlog = runtime_log()
    # The session route logs nothing by design (desktop-guard.ts keeps the
    # token out of the log), so the page load it redirects to stands in.
    check("the window loaded the app from the guest", '"url":"/"' in rlog)
    check("the window called the API with its cookie", '"url":"/api/v1/' in rlog)
    cfg = shell_cfg()
    check("the session file names the saved port", cfg.get("port") == port, f"{cfg.get('port')} vs {port}")
    check("the forward port isn't 80", port != 80)
    check("the shell saved the analytics choice", cfg.get("analytics_first_boot") is False, str(cfg.get("analytics_first_boot")))
    stored = api_json("/api/v1/settings", port, token).get("settings", {})
    check("the runtime stored the shell's instance id", stored.get("instance_id") == cfg.get("instance_id"))
    check("the unticked box turned analytics off in the runtime", stored.get("analyticsEnabled") == "false", str(stored.get("analyticsEnabled")))
    analytics = api_json("/api/v1/config/analytics", port, token)
    check("the web app sees analytics off", analytics.get("enabled") is False, json.dumps(analytics))
    host_and_token_checks(port, token)
    acl_check()
    check("no process argument holds the token", token not in sh("ps", "-axww", "-o", "args="))
    logs = runtime_log() + shell_log() + "".join(read(os.path.join(VM, "logs", n)) for n in os.listdir(os.path.join(VM, "logs")))
    check("the launch token stays out of every log", token not in logs)
    check("Time Machine skips the VM folder", "[Excluded]" in sh("tmutil", "isexcluded", VM))
    gv = [p.split()[0] for p in vm_procs() if "gvproxy" in p]
    listen = sh("lsof", "-nP", "-a", "-p", gv[0], "-iTCP", "-sTCP:LISTEN") if gv else ""
    addrs = sorted({line.split()[8] for line in listen.splitlines()[1:]})
    check("gvproxy listens only on the app's loopback port", addrs == [f"127.0.0.1:{port}"], " ".join(addrs))

    # Under the evidence folder, not $TMPDIR: the open panel lists the parent
    # folder too, and thousands of temp files make every AX lookup crawl.
    pair = tempfile.mkdtemp(prefix="pair-", dir=EV)
    shutil.copy(os.path.join(FX, "image/formats/sample.png"), os.path.join(pair, "a.png"))
    shutil.copy(os.path.join(FX, "image/formats/sample.jpg"), os.path.join(pair, "b.jpg"))
    # A failed real-input step is a FAIL, not the end of the phase: the API
    # runs and the quit below still get checked.
    kept_outputs = []
    try:
        kept_outputs += ui_image(port, token)
        ui_zip(pair)
    except Fatal as e:
        check("the real-input upload and download ran to the end", False, str(e))
        try:
            with open(os.path.join(EV, "ax-first-upload-failure.txt"), "w") as f:
                f.write(ax("dump", APP_ID, secs=120))
        except Fatal:
            pass

    # The same tools a user would reach, through the session cookie.
    runs = [
        ("pdf/compress-pdf", '{"mode":"quality","quality":60}', "c.pdf", "document/valid/test-3page.pdf", b"%PDF"),
        ("video/trim-video", '{"startS":0,"endS":2}', "t.mp4", "video/valid/media-30s.mp4", None),
    ]
    for tool, settings, out, fixture, head in runs:
        res = smoke_api("run", SESSION_FILE, tool, settings, os.path.join(EV, out), os.path.join(FX, fixture))
        got = magic(os.path.join(EV, out))
        ok = got.startswith(head) if head else got[4:8] == b"ftyp"
        check(f"{tool} gives the right kind of file", ok, f"{res['bytes']} bytes")
        kept_outputs.append([res["downloadUrl"], res["sha256"]])
    res = smoke_api("batch", SESSION_FILE, "image/resize", '{"width":64}', os.path.join(EV, "batch.zip"), os.path.join(pair, "a.png"), os.path.join(pair, "b.jpg"))
    with zipfile.ZipFile(os.path.join(EV, "batch.zip")) as zf:
        check("the API batch ZIP holds both", len(zf.namelist()) == 2)
    shutil.rmtree(pair, ignore_errors=True)
    save_state(kept=kept_outputs)
    quit_with("cmd+q", baseline_vz)


def setup():
    """First run with no click, for a Mac where nothing may post input: the
    saved analytics choice plus --resume-setup, which is how Windows carries a
    setup across its restart. The setup card itself is the first phase's job."""
    if os.path.exists(os.path.join(VM, "runtimes")):
        raise Fatal("the setup phase needs no installed runtime yet (FRESH=1)")
    cfg = shell_cfg()
    if not cfg.get("instance_id"):
        raise Fatal("no shell.json yet; run the launch phase first")
    cfg["analytics_first_boot"] = False
    with open(os.path.join(DATA, "shell.json"), "w") as f:
        json.dump(cfg, f)
    baseline_vz = vz_count()
    t0 = time.time()
    launch(args=["--resume-setup"])
    port, token = wait_ready(40 * 60)
    note(f"first run: launch to ready in {time.time() - t0:.0f} s")
    check_resumed(read(E.get("SERVE_LOG", "")), E["SNAPOTTER_TEST_RUNTIME_VERSION"])
    analytics = api_json("/api/v1/config/analytics", port, token)
    check("the web app sees analytics off", analytics.get("enabled") is False, json.dumps(analytics))
    host_and_token_checks(port, token)
    kept = []
    for tool, settings, out, fixture in [
        ("image/resize", '{"width":64}', "r.png", "image/formats/sample.png"),
        ("pdf/compress-pdf", '{"mode":"quality","quality":60}', "c.pdf", "document/valid/test-3page.pdf"),
    ]:
        res = smoke_api("run", SESSION_FILE, tool, settings, os.path.join(EV, out), os.path.join(FX, fixture))
        kept.append([res["downloadUrl"], res["sha256"]])
    check("tool jobs run", len(kept) == 2)
    save_state(kept=kept)
    quit_with("SIGTERM", baseline_vz)


def relaunch():
    st = json.loads(read(STATE) or "{}")
    baseline_vz = vz_count()
    t0 = time.time()
    launch()
    port, token = wait_ready(180)
    took = time.time() - t0
    note(f"warm launch to ready in {took:.1f} s")
    with open(os.path.join(EV, "timings.txt"), "a") as f:
        f.write(f"warm launch to readiness: {took:.1f} s\n")
    if GUI:
        ax("present", APP_ID, E["LABEL_SEARCH"], "120", secs=120)
        check("a warm launch opens the app, no setup", True)
    if not st.get("kept"):
        check("the first phase recorded kept results", False, STATE)
    for url, digest in st.get("kept", []):
        code, body = http(url, port, token)
        got = hashlib.sha256(body).hexdigest() if code == 200 else str(code)
        check(f"a result from the last launch survives (sha256) {url}", got == digest, got)
    if st.get("image"):
        ok = os.path.exists(st["image"]) and sha_file(st["image"]) == st["image_sha"]
        check("the first run's download is untouched (sha256)", ok, st["image"])
    check("no second format of the data disk", "format_data=true" not in backend_log().split("booting")[-1])
    check("the origin is still the saved port", shell_cfg().get("port") == port)
    quit_with("SIGTERM", baseline_vz)


def crash():
    baseline_vz = vz_count()
    launch()
    wait_ready(180)
    pid = shell_pids()[0]
    os.kill(int(pid), signal.SIGKILL)
    wait_for("the shell to die", lambda: not shell_pids(), 10, 0.25)
    check("the VM outlives the killed shell (expected)", vfkit_count() == 1, str(vfkit_count()))
    before = len(backend_log())
    launch()
    wait_ready(180)
    after = backend_log()[before:]
    check("the next launch stopped the stale VM cleanly", re.search(r"stopped a stale vfkit .*Clean", after) is not None, after.strip()[-200:])
    check("one VM, not two", vfkit_count() == 1, str(vfkit_count()))
    quit_with("SIGTERM", baseline_vz)


def applequit():
    """The Dock's Quit and `osascript ... to quit` send an Apple event straight
    to AppKit; the shell has to stop the VM before AppKit terminates it."""
    baseline_vz = vz_count()
    launch()
    wait_ready(180)
    check("the app and its VM are up before the Apple event quit", vfkit_count() == 1)
    t0 = time.time() - 1
    started = time.time()
    try:
        r = subprocess.run(
            ["osascript", "-e", f'tell application id "{APP_ID}" to quit'],
            capture_output=True,
            text=True,
            timeout=90,
        )
        check(
            "the Apple event quit returned without error",
            r.returncode == 0,
            (r.stderr or r.stdout).strip()[-200:],
        )
    except subprocess.TimeoutExpired:
        check("the Apple event quit returned without error", False, "osascript timed out")
    wait_for("the app to exit after the Apple event quit", lambda: not shell_pids(), 60, 0.25)
    took = time.time() - started
    note(f"the app exited {took:.1f} s after the Apple event quit")
    with open(os.path.join(EV, "timings.txt"), "a") as f:
        f.write(f"applequit: Apple event quit to gone {took:.1f} s\n")
    left_vm = survivors(vm_procs())
    check("Apple event quit: no vfkit or gvproxy is left", not left_vm, ", ".join(left_vm))
    end = time.time() + 15
    while vz_count() > baseline_vz and time.time() < end:
        time.sleep(0.25)
    check("Apple event quit: our VZ process is gone", vz_count() <= baseline_vz, str(vz_count()))
    log = runtime_log()
    check("Apple event quit: the guest powered off cleanly", "reboot: Power down" in log)
    check("Apple event quit: Postgres shut down", "database system is shut down" in log)
    port = shell_cfg().get("port")
    check(
        "Apple event quit: the app port is free",
        bool(port) and not port_listening(port),
        str(port),
    )
    check("Apple event quit: the shell logged it", "quitting" in shell_lines_since(t0))


def ocr():
    """Best OCR at MEMORY_MIB (the 8 GB Mac case), through the API."""
    baseline_vz = vz_count()
    launch()
    port, token = wait_ready(180)
    http("/api/v1/admin/features/ocr/install", port, token, method="POST")

    def state():
        bundles = api_json("/api/v1/features", port, token).get("bundles", [])
        s = next((b.get("status") for b in bundles if b.get("id") == "ocr"), None)
        return s if s in ("installed", "error") else None

    check("the OCR bundle installed", wait_for("the OCR bundle", state, 1800, 5) == "installed")
    res = smoke_api("run", SESSION_FILE, "image/ocr", '{"quality":"best"}', os.path.join(EV, "ocr.out"), os.path.join(FX, "image/valid/ocr-clean.png"))
    check("best OCR reads the fixture", "quick brown fox" in json.dumps(res).lower())
    check("no OOM kill in the guest", "Out of memory" not in runtime_log())
    quit_with("SIGTERM", baseline_vz)


def app_version():
    return sh("/usr/libexec/PlistBuddy", "-c", "Print :CFBundleShortVersionString", f"{APP}/Contents/Info.plist")


def update_env(case, port, key):
    return [
        f"SNAPOTTER_TEST_UPDATE_ENDPOINT=http://127.0.0.1:{port}/{case}/latest.json",
        f"SNAPOTTER_TEST_UPDATE_PUBKEY={key}",
        "SNAPOTTER_TEST_UPDATE_ACCEPT=1",
    ]


def refused_update(case, env, logged, old, kept):
    """One update the shell must not install: the old app and its VM keep
    running and keep their results."""
    baseline_vz = vz_count()
    t0 = time.time() - 1
    launch(env)
    port, token = wait_ready(180)
    line = wait_for(
        f"the {case} update's outcome",
        lambda: next((x for x in shell_lines_since(t0) if logged in x), None),
        180,
        1,
    )
    check(f"{case}: the shell refuses it", True, line)
    lines = shell_lines_since(t0)
    check(f"{case}: nothing was installed", not any("updates: installed" in x for x in lines))
    check(f"{case}: still version {old}", app_version() == old, app_version())
    survived = [results_kept(port, token, kept), vfkit_count() == 1, len(shell_pids()) == 1]
    check(f"{case}: the old app still runs with its data", all(survived), str(survived))
    quit_with("SIGTERM", baseline_vz)


def results_kept(port, token, kept):
    for url, digest in kept:
        code, body = http(url, port, token)
        if code != 200 or hashlib.sha256(body).hexdigest() != digest:
            return False
    return bool(kept)


def updater():
    """A real in-place update from UPDATE_FIXTURE (update-fixture.mjs), and the
    updates that must be refused first. SNAPOTTER_TEST_UPDATE_ACCEPT stands in
    for the presses on the update card, so no grant is needed."""
    root = E.get("UPDATE_FIXTURE")
    if not root or not os.path.isfile(os.path.join(root, "fixture.json")):
        raise Fatal("UPDATE_FIXTURE=<folder from update-fixture.mjs> is required for the updater phase")
    info = json.loads(read(os.path.join(root, "fixture.json")))
    key, new, port = info["publicKey"], info["version"], int(info["base"].rsplit(":", 1)[1])
    old = app_version()
    if old == new:
        raise Fatal(f"{new} is already installed; install the older .dmg first")
    kept = json.loads(read(STATE) or "{}").get("kept") or []
    if not kept:
        raise Fatal(f"no kept results in {STATE}; run setup or first before updater")

    def serve(*args):
        log = open(os.path.join(EV, "serve-update.log"), "a")
        p = subprocess.Popen(
            [sys.executable, "-I", E["SERVE_RUNTIME"], root, "--bind", "127.0.0.1", "--port", str(port), *args],
            stdout=log,
            stderr=log,
        )
        wait_for("the update server", lambda: http("/good/latest.json", port)[0] == 200, 20, 0.2)
        return p

    server = serve()
    try:
        # Which of the two layers says no differs: the plugin checks the bytes
        # after the download, the shell checks the signer before the offer.
        for case, logged in [
            ("tamper", "updates: download failed"),
            ("foreign", "updates: check failed"),
            ("relabel", "updates: download failed"),
            ("downgrade", "updates: up to date"),
        ]:
            refused_update(case, update_env(case, port, key), logged, old, kept)
    finally:
        server.kill()
        server.wait()
    server = serve("--drop-once-after", "1000000")
    try:
        refused_update("cut download", update_env("good", port, key), "updates: download failed", old, kept)
        accept_update(update_env("good", port, key), old, new, kept)
    finally:
        server.kill()
        server.wait()


def accept_update(env, old, new, kept):
    before = shell_cfg()
    baseline_vz = vz_count()
    launch(env)
    _, old_token = wait_ready(180)
    old_pids = shell_pids()
    started = wait_for(
        "the updated app's process",
        lambda: [p for p in shell_pids() if p not in old_pids],
        300,
        0.5,
    )
    wait_for("the old process to go", lambda: not [p for p in shell_pids() if p in old_pids], 30, 0.25)
    check("the update restarted the app once", len(started) == 1, str(started))
    log = os.path.join(DATA, "logs")
    old_lines = "".join(read(os.path.join(log, n)) for n in os.listdir(log) if n.startswith("shell"))
    for line in (f"{new} is available ({old} installed)", f"downloaded and verified {new}", f"installed {new}, restarting"):
        check(f"the shell logged: {line}", line in old_lines)
    check(f"the installed app is {new}", app_version() == new, app_version())
    r = subprocess.run(["codesign", "--verify", "--deep", "--strict", APP], capture_output=True, text=True)
    check("the updated app's signature verifies", r.returncode == 0, r.stderr.strip()[-200:])

    def fresh_session():
        port, token = session()
        return (port, token) if token != old_token else None

    port, token = wait_for("the updated app's session (runtime ready)", fresh_session, 180, 1)
    check("the updated app kept the results", results_kept(port, token, kept))
    after = shell_cfg()
    same = [k for k in ("instance_id", "port", "analytics_first_boot", "installed_runtime") if before.get(k) != after.get(k)]
    check("the updated app kept its identity, port and choices", not same, ", ".join(same))
    check("one VM, not two", vfkit_count() == 1, str(vfkit_count()))
    wait_for("the updated app's own check", lambda: "updates: up to date" in shell_log(), 180, 1)
    check("the updated app is up to date and doesn't loop", len(shell_pids()) == 1 and app_version() == new)
    res = smoke_api("run", SESSION_FILE, "image/resize", '{"width":32}', os.path.join(EV, "after-update.png"), os.path.join(FX, "image/formats/sample.png"))
    check("a tool job runs after the update", res["bytes"] > 0)
    quit_with("SIGTERM", baseline_vz)


def uninstall():
    if shell_pids():
        raise Fatal("quit SnapOtter before the uninstall phase")
    shutil.rmtree(APP, ignore_errors=True)
    check("the app is gone", not os.path.exists(APP))
    check("nothing of SnapOtter runs", not vm_procs() and not shell_pids())
    agents = os.path.expanduser("~/Library/LaunchAgents")
    names = os.listdir(agents) if os.path.isdir(agents) else []
    # Match on what the plist runs, not its name: a developer Mac can carry
    # unrelated com.snapotter.* agents (the local wiki's dev server).
    ours = [n for n in names if APP in read(os.path.join(agents, n)) or APP_ID in n]
    check("no launch agent", not ours, ", ".join(ours))
    note(f"data left behind as the spec says: {sh('du', '-sh', DATA).split()[:1]} in {DATA}")


PHASES = {
    "install": install,
    "launch": launch_phase,
    "setup": setup,
    "smoke": smoke,
    "first": first,
    "relaunch": relaunch,
    "crash": crash,
    "applequit": applequit,
    "ocr": ocr,
    "updater": updater,
    "uninstall": uninstall,
}
GUI_PHASES = {"smoke", "first"}


def main():
    if PHASE not in PHASES:
        print(f"unknown phase {PHASE}; one of {', '.join(PHASES)}")
        sys.exit(2)
    if PHASE in GUI_PHASES and not GUI:
        print(f"SKIP {PHASE}: needs GUI scripting; run run-acceptance.sh --preflight for the missing grants")
        sys.exit(3)
    try:
        PHASES[PHASE]()
    except Exception as e:  # report and keep the evidence, like the Linux harness
        check("the phase ran to the end", False, str(e))
        if GUI and shell_pids():
            try:
                with open(os.path.join(EV, f"ax-{PHASE}-failure.txt"), "w") as f:
                    f.write(ax("dump", APP_ID, secs=120))
            except Exception:
                pass
    print(f"{PHASE}: {'ALL PASSED' if failed == 0 else f'{failed} FAILED'}")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()
