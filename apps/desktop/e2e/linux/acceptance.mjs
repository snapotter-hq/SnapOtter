#!/usr/bin/env node
// Fleet acceptance for the Linux desktop shell (plan Task 27). run-acceptance.sh
// runs one phase per call inside Xvfb and a D-Bus session, with tauri-driver
// on WD_URL. Prints PASS and FAIL lines; exits 1 on any FAIL.
//   PHASE=smoke | prereq-card | first | relaunch | gpu-off
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chooseWindow, parseWindow, saveScreenshot } from "./screenshot.mjs";
import { Fatal, Session, waitFor } from "./wd.mjs";

const {
  PHASE,
  APP,
  RUN,
  REPO,
  DATA_ROOT,
  DOWNLOADS,
  EVIDENCE,
  FORMAT,
  SERVE_LOG,
  RV,
  WD_URL = "http://127.0.0.1:4444",
  SNAPOTTER_TEST_SESSION_FILE: SESSION_FILE,
} = process.env;
const FX = join(REPO, "tests/fixtures");
const STATE = join(RUN, "state.json");
const UID = String(process.getuid());
let failed = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${PHASE}: ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed += 1;
}
const note = (text) => console.log(`note ${PHASE}: ${text}`);
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const shOk = (cmd, args) => {
  try {
    return sh(cmd, args);
  } catch {
    return "";
  }
};
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const readOr = (file, fallback = "") => (existsSync(file) ? readFileSync(file, "utf8") : fallback);
const shellCfg = () => JSON.parse(readFileSync(join(DATA_ROOT, "shell.json"), "utf8"));
const runtimeLog = () => readOr(join(DATA_ROOT, "logs/runtime.log"));
const shellLog = () => readOr(join(DATA_ROOT, "logs/shell.log"));
/** This user's shell processes only: another user's SnapOtter is none of ours. */
const appPids = () => shOk("pgrep", ["-u", UID, "-x", "snapotter"]).split("\n").filter(Boolean);

