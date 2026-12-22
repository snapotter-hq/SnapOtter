#!/usr/bin/env node
// Fleet acceptance for the Windows desktop app (Plan 5 W16, run by W17). It
// mirrors the Linux harness (apps/desktop/e2e/linux/acceptance.mjs): same
// phases where they apply, same check names. The window is driven over CDP
// (cdp.mjs); install, close, crash and uninstall run in the laptop's session
// 1 through windows-fleet.sh interactive; state comes from ps/state.ps1.
// Prints PASS, FAIL and note lines; exits 1 on any FAIL.
//
//   node apps/desktop/e2e/windows/acceptance.mjs <phase>
// phases, in the order a run uses them (W17):
//   install           silent per-user install of the -Fleet installer
//   smoke             setup card, IPC control, close button (no download)
//   first             first run, Host/token, IPC denial, tools, close
//   relaunch          outputs kept (sha256), de-duplicated names, close
//   crash             kill the shell; the runtime must stop on its own
//   hold              warm launch, then leave the app running (run-acceptance.sh
//                     inspects the distro and runs OCR while it's up)
//   quit              close the held app with its close button and check the quit
//   updater           signed updater e2e: downgrade/tamper refused, valid update
//                     installs and relaunches the next version (skipped if the
//                     installed build lacks the fleet-test marker)
//   uninstall-keep    silent uninstall: program gone, distro and data kept
//   uninstall-delete  the uninstaller's UI with "Delete the application data"
//
// Environment (all optional):
//   RV            fleet runtime version (0.0.0-r5)
//   RUNTIME_BASE  Plan 2's server (http://192.168.0.248:18400)
//   PUBKEY_FILE   the runtime's test public key; fetched from
//                 RUNTIME_HOST:RUNTIME_OUT/<RV>/test-public-key.txt otherwise
//   LABEL         windows-fleet.sh build label holding SnapOtter-setup.exe (w14)
//   UPDATE_LABEL  label for the next-version installer the updater phase builds
//                 or reuses (default: $LABEL-next)
//   UPDATE_PORT   loopback port for the fixture server (default: 18499)
//   EVIDENCE      evidence and cross-phase state ($TMPDIR/plan5-evidence)
//   WINDOWS_HOST  ssh alias (windows); LAPTOP_HOME (C:/Users/user)
//   LAN_PROBE_HOST, LAPTOP_LAN  a LAN host that tries the app port on the
//                 laptop's address (ubuntu_gpu, 192.168.0.22); LAN_PROBE_HOST=
//                 skips that check
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  APPDATA_SCP,
  BASE_PS,
  BASE_SCP,
  cleanupTasks,
  connect,
  EVIDENCE,
  Fatal,
  fetchFile,
  HOST,
  interactive,
  laptopState,
  mainPage,
  noteJson,
  openTunnel,
  putText,
  REMOTE_CDP_PORT,
  REPO,
  remoteText,
  run,
  SESSION_PS,
  shipScripts,
  shot,
  ssh,
  upload,
  waitFor,
} from "./cdp.mjs";
import { buildUpdateFixture, downgradeVersion, nextVersion } from "./update-fixture.mjs";

const PHASE = process.argv[2] ?? process.env.PHASE;
const E = process.env;
const RV = E.RV ?? "0.0.0-r5";
const RUNTIME_BASE = E.RUNTIME_BASE ?? "http://192.168.0.248:18400";
const LABEL = E.LABEL ?? "w14";
const SETUP = `${BASE_PS}\\${LABEL}\\SnapOtter-setup.exe`;
const LAN_PROBE_HOST = E.LAN_PROBE_HOST ?? "ubuntu_gpu";
const LAPTOP_LAN = E.LAPTOP_LAN ?? "192.168.0.22";
const FX = path.join(REPO, "tests/fixtures");
const STATE = path.join(EVIDENCE, "state.json");
const DOWNLOADS = path.join(EVIDENCE, "downloads");
const NEEDLE_SCP = `${BASE_SCP}/needle.txt`;
const NEEDLE_PS = `${BASE_PS}\\needle.txt`;
const FLEET = path.join(REPO, "apps/desktop/scripts/windows-fleet.sh");
const UPDATE_LABEL = E.UPDATE_LABEL ?? `${LABEL}-next`;
const UPDATE_PORT = Number(E.UPDATE_PORT ?? 18499);
const UPDATE_SETUP = `${BASE_PS}\\${UPDATE_LABEL}\\SnapOtter-setup.exe`;
const FIXTURE_SCP = `${BASE_SCP}/update-fixture`;
const FIXTURE_PS = `${BASE_PS}\\update-fixture`;
let failed = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${PHASE}: ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed += 1;
}
const note = (text) => console.log(`note ${PHASE}: ${text}`);
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const loadState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
const saveState = (kv) =>
  writeFileSync(STATE, `${JSON.stringify({ ...loadState(), ...kv }, null, 2)}\n`);
const shellCfg = () => JSON.parse(remoteText(`${APPDATA_SCP}/shell.json`) || "{}");
const shellLog = () => remoteText(`${APPDATA_SCP}/logs/shell.log`);
const runtimeLog = () => remoteText(`${APPDATA_SCP}/logs/runtime.log`);
/** The part of a log after the last line matching `re` (the whole log without one). */
function since(log, re) {
  const lines = log.split("\n");
  let at = -1;
  lines.forEach((l, i) => {
    if (re.test(l)) at = i;
  });
  return lines.slice(at + 1).join("\n");
}

function remoteExeVersion(remotePath) {
  const r = ssh(
    `powershell -NoProfile -ExecutionPolicy Bypass -File ${BASE_PS}\\scripts\\exe-version.ps1 -Path ${remotePath}`,
    60_000,
  );
  return r.code === 0 ? r.out.trim() : "";
}

/** The lines appended to a log since `before`, or the whole log if it rotated. */
const appended = (before, after) => (after.startsWith(before) ? after.slice(before.length) : after);