/** Every live process under `roots`, as "pid comm" strings. */
function descendants(roots) {
  const children = new Map();
  const comm = new Map();
  for (const line of shOk("ps", ["-e", "-o", "pid=,ppid=,comm="]).split("\n")) {
    const [pid, ppid, ...name] = line.trim().split(/\s+/);
    if (!pid) continue;
    comm.set(pid, name.join(" "));
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const out = [];
  const queue = [...roots];
  while (queue.length) {
    const p = queue.shift();
    for (const c of children.get(p) ?? []) {
      out.push(`${c} ${comm.get(c)}`);
      queue.push(c);
    }
  }
  return out;
}
const stillAlive = (procs) => procs.filter((p) => existsSync(`/proc/${p.split(" ")[0]}`));
/** Waits up to 15 s for every process in `procs` to exit; returns the survivors. */
async function survivors(procs) {
  const deadline = Date.now() + 15_000;
  let left = stillAlive(procs);
  while (left.length && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    left = stillAlive(procs);
  }
  return left;
}

function windowId() {
  const ids = sh("timeout", [
    "30",
    "xdotool",
    "search",
    "--sync",
    "--onlyvisible",
    "--name",
    "SnapOtter",
  ])
    .split("\n")
    .filter(Boolean);
  const windows = ids.map((id) => {
    const geometry = shOk("xdotool", ["getwindowgeometry", "--shell", id]);
    const cls = shOk("xprop", ["-id", id, "WM_CLASS"]);
    return parseWindow(id, geometry, cls);
  });
  const picked = chooseWindow(windows);
  if (!picked) throw new Error("no SnapOtter window found");
  return picked;
}
/** A real key press into the app window (Xvfb has no WM: windowfocus, not windowactivate). */
function pressKey(key) {
  sh("xdotool", ["windowfocus", "--sync", windowId(), "key", "--clearmodifiers", key]);
}
async function shot(s, name) {
  const file = join(EVIDENCE, `${PHASE}-${name}.png`);
  try {
    await saveScreenshot({ format: FORMAT, session: s, file, windowId });
  } catch (e) {
    check(`screenshot ${name} is saved`, false, e.message);
  }
}

/** Stops a wait as soon as the bundled page shows a failure card or the permission card. */
async function failFast(s, allowPrereq = false) {
  const card = await s.exec(
    "const e = document.querySelector('[data-testid=setup-error]'); return e ? e.innerText : null;",
  );
  if (card) throw new Fatal(`the failure card showed: ${card.replace(/\s+/g, " ").slice(0, 300)}`);
  if (!allowPrereq && (await s.findOrNull("[data-testid=prereq-action]"))) {
    throw new Fatal("the sandbox permission card showed (is the .deb or the helper installed?)");
  }
}

/**
 * Tries one shell command through Tauri's IPC bridge from the page the window
 * shows now. "allowed" means it answered, "denied" that it refused, "absent"
 * that the page has no bridge at all.
 */
function ipcProbe(s, command) {
  return s.execAsync(
    `const i = window.__TAURI_INTERNALS__;
     if (!i || typeof i.invoke !== 'function') return done('absent');
     const t = setTimeout(() => done('no answer'), 10000);
     i.invoke(${JSON.stringify(command)}).then(
       () => { clearTimeout(t); done('allowed'); },
       (e) => { clearTimeout(t); done('denied: ' + String(e && (e.message || e)).slice(0, 160)); });`,
  );
}

function downloadsNow() {
  return new Set(readdirSync(DOWNLOADS));
}
/** A file that appeared since `before` and stopped growing. */
async function newDownload(before, what) {
  const seen = new Map();
  return waitFor(
    what,
    () => {
      for (const f of readdirSync(DOWNLOADS)) {
        if (before.has(f) || f.endsWith(".part") || f.startsWith(".")) continue;
        const size = statSync(join(DOWNLOADS, f)).size;
        if (size > 0 && seen.get(f) === size) return join(DOWNLOADS, f);
        seen.set(f, size);
      }
      return null;
    },
    180_000,
    500,
  );
}

async function openApp(s) {
  const url = await waitFor(
    "the app page",
    async () => {
      const u = await s.url();
      if (u.startsWith("http://127.0.0.1:")) return u;
      await failFast(s);
      return null;
    },
    40 * 60_000,
    1000,
  );
  await waitFor(
    "the app to render",
    async () => {
      const body = await s.exec(
        "return document.body ? document.body.innerText.slice(0, 300) : ''",
      );
      // The guard's JSON instead of the app: the window's first load after
      // the session exchange went out without the cookie.
      if (/DESKTOP_(TOKEN|HOST)_/u.test(body))
        throw new Fatal(`the window's first page was refused: ${body}`);
      return s.exec("return document.querySelectorAll('#root *').length > 20");
    },
    60_000,
  );
  // The session page replaces itself with /, so the token URL never stays in
  // the window or its history.
  const landed = new URL(await s.url());
  if (landed.pathname === "/__desktop/session" || landed.searchParams.has("t"))
    throw new Fatal(`the window stayed on the session URL: ${landed.pathname}`);
  return new URL(url).origin;
}

/** Drops files on the open tool page and waits until the page holds them. */
async function dropFiles(s, files) {
  // The dropzone keeps no file input in the page (Upload builds one on click
  // and opens the native picker, which WebDriver can't drive). So the harness
  // loads the files into an input of its own, then drops them on the zone the
  // way a drag from the file manager does.
  const zone = "section.border-dashed";
  await waitFor("the dropzone", () => s.findOrNull(zone), 30_000);
  await s.exec(
    "const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = 'acceptance-files'; document.body.appendChild(i);",
  );
  await s.sendKeys(await s.find("#acceptance-files"), files.join("\n"));
  // The page clears its files once as it mounts, so a drop that lands first is
  // lost. The empty dropzone leaves the page when the files are held, so drop
  // again only while it's still there.
  for (let attempt = 1; ; attempt++) {
    const dropped = await s.exec(
      `const i = document.getElementById('acceptance-files');
       const dt = new DataTransfer();
       for (const f of i.files) dt.items.add(f);
       document.querySelector('${zone}')
         .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
       return dt.files.length;`,
    );
    if (dropped !== files.length) throw new Error(`dropped ${dropped} of ${files.length} files`);
    try {
      await waitFor("the page to hold the files", async () => !(await s.findOrNull(zone)), 5000);
      break;
    } catch (e) {
      if (attempt === 3) throw e;
    }
  }
  await s.exec("document.getElementById('acceptance-files').remove();");
}

async function runTool(s, origin, path, files, submit, timeoutMs, prepare = async () => {}) {
  await s.go(`${origin}${path}`);
  await dropFiles(s, files);
  await prepare();
  await waitFor(
    `${submit} enabled`,
    () => s.exec(`const b = document.querySelector('${submit}'); return !!b && !b.disabled;`),
    30_000,
  );
  await s.click(await s.find(submit));
  await waitFor(
    `${path} result`,
    () => s.exec("return !!document.querySelector('[data-download-button]')"),
    timeoutMs,
    500,
  );
}

/** Compress opens on "target size" with no value, so Compress stays disabled until one is typed. */
const compressTarget = (s) => async () => {
  await s.sendKeys(
    await waitFor("the target size box", () => s.findOrNull("#compress-target-size"), 30_000),
    "50",
  );
};

/** The batch's "Download All (ZIP)" button has no test id; it's found by its English label. */
const DOWNLOAD_ALL_ZIP = "Download All (ZIP)";

/**
 * Download through a result button: a real Return key, or a WebDriver click.
 * `label` picks a button by its exact text instead of [data-download-button].
 */
async function downloadResult(s, how, what, label = null) {
  const before = downloadsNow();
  // Marks the button so both paths below address the same element. It can sit
  // below the fold of the settings panel's own scroller, where
  // WebKitWebDriver calls it not interactable, so it's scrolled into view.
  const found = await s.exec(
    `const label = arguments[0];
     const b = label
       ? [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === label)
       : document.querySelector('[data-download-button]');
     if (!b) return false;
     b.setAttribute('data-acceptance-target', '');
     b.scrollIntoView({ block: 'center' });
     return true;`,
    [label],
  );
  if (!found) throw new Error(`no ${label ?? "download"} button for ${what}`);
  if (how === "key") {
    await s.exec("document.querySelector('[data-acceptance-target]').focus()");
    pressKey("Return");
  } else {
    await s.click(await s.find("[data-acceptance-target]"));
  }
  await s.exec(
    "document.querySelector('[data-acceptance-target]')?.removeAttribute('data-acceptance-target')",
  );
  return newDownload(before, what);
}

/** The runtime's kept output with this content, as { jobId, name }. */
function keptOutput(hash) {
  const outputs = join(DATA_ROOT, "data/workspace/outputs");
  if (!existsSync(outputs)) return null;
  for (const jobId of readdirSync(outputs)) {
    const dir = join(outputs, jobId);
    if (!statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".") || !statSync(join(dir, name)).isFile()) continue;
      if (sha(join(dir, name)) === hash) return { jobId, name };
    }
  }
  return null;
}