/** Waits for the new launch's shell.log (rotated at startup) to match `test`. */
function waitForNewLog(what, seconds, test, before) {
  return waitFor(
    what,
    seconds,
    () => {
      const log = shellLog();
      if (!log || log === before) return null;
      return test(log) ? log : null;
    },
    1000,
  );
}

function pubkey() {
  let file = E.PUBKEY_FILE;
  if (!file) {
    file = path.join(EVIDENCE, `test-public-key-${RV}.txt`);
    if (!existsSync(file)) {
      const host = E.RUNTIME_HOST ?? "ubuntu_gpu";
      const out = E.RUNTIME_OUT ?? "/home/siddharth/desktop-runtime/out";
      const r = run("scp", ["-q", `${host}:${out}/${RV}/test-public-key.txt`, file]);
      if (r.code !== 0) throw new Fatal(`no test public key for ${RV}: ${r.out}`);
    }
  }
  return readFileSync(file, "utf8").trim();
}

/** Starts the installed app in session 1 with the fleet-test environment. */
function launch(extraEnv = {}) {
  ssh(`Remove-Item -Force ${SESSION_PS} -ErrorAction SilentlyContinue`);
  const r = interactive("launch-app.ps1", {
    noWait: true,
    timeout: 60,
    env: {
      SNAPOTTER_TEST_RUNTIME_BASE: RUNTIME_BASE,
      SNAPOTTER_TEST_RUNTIME_VERSION: RV,
      SNAPOTTER_TEST_PUBKEY: pubkey(),
      SNAPOTTER_TEST_SESSION_FILE: SESSION_PS,
      SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT: String(REMOTE_CDP_PORT),
      ...extraEnv,
    },
  });
  if (r.code !== 0) throw new Fatal(`launch-app.ps1 failed: ${r.out}`);
  note(`launched (${r.out.split("\n").at(-1)})`);
}

/** Launches the app and attaches over CDP; returns { browser, page, close }. */
async function attach() {
  launch();
  return attachRunning();
}

/** Attaches to the app that's already running; returns { browser, page, close }. */
async function attachRunning() {
  const tunnel = await openTunnel(REMOTE_CDP_PORT);
  try {
    const browser = await connect(tunnel);
    const page = await mainPage(browser);
    return {
      browser,
      page,
      async close() {
        await browser.close().catch(() => {});
        tunnel.close();
      },
    };
  } catch (error) {
    tunnel.close();
    throw error;
  }
}

/** Stops a wait as soon as the bundled page shows a failure card or a prerequisite card. */
async function failFast(page, allowPrereq = false) {
  const card = await page
    .locator("[data-testid=setup-error]")
    .first()
    .innerText({ timeout: 500 })
    .catch(() => null);
  if (card) throw new Fatal(`the failure card showed: ${card.replace(/\s+/g, " ").slice(0, 300)}`);
  if (!allowPrereq && (await page.locator("[data-testid=prereq-action]").count()) > 0) {
    throw new Fatal("a prerequisite card showed (WSL missing, memory or blocked?)");
  }
}

/**
 * Tries one shell command through Tauri's IPC bridge from the page the window
 * shows now: "allowed", "denied: ...", or "absent" (no bridge at all).
 */
function ipcProbe(page, command) {
  return page.evaluate(async (cmd) => {
    const i = window.__TAURI_INTERNALS__;
    if (!i || typeof i.invoke !== "function") return "absent";
    const timeout = new Promise((resolve) => setTimeout(() => resolve("no answer"), 10_000));
    const call = i.invoke(cmd).then(
      () => "allowed",
      (e) => `denied: ${String(e?.message ?? e).slice(0, 160)}`,
    );
    return Promise.race([call, timeout]);
  }, command);
}

async function setupCard(page) {
  await waitFor(
    "the setup card",
    180,
    async () => {
      if ((await page.locator("[data-testid=setup-start]").count()) > 0) return true;
      await failFast(page, true);
      return false;
    },
    500,
  );
}

async function openApp(page) {
  const url = await waitFor(
    "the app page",
    45 * 60,
    async () => {
      const u = page.url();
      if (u.startsWith("http://127.0.0.1:")) return u;
      await failFast(page);
      return null;
    },
    1000,
  );
  await waitFor("the app to render", 60, async () => {
    const body = await page.evaluate(() => document.body?.innerText.slice(0, 300) ?? "");
    // The guard's JSON instead of the app: the first load after the session
    // exchange went out without the cookie.
    if (/DESKTOP_(TOKEN|HOST)_/u.test(body))
      throw new Fatal(`the window's first page was refused: ${body}`);
    return page.evaluate(() => document.querySelectorAll("#root *").length > 20);
  });
  // The session page is a same-origin HTML page that replaces itself with /,
  // so the token URL never stays in the window or its history.
  const landed = new URL(page.url());
  if (landed.pathname === "/__desktop/session" || landed.searchParams.has("t"))
    throw new Fatal(`the window stayed on the session URL: ${landed.pathname}`);
  return new URL(url).origin;
}

function session() {
  return JSON.parse(remoteText(`${BASE_SCP}/session.json`) || "{}");
}

/** Files that showed up in the laptop's Downloads since `t0`, stable over two polls. */
async function newDownload(t0, before, what, seconds = 180) {
  const seen = new Map();
  const file = await waitFor(
    what,
    seconds,
    () => {
      for (const d of laptopState({ since: t0, noWsl: true }).downloads ?? []) {
        if (before.has(d.name) || d.bytes === 0) continue;
        if (seen.get(d.name) === d.bytes) return d;
        seen.set(d.name, d.bytes);
      }
      return null;
    },
    1000,
  );
  const local = fetchFile(
    `${E.LAPTOP_HOME ?? "C:/Users/user"}/Downloads/${file.name}`,
    path.join(DOWNLOADS, file.name),
  );
  if (!local) throw new Error(`could not fetch ${file.name} from the laptop`);
  return { ...file, local };
}
const downloadsNow = (t0) =>
  new Set((laptopState({ since: t0, noWsl: true }).downloads ?? []).map((d) => d.name));

/** Compress opens on "target size" with no value, so Compress stays disabled until one is typed. */
const compressTarget = (page) => async () => {
  await page.locator("#compress-target-size").fill("50", { timeout: 30_000 });
};

async function runTool(page, origin, route, files, submit, seconds, prepare = async () => {}) {
  await page.goto(`${origin}${route}`);
  await upload(page, files);
  await prepare();
  const button = page.locator(submit);
  await waitFor(`${submit} enabled`, 30, () => button.isEnabled(), 250);
  await button.click();
  await page
    .locator("[data-download-button]")
    .first()
    .waitFor({ timeout: seconds * 1000 });
}

/** The batch's "Download All (ZIP)" button has no test id; it's found by its English label. */
const DOWNLOAD_ALL_ZIP = "Download All (ZIP)";

/** Download through a result button: a real Enter key, or a real click. */
async function downloadResult(page, how, what, t0, label = null) {
  const before = downloadsNow(t0);
  const button = label
    ? page.getByRole("button", { name: label, exact: true }).first()
    : page.locator("[data-download-button]").first();
  await button.scrollIntoViewIfNeeded();
  if (how === "key") {
    await button.focus();
    await page.keyboard.press("Enter");
  } else {
    await button.click();
  }
  return newDownload(t0, before, what);
}

function magic(file, n = 8) {
  return readFileSync(file).subarray(0, n);
}

/** curl on this Mac through a tunnel to the app port, with an explicit Host header. */
function curlCode(local, port, urlPath, { host = `127.0.0.1:${port}`, cookie } = {}) {
  const args = ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "5"];
  args.push("-H", `Host: ${host}`);
  if (cookie) args.push("-b", cookie);
  args.push(`http://127.0.0.1:${local}${urlPath}`);
  return run("curl", args, { timeoutMs: 15_000 }).out;
}

async function hostAndTokenChecks(port, token) {
  const tunnel = await openTunnel(port);
  try {
    const t = tunnel.port;
    const cookie = `snapotter-desktop=${token}`;
    await waitFor(
      "the app port through the tunnel",
      30,
      () => curlCode(t, port, "/api/v1/health") === "200",
    );
    check(
      "a foreign Host is refused, even with the token",
      curlCode(t, port, "/api/v1/settings", { host: `evil.example:${port}`, cookie }) === "403",
    );
    check(
      "a foreign Host is refused on the token-free health route",
      curlCode(t, port, "/api/v1/health", { host: `evil.example:${port}` }) === "403",
    );
    check(
      "a request without the token is refused",
      curlCode(t, port, "/api/v1/settings") === "401",
    );
    check(
      "a wrong token is refused",
      curlCode(t, port, "/api/v1/settings", { cookie: "snapotter-desktop=wrong" }) === "401",
    );
    check(
      "the session exchange refuses a wrong token",
      curlCode(t, port, "/__desktop/session?t=wrong") === "403",
    );
    check(
      "the token works for a harness",
      curlCode(t, port, "/api/v1/settings", { cookie }) === "200",
    );
    check(
      "localhost is the window's other allowed spelling",
      curlCode(t, port, "/api/v1/settings", { host: `localhost:${port}`, cookie }) === "200",
    );
  } finally {
    tunnel.close();
  }
  if (LAN_PROBE_HOST) {
    const r = run(
      "ssh",
      [
        LAN_PROBE_HOST,
        `curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://${LAPTOP_LAN}:${port}/api/v1/health`,
      ],
      { timeoutMs: 30_000 },
    );
    check("nothing answers on the laptop's LAN address", r.out.endsWith("000"), r.out);
  }
}

/** Closes the window the way a user does and checks nothing is left running. */
async function quitWithClose(ctx) {
  const cfg = shellCfg();
  const ports = [cfg.port, cfg.pg_port, cfg.redis_port].filter(Boolean);
  const before = laptopState({ noWsl: true });
  note(
    `before quit: ${before.app_pids.length} app process(es), ${before.webview_processes} WebView2, ${before.boot_wsl_processes} boot.sh wsl.exe`,
  );
  await ctx?.close();
  const started = Date.now();
  const r = interactive("close-app.ps1", { timeout: 150 });
  note(`close-app.ps1: ${r.out.split("\n").at(-1)}`);
  check("quit by close: the app exited", r.code === 0, r.out.split("\n").at(-1));
  note(`the app exited ${Math.round((Date.now() - started) / 1000)} s after the close button`);
  const after = await waitFor(
    "the app's processes to go",
    15,
    () => {
      const s = laptopState({ noWsl: true });
      return s.app_pids.length + s.webview_processes + s.boot_wsl_processes === 0 ? s : null;
    },
    1000,
  ).catch(() => laptopState({ noWsl: true }));
  check(
    "quit by close: no process the app started is left",
    after.app_pids.length + after.webview_processes + after.boot_wsl_processes === 0,
    `app ${after.app_pids.length}, WebView2 ${after.webview_processes}, boot.sh ${after.boot_wsl_processes}`,
  );
  const full = laptopState({ ports });
  check(
    "quit by close: no runtime runs in the distro",
    full.running === false,
    String(full.launcher_status),
  );
  const log = runtimeLog();
  writeFileSync(path.join(EVIDENCE, `runtime-${PHASE}.log`), log);
  writeFileSync(path.join(EVIDENCE, `shell-${PHASE}.log`), shellLog());
  const exitLine =
    log
      .split("\n")
      .filter((l) => l.includes("boot: runtime exited"))
      .at(-1) ?? "";
  check(
    "quit by close: the runtime stopped cleanly",
    /boot: runtime exited with status 0\b/u.test(log),
    exitLine,
  );
  check("quit by close: Postgres shut down", log.includes("database system is shut down"));
  if (ports.length === 0) check("quit by close: shell.json names the app port", false);
  const listeners = full.listeners_windows ?? [];
  for (const l of listeners.filter((x) => !x.ours))
    note(`port ${l.port} has a listener that isn't the app's: ${l.owner} on ${l.address}`);
  for (const port of ports) {
    const ours = listeners.filter((l) => l.ours && l.port === String(port));
    check(
      `quit by close: port ${port} is free on Windows and in WSL`,
      ours.length === 0 && !(full.busy_wsl ?? []).includes(String(port)),
      `windows ${JSON.stringify(ours)} wsl ${JSON.stringify(full.busy_wsl)}`,
    );
  }
  check(
    "quit by close: the shell logged it",
    since(shellLog(), /runtime ready in/u).includes("quitting"),
  );
  cleanupTasks();
}