function curlCode(args) {
  return shOk("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "5", ...args]);
}

/** Quits the way a user would and checks the runtime stopped with nothing left behind. */
async function quitWith(how) {
  const pids = appPids();
  const tree = descendants(pids);
  note(`before quit by ${how}: ${pids.length} app process(es), ${tree.length} under them`);
  const cfg = shellCfg();
  const started = Date.now();
  if (how === "ctrl+q") pressKey("ctrl+q");
  else for (const p of pids) shOk("kill", ["-TERM", p]);
  await waitFor("the app to exit", () => appPids().length === 0, 40_000, 250);
  note(`the app exited ${Date.now() - started} ms after ${how}`);
  const left = await survivors(tree);
  check(`quit by ${how}: no process the app started is left`, left.length === 0, left.join(", "));
  const log = runtimeLog();
  check(
    `quit by ${how}: the init stopped cleanly`,
    log.includes("desktop-linux-init: stopped, exit 0"),
  );
  check(`quit by ${how}: Postgres shut down`, log.includes("database system is shut down"));
  const stray = shOk("pgrep", ["-u", UID, "-f", "desktop-linux-init|s6-svscan /run/service"]);
  check(`quit by ${how}: no runtime init or s6-svscan of this user runs`, stray === "", stray);
  const listening = shOk("ss", ["-ltnH"]);
  for (const [what, port] of [
    ["app", cfg.port],
    ["Postgres", cfg.pg_port],
    ["Redis", cfg.redis_port],
  ]) {
    if (!port) {
      check(`quit by ${how}: shell.json names the ${what} port`, false);
      continue;
    }
    check(
      `quit by ${how}: the ${what} port ${port} is free`,
      !new RegExp(`:${port}\\s`).test(listening),
    );
  }
  check(`quit by ${how}: the shell logged it`, shellLog().includes("quitting"));
}

/** A quit before any runtime started: only the shell's own processes to check. */
async function quitBeforeRuntime() {
  const pids = appPids();
  const tree = descendants(pids);
  pressKey("ctrl+q");
  await waitFor("the app to exit", () => appPids().length === 0, 40_000, 250);
  const left = await survivors(tree);
  check("Ctrl+Q quits with no process left", left.length === 0, left.join(", "));
}

async function setupCard(s) {
  await waitFor(
    "the setup card",
    async () => {
      if (await s.findOrNull("[data-testid=setup-start]")) return true;
      await failFast(s, true);
      return false;
    },
    180_000,
  );
}

function checkWindowClass() {
  const cls = shOk("xprop", ["-id", windowId(), "WM_CLASS"]);
  check("the window class is snapotter", cls.includes('"snapotter"'), cls);
}

async function smoke(s) {
  await setupCard(s);
  await shot(s, "setup");
  checkWindowClass();
  const ipc = await ipcProbe(s, "get_state");
  check(
    "the bundled setup page can call the shell (control for the runtime-origin check)",
    ipc === "allowed",
    ipc,
  );
  check(
    "nothing downloads before Start",
    !existsSync(join(DATA_ROOT, "downloads")) ||
      readdirSync(join(DATA_ROOT, "downloads")).length === 0,
  );
  await quitBeforeRuntime();
}

/** Plan 2's server logs a 200 for the cut transfer and a 206 for the resume. */
function checkResumed() {
  if (!SERVE_LOG) return note("no private server; the drop-and-resume check is skipped");
  const tar = `snapotter-runtime-${RV}-linux-amd64.tar.zst`;
  const lines = readOr(SERVE_LOG)
    .split("\n")
    .filter((l) => l.includes(`/${tar} `));
  const full = lines.findIndex((l) => /" 200 /.test(l));
  const resumed = lines.findIndex((l, i) => i > full && /" 206 /.test(l));
  check(
    "the first download was cut and resumed with a Range request",
    full >= 0 && resumed > full,
    `${lines.length} request(s) for the archive`,
  );
}

async function first(s) {
  await setupCard(s);
  await shot(s, "setup");
  checkWindowClass();
  const bundledIpc = await ipcProbe(s, "get_state");
  check(
    "the bundled setup page can call the shell (control for the runtime-origin check)",
    bundledIpc === "allowed",
    bundledIpc,
  );
  await s.exec("document.querySelector('[data-testid=setup-analytics-checkbox]').focus()");
  pressKey("space");
  check(
    "the analytics box unticks from a real key",
    (await s.exec(
      "return document.querySelector('[data-testid=setup-analytics-checkbox]').checked",
    )) === false,
  );
  await s.exec("document.querySelector('[data-testid=setup-start]').focus()");
  const setupAt = Date.now();
  pressKey("Return");
  await waitFor(
    "the download step",
    async () => {
      if (await s.findOrNull("[data-testid=setup-step-download][data-state=current]")) return true;
      await failFast(s);
      return false;
    },
    120_000,
  );
  await shot(s, "downloading");
  const origin = await openApp(s);
  note(`first run: Start to the app page in ${Math.round((Date.now() - setupAt) / 1000)} s`);
  await shot(s, "app");
  checkResumed();
  const cfg = shellCfg();
  check("the window is on the saved port", origin === `http://127.0.0.1:${cfg.port}`, origin);
  check(
    "the shell saved the analytics choice",
    cfg.analytics_first_boot === false,
    String(cfg.analytics_first_boot),
  );

  const settings = await s.execAsync(
    "fetch('/api/v1/settings').then(async r => done({ status: r.status, body: r.ok ? await r.json() : null }), e => done({ status: String(e) }))",
  );
  check("the session cookie opens the API", settings.status === 200, String(settings.status));
  const stored = settings.body?.settings ?? {};
  check(
    "the runtime stored the shell's instance id",
    stored.instance_id === cfg.instance_id,
    `${stored.instance_id} vs ${cfg.instance_id}`,
  );
  check(
    "the unticked box turned analytics off in the runtime",
    stored.analyticsEnabled === "false",
    stored.analyticsEnabled,
  );
  const analytics = await s.execAsync(
    "fetch('/api/v1/config/analytics').then(r => r.json()).then(done, e => done({ error: String(e) }))",
  );
  check("the web app sees analytics off", analytics.enabled === false, JSON.stringify(analytics));

  for (const command of ["get_state", "copy_diagnostics", "start_setup"]) {
    const ipc = await ipcProbe(s, command);
    check(
      `the runtime's page can't call the shell's ${command}`,
      ipc === "absent" || ipc.startsWith("denied"),
      ipc,
    );
  }

  const { port, token } = JSON.parse(readFileSync(SESSION_FILE, "utf8"));
  check("the session file names the window's port", port === cfg.port);
  const cookie = `snapotter-desktop=${token}`;
  check(
    "a foreign Host is refused, even with the token",
    curlCode([
      "-b",
      cookie,
      "-H",
      `Host: evil.example:${port}`,
      `http://127.0.0.1:${port}/api/v1/settings`,
    ]) === "403",
  );
  check(
    "a foreign Host is refused on the token-free health route",
    curlCode(["-H", `Host: evil.example:${port}`, `http://127.0.0.1:${port}/api/v1/health`]) ===
      "403",
  );
  check(
    "a request without the token is refused",
    curlCode([`http://127.0.0.1:${port}/api/v1/settings`]) === "401",
  );
  check(
    "a wrong token is refused",
    curlCode(["-b", "snapotter-desktop=wrong", `http://127.0.0.1:${port}/api/v1/settings`]) ===
      "401",
  );
  check(
    "the session exchange refuses a wrong token",
    curlCode([`http://127.0.0.1:${port}/__desktop/session?t=wrong`]) === "403",
  );
  check(
    "the token works for a harness",
    curlCode(["-b", cookie, `http://127.0.0.1:${port}/api/v1/settings`]) === "200",
  );
  check(
    "localhost is the window's other allowed spelling",
    curlCode([
      "-b",
      cookie,
      "-H",
      `Host: localhost:${port}`,
      `http://127.0.0.1:${port}/api/v1/settings`,
    ]) === "200",
  );

  const fixture = join(FX, "image/formats/sample.png");
  try {
    execFileSync(APP, [fixture], { timeout: 30_000, stdio: "ignore" });
    await waitFor(
      "the opened file in the upload list",
      () => s.exec("return document.body.innerText.includes('sample.png')"),
      30_000,
    );
    // The app hands the file over again if the page goes away before it has
    // confirmed the drop, which would pull the next step back to this page.
    await waitFor(
      "the app to finish handing it over",
      () => shellLog().includes("handed 1 opened file"),
      30_000,
    );
    check("a file passed on the command line reaches the upload list", true);
    await s.exec("document.querySelector('[data-testid=home-dropzone-clear]')?.click()");
  } catch (e) {
    check("a file passed on the command line reaches the upload list", false, e.message);
  }

  // Image tool, downloaded with a real key press.
  await runTool(
    s,
    origin,
    "/image/compress",
    [join(FX, "image/valid/test-200x150.png")],
    "[data-testid=compress-submit]",
    120_000,
    compressTarget(s),
  );
  const image = await downloadResult(s, "key", "the compressed image");
  check("the image result downloaded", statSync(image).size > 0, image);
  const kept = keptOutput(sha(image));
  check("the download is the output the runtime kept", kept !== null, JSON.stringify(kept));
  if (kept) writeFileSync(STATE, JSON.stringify({ ...kept, sha: sha(image), image }));

  // Two images: a batch, which downloads as one ZIP.
  await runTool(
    s,
    origin,
    "/image/compress",
    [join(FX, "image/valid/test-200x150.png"), join(FX, "image/valid/test-100x100.jpg")],
    "[data-testid=compress-submit]",
    180_000,
    compressTarget(s),
  );
  const zip = await downloadResult(s, "click", "the batch ZIP", DOWNLOAD_ALL_ZIP);
  const entries = shOk("python3", [
    "-I",
    "-c",
    "import sys, zipfile; print(len(zipfile.ZipFile(sys.argv[1]).namelist()))",
    zip,
  ]);
  check(
    "the multi-file result is one ZIP with both files",
    zip.endsWith(".zip") && Number(entries) >= 2,
    `${zip} ${entries}`,
  );

  // PDF tool.
  await runTool(
    s,
    origin,
    "/pdf/merge-pdf",
    [join(FX, "document/formats/tiny.pdf"), join(FX, "document/valid/alt-2page.pdf")],
    "[data-testid=merge-pdf-submit]",
    180_000,
  );
  const pdf = await downloadResult(s, "click", "the merged PDF");
  check("the PDF result is a PDF", readFileSync(pdf).subarray(0, 5).toString() === "%PDF-", pdf);

  // Video tool.
  await runTool(
    s,
    origin,
    "/video/compress-video",
    [join(FX, "video/formats/tiny.mp4")],
    "[data-testid=compress-video-submit]",
    600_000,
  );
  const video = await downloadResult(s, "click", "the compressed video");
  check(
    "the video result is an MP4",
    readFileSync(video).subarray(4, 8).toString() === "ftyp",
    video,
  );
  await shot(s, "after-tools");

  const rlog = runtimeLog();
  check("the launch token stays out of the runtime log", !rlog.includes(token));
  check("the launch token stays out of the shell log", !shellLog().includes(token));
  if (existsSync("/dev/nvidiactl")) {
    // "GPU hardware detected" until an AI bundle brings torch or ONNX Runtime.
    check("the API sees the bound GPU", /\[INFO\] GPU (hardware )?detected/u.test(rlog));
  } else {
    note("no /dev/nvidiactl on this host; the GPU check is skipped");
  }
  await quitWith("ctrl+q");
}

async function relaunch(s) {
  const origin = await openApp(s);
  check("a warm launch shows no setup", !(await s.findOrNull("[data-testid=setup-start]")));
  const ready = shellLog().match(/runtime ready in (\d+) ms/gu);
  if (ready) note(`warm boot: ${ready.at(-1)}`);
  if (!existsSync(STATE)) {
    check("the first phase recorded a kept result", false, STATE);
    await quitWith("SIGTERM");
    return;
  }
  const st = JSON.parse(readFileSync(STATE, "utf8"));
  const path = `/api/v1/download/${st.jobId}/${encodeURIComponent(st.name)}`;
  const got = await s.execAsync(
    `fetch(${JSON.stringify(path)})
       .then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status))
       .then(b => crypto.subtle.digest('SHA-256', b))
       .then(h => done([...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('')), e => done(String(e)))`,
  );
  check("the first run's result survives a relaunch (sha256)", got === st.sha, got);
  // The same server link twice: the second copy must not overwrite the first.
  const link = `const a = document.createElement('a'); a.href = ${JSON.stringify(path)}; a.download = ''; document.body.appendChild(a); a.click(); a.remove();`;
  let before = downloadsNow();
  await s.exec(link);
  const once = await newDownload(before, "the kept result");
  before = downloadsNow();
  await s.exec(link);
  const twice = await newDownload(before, "the kept result again");
  check(
    "a second download with the same name gets a new name",
    twice !== once && / \(\d+\)/u.test(twice),
    `${once} | ${twice}`,
  );
  check("both copies are the kept result (sha256)", sha(once) === st.sha && sha(twice) === st.sha);
  check(
    "the first run's download is untouched (sha256)",
    existsSync(st.image) && sha(st.image) === st.sha,
    st.image,
  );
  check(
    "the origin is still the saved port",
    origin === `http://127.0.0.1:${shellCfg().port}`,
    origin,
  );
  await quitWith("SIGTERM");
}

async function gpuOff(s) {
  await openApp(s);
  check("shell.json has GPU binds off", shellCfg().gpu === "off");
  check("with GPU binds off the API runs on the CPU", runtimeLog().includes("No GPU detected"));
  await quitWith("ctrl+q");
}

async function prereqCard(s) {
  await setupCard(s);
  await s.exec("document.querySelector('[data-testid=setup-start]').focus()");
  pressKey("Return");
  await waitFor(
    "the permission card",
    async () => {
      if (await s.findOrNull("[data-testid=prereq-action]")) return true;
      await failFast(s, true);
      return false;
    },
    60_000,
  );
  await shot(s, "permission-card");
  const runtimes = join(DATA_ROOT, "runtimes");
  const downloads = join(DATA_ROOT, "downloads");
  check(
    "the AppImage asks for the sandbox permission before downloading",
    (!existsSync(runtimes) || readdirSync(runtimes).length === 0) &&
      (!existsSync(downloads) || readdirSync(downloads).length === 0),
  );
  await quitBeforeRuntime();
}

const phases = { smoke, first, relaunch, "gpu-off": gpuOff, "prereq-card": prereqCard };
if (!phases[PHASE]) {
  console.log(`unknown phase ${PHASE}; one of ${Object.keys(phases).join(", ")}`);
  process.exit(2);
}
let s;
try {
  s = await Session.create(WD_URL, APP);
  await phases[PHASE](s);
} catch (e) {
  check("the phase ran to the end", false, e.message);
  if (s) await shot(s, "failure");
} finally {
  if (s) {
    try {
      await s.delete();
    } catch (e) {
      check("the WebDriver session closed", false, e.message);
    }
  }
}
console.log(`${PHASE}: ${failed === 0 ? "ALL PASSED" : `${failed} FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