/** A close before any runtime started: only the shell's own processes to check. */
async function closeBeforeRuntime(ctx) {
  await ctx?.close();
  const r = interactive("close-app.ps1", { timeout: 150 });
  check("the close button quits the app", r.code === 0, r.out.split("\n").at(-1));
  const s = await waitFor(
    "the app's processes to go",
    15,
    () => {
      const st = laptopState({ noWsl: true });
      return st.app_pids.length + st.webview_processes + st.boot_wsl_processes === 0 ? st : null;
    },
    1000,
  ).catch(() => laptopState({ noWsl: true }));
  check(
    "closing quits with no process left",
    s.app_pids.length + s.webview_processes + s.boot_wsl_processes === 0,
    `app ${s.app_pids.length}, WebView2 ${s.webview_processes}, boot.sh ${s.boot_wsl_processes}`,
  );
  cleanupTasks();
}

async function install() {
  const r = interactive("install.ps1", { args: [SETUP], timeout: 300 });
  for (const line of r.out.split("\n")) if (line) note(line);
  check("the installer ran clean in session 1", r.code === 0);
  const s = laptopState({ marker: true, noWsl: true });
  check(
    "the program is installed per user",
    s.exe && s.uninstaller,
    `exe ${s.exe}, uninstaller ${s.uninstaller}`,
  );
  check("the Start menu shortcut exists", s.shortcut === true);
  check("the build is a fleet-test build", s.fleet_marker === true);
  check("installing doesn't start the app", s.app_running === false);
}

async function smoke() {
  const ctx = await attach();
  await setupCard(ctx.page);
  await shot(ctx.page, `${PHASE}-setup`);
  const ipc = await ipcProbe(ctx.page, "get_state");
  check(
    "the bundled setup page can call the shell (control for the runtime-origin check)",
    ipc === "allowed",
    ipc,
  );
  const s = laptopState();
  check("nothing downloads before Start", s.root_downloads === 0, String(s.root_downloads));
  check(
    "no distro is imported before Start",
    !(s.distros ?? []).includes("SnapOtter"),
    JSON.stringify(s.distros),
  );
  await closeBeforeRuntime(ctx);
}

async function first() {
  const t0 = new Date().toISOString();
  const ctx = await attach();
  const { page } = ctx;
  await setupCard(page);
  await shot(page, `${PHASE}-setup`);
  const bundledIpc = await ipcProbe(page, "get_state");
  check(
    "the bundled setup page can call the shell (control for the runtime-origin check)",
    bundledIpc === "allowed",
    bundledIpc,
  );
  const box = page.getByTestId("setup-analytics-checkbox");
  await box.focus();
  await page.keyboard.press("Space");
  check("the analytics box unticks from a real key", (await box.isChecked()) === false);
  await page.getByTestId("setup-start").focus();
  const setupAt = Date.now();
  await page.keyboard.press("Enter");
  await waitFor(
    "the download step",
    120,
    async () => {
      if ((await page.locator("[data-testid=setup-step-download][data-state=current]").count()) > 0)
        return true;
      // A fast local server can pass the download step between two polls.
      if (page.url().startsWith("http://127.0.0.1:")) return true;
      await failFast(page);
      return false;
    },
    250,
  );
  await shot(page, `${PHASE}-downloading`);
  const origin = await openApp(page);
  note(`first run: Start to the app page in ${Math.round((Date.now() - setupAt) / 1000)} s`);
  await shot(page, `${PHASE}-app`);
  saveState({ firstRunAt: t0 });
  const cfg = shellCfg();
  check("the window is on the saved port", origin === `http://127.0.0.1:${cfg.port}`, origin);
  check(
    "the shell saved the analytics choice",
    cfg.analytics_first_boot === false,
    String(cfg.analytics_first_boot),
  );
  check(
    "the shell saved the runtime it installed",
    cfg.installed_runtime === RV,
    String(cfg.installed_runtime),
  );

  const settings = await page.evaluate(async () => {
    const r = await fetch("/api/v1/settings");
    return { status: r.status, body: r.ok ? await r.json() : null };
  });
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
  const analytics = await page.evaluate(() =>
    fetch("/api/v1/config/analytics").then((r) => r.json()),
  );
  check("the web app sees analytics off", analytics.enabled === false, JSON.stringify(analytics));

  for (const command of ["get_state", "copy_diagnostics", "start_setup"]) {
    const ipc = await ipcProbe(page, command);
    check(
      `the runtime's page can't call the shell's ${command}`,
      ipc === "absent" || ipc.startsWith("denied"),
      ipc,
    );
  }

  const { port, token } = session();
  check("the session file names the window's port", port === cfg.port, `${port} vs ${cfg.port}`);
  if (!token) throw new Fatal("the session file has no token");
  await hostAndTokenChecks(port, token);

  // Image tool, downloaded with a real Enter key.
  await runTool(
    page,
    origin,
    "/image/compress",
    [path.join(FX, "image/valid/test-200x150.png")],
    "[data-testid=compress-submit]",
    120,
    compressTarget(page),
  );
  const image = await downloadResult(page, "key", "the compressed image", t0);
  check("the image result downloaded", image.bytes > 0, image.name);
  check("the copy here matches the laptop's (sha256)", sha(image.local) === image.sha256);
  const keptList = laptopState({ kept: true }).kept ?? [];
  const kept = keptList.find((k) => k.sha256 === image.sha256);
  check(
    "the download is the output the runtime kept",
    Boolean(kept),
    kept?.path ?? `${keptList.length} kept`,
  );
  if (kept) {
    const [jobId, ...rest] = kept.path.split("/");
    saveState({ jobId, name: rest.join("/"), sha: image.sha256, image: image.name });
  }

  // Two images: a batch, which downloads as one ZIP.
  await runTool(
    page,
    origin,
    "/image/compress",
    [path.join(FX, "image/valid/test-200x150.png"), path.join(FX, "image/valid/test-100x100.jpg")],
    "[data-testid=compress-submit]",
    180,
    compressTarget(page),
  );
  const zip = await downloadResult(page, "click", "the batch ZIP", t0, DOWNLOAD_ALL_ZIP);
  const entries = run("python3", [
    "-I",
    "-c",
    "import sys, zipfile; print(len(zipfile.ZipFile(sys.argv[1]).namelist()))",
    zip.local,
  ]).out;
  check(
    "the multi-file result is one ZIP with both files",
    zip.name.endsWith(".zip") && Number(entries) >= 2,
    `${zip.name} ${entries}`,
  );

  // PDF tool.
  await runTool(
    page,
    origin,
    "/pdf/merge-pdf",
    [path.join(FX, "document/formats/tiny.pdf"), path.join(FX, "document/valid/alt-2page.pdf")],
    "[data-testid=merge-pdf-submit]",
    180,
  );
  const pdf = await downloadResult(page, "click", "the merged PDF", t0);
  check("the PDF result is a PDF", magic(pdf.local, 5).toString() === "%PDF-", pdf.name);

  // Video tool.
  await runTool(
    page,
    origin,
    "/video/compress-video",
    [path.join(FX, "video/formats/tiny.mp4")],
    "[data-testid=compress-video-submit]",
    600,
  );
  const video = await downloadResult(page, "click", "the compressed video", t0);
  check(
    "the video result is an MP4",
    magic(video.local).subarray(4, 8).toString() === "ftyp",
    video.name,
  );
  await shot(page, `${PHASE}-after-tools`);
  noteJson("tools", { image, zip, pdf, video });

  check("the launch token stays out of the runtime log", !runtimeLog().includes(token));
  check("the launch token stays out of the shell log", !shellLog().includes(token));
  putText(NEEDLE_SCP, token);
  const argv = laptopState({ needleFile: NEEDLE_PS, noWsl: true }).needle_in_argv;
  ssh(`Remove-Item -Force ${NEEDLE_PS} -ErrorAction SilentlyContinue`);
  check("no process argument holds the token", argv === 0, String(argv));
  await quitWithClose(ctx);
}

async function relaunch() {
  const st = loadState();
  const ctx = await attach();
  const { page } = ctx;
  const origin = await openApp(page);
  await shot(page, `${PHASE}-app`);
  check(
    "a warm launch shows no setup",
    (await page.locator("[data-testid=setup-start]").count()) === 0,
  );
  const ready = shellLog().match(/runtime ready in (\d+) ms/gu);
  if (ready) note(`warm boot: ${ready.at(-1)}`);
  if (!st.jobId) {
    check("the first phase recorded a kept result", false, STATE);
    await quitWithClose(ctx);
    return;
  }
  const urlPath = `/api/v1/download/${st.jobId}/${encodeURIComponent(st.name)}`;
  const got = await page.evaluate(async (u) => {
    const r = await fetch(u);
    if (!r.ok) return `HTTP ${r.status}`;
    const h = await crypto.subtle.digest("SHA-256", await r.arrayBuffer());
    return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
  }, urlPath);
  check("the first run's result survives a relaunch (sha256)", got === st.sha, got);
  // The same server link twice: the second copy must not overwrite the first.
  const t0 = st.firstRunAt;
  // A real click on a visible link: WebView2 drops a second download a
  // script starts without a user gesture (measured in the W16 dry run).
  await page.evaluate((u) => {
    const a = document.createElement("a");
    a.id = "acceptance-link";
    a.href = u;
    a.download = "";
    a.textContent = "download the kept result";
    a.style.cssText =
      "position:fixed;top:8px;left:8px;z-index:2147483647;background:#fff;padding:8px";
    document.body.appendChild(a);
  }, urlPath);
  const clickLink = () => page.locator("#acceptance-link").click();
  let before = downloadsNow(t0);
  await clickLink();
  const once = await newDownload(t0, before, "the kept result");
  before = downloadsNow(t0);
  await clickLink();
  const twice = await newDownload(t0, before, "the kept result again");
  check(
    "a second download with the same name gets a new name",
    twice.name !== once.name && / \(\d+\)/u.test(twice.name),
    `${once.name} | ${twice.name}`,
  );
  check(
    "both copies are the kept result (sha256)",
    once.sha256 === st.sha && twice.sha256 === st.sha,
  );
  const firstCopy = (laptopState({ since: t0, noWsl: true }).downloads ?? []).find(
    (d) => d.name === st.image,
  );
  check("the first run's download is untouched (sha256)", firstCopy?.sha256 === st.sha, st.image);
  check(
    "the origin is still the saved port",
    origin === `http://127.0.0.1:${shellCfg().port}`,
    origin,
  );
  await quitWithClose(ctx);
}

async function crash() {
  const ctx = await attach();
  await openApp(ctx.page);
  check("the runtime runs before the crash", laptopState().running === true);
  await ctx.close();
  const started = Date.now();
  const r = interactive("crash-app.ps1", { timeout: 60 });
  check("the shell was killed", r.code === 0, r.out.split("\n").at(-1));
  const s = await waitFor(
    "the runtime to stop after the shell died",
    60,
    () => {
      const st = laptopState();
      return st.running === false && st.boot_wsl_processes === 0 ? st : null;
    },
    2000,
  ).catch(() => laptopState());
  note(`the runtime stopped ${Math.round((Date.now() - started) / 1000)} s after the kill`);
  check(
    "no boot.sh wsl.exe outlives the shell",
    s.boot_wsl_processes === 0,
    String(s.boot_wsl_processes),
  );
  check("the runtime stopped on its own", s.running === false, String(s.launcher_status));
  const tail = laptopState({ distroLog: 80 }).distro_log ?? [];
  writeFileSync(path.join(EVIDENCE, "distro-runtime-after-crash.log"), `${tail.join("\n")}\n`);
  check(
    "Postgres shut down after the crash",
    tail.some((l) => l.includes("database system is shut down")),
  );
  check("no WebView2 process is left", s.webview_processes === 0, String(s.webview_processes));
  cleanupTasks();
}

async function hold() {
  const ctx = await attach();
  await openApp(ctx.page);
  await shot(ctx.page, `${PHASE}-app`);
  check(
    "a warm launch shows no setup",
    (await ctx.page.locator("[data-testid=setup-start]").count()) === 0,
  );
  const { port, token } = session();
  check("the session file names the port and token", Boolean(port && token), String(port));
  // Only the DevTools connection goes; the app keeps running for the caller.
  await ctx.close();
  check("the app is still running", laptopState({ noWsl: true }).app_running === true);
}

async function quit() {
  await quitWithClose(null);
}

/** Closes an app left running by one updater sub-case and waits for cleanup. */
async function closeUpdaterApp(name) {
  const r = interactive("close-app.ps1", { timeout: 150 });
  note(`${name}: close-app.ps1: ${r.out.split("\n").at(-1)}`);
  check(`${name}: the app closed cleanly`, r.code === 0, r.out.split("\n").at(-1));
  const gone = await waitFor(
    `${name}: the app's processes to exit`,
    30,
    () => {
      const s = laptopState({ noWsl: true });
      return s.app_pids.length + s.webview_processes + s.boot_wsl_processes === 0 ? s : null;
    },
    1000,
  ).catch(() => laptopState({ noWsl: true }));
  check(
    `${name}: no app process remains`,
    gone.app_pids.length + gone.webview_processes + gone.boot_wsl_processes === 0,
    `app ${gone.app_pids.length}, WebView2 ${gone.webview_processes}, boot.sh ${gone.boot_wsl_processes}`,
  );
  const stopped = await waitFor(
    `${name}: the runtime to stop`,
    60,
    () => {
      const s = laptopState();
      // A fresh install with no distro has no `running` field at all.
      return s.running !== true ? s : null;
    },
    2000,
  ).catch(() => laptopState());
  check(
    `${name}: the runtime is not running`,
    stopped.running !== true,
    stopped.launcher_status ?? "no runtime distro",
  );
  cleanupTasks();
}

/**
 * Waits for the update card to be on `kind`, then presses its main button.
 * The card's parts live in an open shadow root, so Playwright reaches them.
 */
async function pressUpdateCard(page, kind, seconds = 60) {
  const button = page.locator(`#snapotter-update[data-kind="${kind}"] [data-action="primary"]`);
  await button.waitFor({ timeout: seconds * 1000 });
  const label = await button.innerText();
  await shot(page, `updater-${kind}`);
  await button.click();
  return label;
}

/**
 * Signed updater flow on the installed fleet-test build: a lower latest.json
 * is ignored, a byte-changed installer fails signature verification, and a
 * valid next-version installer installs and relaunches the app. The fixture
 * server lives on the laptop's loopback because the app reads the endpoint
 * there; a fresh throwaway key goes in SNAPOTTER_TEST_UPDATE_PUBKEY.
 */
async function updater() {
  const initial = laptopState({ marker: true, noWsl: true });
  if (!initial.exe || !initial.fleet_marker) {
    console.log("SKIP updater: the installed build has no fleet-test marker");
    return;
  }
  if (initial.app_running) throw new Fatal("the app is still running before the updater phase");
  if (!initial.exe_version) throw new Fatal("the installed exe reports no version");
  const current = initial.exe_version;
  const next = nextVersion(current);
  const lower = downgradeVersion(current);
  note(`updater: installed ${current}, next ${next}, lower ${lower}`);

  let nextOnLaptop = remoteExeVersion(UPDATE_SETUP);
  if (nextOnLaptop !== next) {
    note(`updater: building the ${next} fleet-test installer as ${UPDATE_LABEL}`);
    const built = run("bash", [FLEET, "build", UPDATE_LABEL, "--fleet", "--version", next], {
      timeoutMs: 30 * 60 * 1000,
    });
    writeFileSync(path.join(EVIDENCE, "updater-build.log"), `${built.out}\n`);
    check(
      `updater: the ${next} fleet-test installer built`,
      built.code === 0,
      built.out.split("\n").filter(Boolean).at(-1) ?? "",
    );
    if (built.code !== 0) {
      throw new Fatal(`windows-fleet.sh build failed: ${built.out.slice(-400)}`);
    }
    nextOnLaptop = remoteExeVersion(UPDATE_SETUP);
    check(
      `updater: the built installer reports ${next}`,
      nextOnLaptop === next,
      String(nextOnLaptop),
    );
  } else {
    note(`updater: reusing the ${next} installer at ${UPDATE_LABEL}`);
  }

  const localRoot = path.join(EVIDENCE, "updater-fixture");
  rmSync(localRoot, { recursive: true, force: true });
  mkdirSync(localRoot, { recursive: true });
  const installerLocal = path.join(localRoot, "next-installer.exe");
  if (!fetchFile(`${BASE_SCP}/${UPDATE_LABEL}/SnapOtter-setup.exe`, installerLocal)) {
    throw new Fatal(`could not fetch the ${next} installer from ${UPDATE_LABEL}`);
  }
  const fixture = buildUpdateFixture({
    repo: REPO,
    dir: path.join(localRoot, "fixture"),
    installer: installerLocal,
    currentVersion: current,
    port: UPDATE_PORT,
  });
  check("updater: fixture next version matches the installer", fixture.nextVersion === next);
  check("updater: fixture has a throwaway public key", fixture.publicKey.length > 0);

  ssh(`Remove-Item -Recurse -Force ${FIXTURE_PS} -ErrorAction SilentlyContinue`);
  const copied = run("scp", [
    "-q",
    "-r",
    path.join(localRoot, "fixture"),
    `${HOST}:${FIXTURE_SCP}`,
  ]);
  check("updater: the fixture copied to the laptop", copied.code === 0, copied.out);
  if (copied.code !== 0) throw new Fatal(`scp fixture failed: ${copied.out}`);

  const served = interactive("serve-update.ps1", {
    noWait: true,
    timeout: 60,
    args: [String(UPDATE_PORT), FIXTURE_PS],
  });
  check(
    "updater: the fixture server started",
    served.code === 0,
    served.out.split("\n").at(-1) ?? "",
  );
  if (served.code !== 0) throw new Fatal(`fixture server failed: ${served.out}`);

  const requests = () => remoteText(`${FIXTURE_SCP}/requests.log`);
  const updateEnv = (endpoint) => ({
    SNAPOTTER_TEST_UPDATE_ENDPOINT: endpoint,
    SNAPOTTER_TEST_UPDATE_PUBKEY: fixture.publicKey,
  });
  try {
    const servedPid = await waitFor(
      "the fixture server to listen",
      20,
      () => remoteText(`${FIXTURE_SCP}/server.pid`).trim() || null,
      500,
    );
    note(`updater: fixture server pid ${servedPid}`);
    let beforeReq = requests();
    let beforeLog = shellLog();
    launch(updateEnv(fixture.endpoints.downgrade));
    const downLog = await waitForNewLog(
      "the downgrade check",
      110,
      (log) => log.includes("updates: up to date"),
      beforeLog,
    );
    check("downgrade: the app reports up to date", downLog.includes("updates: up to date"));
    check("downgrade: no update was offered", !/updates: .* is available/u.test(downLog));
    const downReq = appended(beforeReq, requests());
    check(
      "downgrade: the app fetched the lower latest.json",
      downReq.includes("GET /downgrade/latest.json 200"),
      downReq.trim(),
    );
    check(
      "downgrade: the app never fetched the lower installer",
      !downReq.includes(`/downgrade/${fixture.files.downgrade}`),
      downReq.trim(),
    );
    const downState = laptopState({ marker: true, noWsl: true });
    check(
      "downgrade: installed version stayed the same",
      downState.exe_version === current,
      `${downState.exe_version} vs ${current}`,
    );
    await closeUpdaterApp("downgrade");

    beforeReq = requests();
    beforeLog = shellLog();
    launch(updateEnv(fixture.endpoints.tamper));
    const tamperLog = await waitForNewLog(
      "the tampered update offer",
      110,
      (log) => log.includes(`updates: ${next} is available`),
      beforeLog,
    );
    check(
      "tampered: the next version was offered",
      tamperLog.includes(`updates: ${next} is available`),
    );
    const tampered = await attachRunning();
    const tamperLabel = await pressUpdateCard(tampered.page, "offered");
    check("tampered: the card names the next version", tamperLabel.includes(next), tamperLabel);
    const failedLog = await waitForNewLog(
      "the tampered installer to fail verification",
      90,
      (log) => /updates: download failed: .*signature/iu.test(log),
      beforeLog,
    );
    check(
      "tampered: download failed signature verification",
      /signature verification failed/iu.test(failedLog),
      failedLog
        .split("\n")
        .filter((l) => l.includes("updates:"))
        .at(-1) ?? "",
    );
    const failedCard = tampered.page.locator('#snapotter-update[data-kind="failed"]');
    const retry = failedCard.locator('[data-action="primary"]');
    await retry.waitFor({ timeout: 30_000 });
    check("tampered: the card offers another try", await retry.isEnabled());
    await shot(tampered.page, "updater-failed");
    await failedCard.locator('[data-action="later"]').click();
    await failedCard.waitFor({ state: "detached", timeout: 30_000 });
    check("tampered: Later puts the card away", (await failedCard.count()) === 0);
    await tampered.close();
    const tamperReq = appended(beforeReq, requests());
    check(
      "tampered: the app fetched the tampered latest.json",
      tamperReq.includes("GET /tamper/latest.json 200"),
      tamperReq.trim(),
    );
    check(
      "tampered: the app fetched the tampered installer",
      tamperReq.includes(`GET /tamper/${fixture.files.next} 200`),
      tamperReq.trim(),
    );
    const tamperState = laptopState({ marker: true, noWsl: true });
    check(
      "tampered: installed version stayed the same",
      tamperState.exe_version === current,
      `${tamperState.exe_version} vs ${current}`,
    );
    check("tampered: the app is still running", tamperState.app_running === true);
    await closeUpdaterApp("tampered");

    beforeReq = requests();
    beforeLog = shellLog();
    launch(updateEnv(fixture.endpoints.good));
    const goodLog = await waitForNewLog(
      "the valid update offer",
      110,
      (log) => log.includes(`updates: ${next} is available`),
      beforeLog,
    );
    check(
      "accept: the next version was offered",
      goodLog.includes(`updates: ${next} is available`),
    );
    const oldPids = laptopState({ noWsl: true }).app_pids;
    const accept = await attachRunning();
    await pressUpdateCard(accept.page, "offered");
    const restart = await pressUpdateCard(accept.page, "ready", 180);
    check("accept: the finished download asks for the restart", /restart/iu.test(restart), restart);
    // The runtime can still be starting, and then the restart is confirmed.
    const busy = interactive("click-update-dialog.ps1", {
      args: ["SnapOtter is still working", "Restart Anyway"],
      timeout: 60,
    });
    note(`accept: busy question: ${busy.out.split("\n").at(-1)}`);
    await accept.close();
    const updated = await waitFor(
      `the app to relaunch at ${next}`,
      240,
      () => {
        const s = laptopState({ marker: true, noWsl: true });
        if (!s.app_running || s.exe_version !== next) return null;
        if (s.app_pids.some((pid) => oldPids.includes(pid))) return null;
        return s;
      },
      2000,
    );
    check(
      "accept: the installed exe changed version",
      updated.exe_version === next,
      updated.exe_version,
    );
    check(
      "accept: the app relaunched",
      updated.app_running === true && updated.app_pids.some((pid) => !oldPids.includes(pid)),
    );
    const goodReq = appended(beforeReq, requests());
    check(
      "accept: the app fetched the good latest.json",
      goodReq.includes("GET /good/latest.json 200"),
      goodReq.trim(),
    );
    check(
      "accept: the app downloaded the good installer",
      goodReq.includes(`GET /good/${fixture.files.next} 200`),
      goodReq.trim(),
    );
    const previousLog = await waitFor(
      "the installer log",
      60,
      () => {
        const old = remoteText(`${APPDATA_SCP}/logs/shell.log.1`);
        return old.includes(`updates: downloaded and verified ${next}`) ? old : null;
      },
      1000,
    );
    check(
      "accept: the installer verified before running",
      previousLog.includes(`updates: downloaded and verified ${next}`),
    );
    check(
      "accept: the shell started installing",
      previousLog.includes("stopping the runtime to install an update"),
      previousLog
        .split("\n")
        .filter((l) => l.includes("updates:"))
        .at(-1) ?? "",
    );
    const relaunchedLog = await waitFor(
      "the relaunched shell log",
      60,
      () => {
        const log = shellLog();
        return /updates: \d+ keys, Install, automatic checks on/u.test(log) ? log : null;
      },
      1000,
    );
    check(
      "accept: the relaunched shell started its updater",
      /updates: \d+ keys, Install, automatic checks on/u.test(relaunchedLog),
    );
    writeFileSync(path.join(EVIDENCE, "updater-good.log"), previousLog);
    writeFileSync(path.join(EVIDENCE, "updater-relaunched.log"), relaunchedLog);
    await closeUpdaterApp("accept");
    const finalState = laptopState({ marker: true, noWsl: true });
    check(
      "accept: the updated version survived the restart",
      finalState.exe_version === next,
      String(finalState.exe_version),
    );
  } finally {
    const stopped = ssh(
      `powershell -NoProfile -ExecutionPolicy Bypass -File ${BASE_PS}\\scripts\\stop-update-server.ps1 -Root ${FIXTURE_PS}`,
      60_000,
    );
    note(`updater: fixture server ${stopped.out.split("\n").at(-1)}`);
    cleanupTasks();
  }
  noteJson("updater", { current, next, lower, label: UPDATE_LABEL, endpointBase: fixture.base });
}

async function uninstallKeep() {
  const r = interactive("uninstall-silent.ps1", { timeout: 300 });
  note(r.out.split("\n").at(-1));
  check("the silent uninstaller finished", r.code === 0);
  const s = laptopState();
  check("the program is gone", s.exe === false);
  check("the Start menu shortcut is gone", s.shortcut === false);
  check("the distro is kept", (s.distros ?? []).includes("SnapOtter"), JSON.stringify(s.distros));
  check("its VHDX is kept", s.vhdx === true);
  check("shell.json is kept", s.shell_json === true);
}

async function uninstallDelete() {
  // Marker files the app and telemetry queue write under the data root; the
  // uninstaller must remove them or RMDir fails and leaves the root behind.
  putText(`${APPDATA_SCP}/pending-telemetry.json`, "[]\n");
  putText(`${APPDATA_SCP}/pending-update`, "test\n");
  const shotPs = `${BASE_PS}\\shot-uninstall.png`;
  const r = interactive("uninstall-ui.ps1", { args: ["delete", shotPs], timeout: 300 });
  for (const line of r.out.split("\n")) if (line) note(line);
  check("the uninstaller's UI ran to the end with the box ticked", r.code === 0);
  fetchFile(`${BASE_SCP}/shot-uninstall.png`, path.join(EVIDENCE, `${PHASE}-dialog.png`));
  const s = await waitFor(
    "the uninstaller to finish removing",
    120,
    () => {
      const st = laptopState();
      return st.exe === false && st.vhdx === false ? st : null;
    },
    2000,
  ).catch(() => laptopState());
  check("the program is gone", s.exe === false);
  check("the distro is gone", !(s.distros ?? []).includes("SnapOtter"), JSON.stringify(s.distros));
  check("the data folder is gone", s.vhdx === false && s.shell_json === false);
  check(
    "the data root, pending telemetry and update marker are gone",
    s.root_exists === false && (s.root_children ?? []).length === 0,
    `root_exists ${s.root_exists}: ${JSON.stringify(s.root_children ?? [])}`,
  );
  check("the WebView2 data is gone", s.webview_data === false);
  const w = ssh(
    `powershell -NoProfile -ExecutionPolicy Bypass -File ${BASE_PS}\\scripts\\check-wsl-untouched.ps1; exit $LASTEXITCODE`,
  );
  check("the laptop's own distros are as before", w.code === 0, w.out.split("\n").at(-1));
}

const phases = {
  install,
  smoke,
  first,
  relaunch,
  crash,
  hold,
  quit,
  updater,
  "uninstall-keep": uninstallKeep,
  "uninstall-delete": uninstallDelete,
};
if (!phases[PHASE]) {
  console.log(`unknown phase ${PHASE}; one of ${Object.keys(phases).join(", ")}`);
  process.exit(2);
}
console.log(`phase ${PHASE}: RV=${RV} LABEL=${LABEL} evidence ${EVIDENCE}`);
shipScripts();
try {
  await phases[PHASE]();
} catch (error) {
  check("the phase ran to the end", false, error.message);
  const r = interactive("screenshot.ps1", { args: [`${BASE_PS}\\shot-failure.png`], timeout: 60 });
  if (r.code === 0)
    fetchFile(`${BASE_SCP}/shot-failure.png`, path.join(EVIDENCE, `${PHASE}-failure-desktop.png`));
  // Leave nothing running for the next phase, unless someone wants to look.
  if (!E.KEEP_APP && laptopState({ noWsl: true }).app_running) {
    const c = interactive("close-app.ps1", { timeout: 150 });
    note(`closed the app after the failure: ${c.out.split("\n").at(-1)}`);
  }
  cleanupTasks();
}
if (existsSync(DOWNLOADS) && readdirSync(DOWNLOADS).length) {
  const sums = readdirSync(DOWNLOADS).map((f) => `${sha(path.join(DOWNLOADS, f))}  ${f}`);
  writeFileSync(path.join(EVIDENCE, "downloads.sha256"), `${sums.join("\n")}\n`);
}
console.log(`${PHASE}: ${failed === 0 ? "ALL PASSED" : `${failed} FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
