#!/usr/bin/env node
// AppImage self-update acceptance, run by run-acceptance.sh as phase `updater`
// after `first`, so the runtime and its data are already installed. A
// fleet-test AppImage at the old version updates to UPDATE_APP, the same
// build at the next patch version, from a local server and a throwaway key.
//
// WebDriver can't follow the app through its restart, so this drives the app
// from outside: shell.log, the session file, HTTP, and xdotool for the update
// card and the two native dialogs: a failed install, and a restart asked for
// while a job runs. Every case waits for the real automatic check, 60 s after
// launch. The long job is made from a clip ffmpeg generates.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { APPIMAGE_TARGET, buildUpdateFixture } from "../windows/update-fixture.mjs";
import { waitFor } from "./wd.mjs";

const {
  APP,
  UPDATE_APP,
  UPDATE_FROM = "2.4.0",
  RUN,
  REPO,
  DATA_ROOT,
  EVIDENCE,
  SNAPOTTER_TEST_SESSION_FILE: SESSION_FILE,
} = process.env;
const UID = String(process.getuid());
const DIR = join(RUN, "update");
const HOME_DIR = join(DIR, "install");
const INSTALLED = join(HOME_DIR, "SnapOtter.AppImage");
let failed = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} updater: ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed += 1;
}
const shOk = (cmd, args) => {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const appPids = () => shOk("pgrep", ["-u", UID, "-x", "snapotter"]).split("\n").filter(Boolean);
const LOG = join(DATA_ROOT, "logs/shell.log");
const logSize = () => (existsSync(LOG) ? statSync(LOG).size : 0);
/** shell.log from `offset` on, or all of it when the app rotated it since. */
function logSince(offset) {
  if (!existsSync(LOG)) return "";
  const bytes = readFileSync(LOG);
  return (bytes.length >= offset ? bytes.subarray(offset) : bytes).toString("utf8");
}

async function api(path, init = {}) {
  const { port, token } = JSON.parse(readFileSync(SESSION_FILE, "utf8"));
  return fetch(`http://127.0.0.1:${port}${path}`, {
    ...init,
    headers: { cookie: `snapotter-desktop=${token}` },
    signal: AbortSignal.timeout(60_000),
  });
}
/** What must survive an update: the instance, a setting, and a kept result. */
async function state() {
  const { settings } = await (await api("/api/v1/settings")).json();
  const kept = JSON.parse(readFileSync(join(RUN, "state.json"), "utf8"));
  const res = await api(`/api/v1/download/${kept.jobId}/${encodeURIComponent(kept.name)}`);
  const result = createHash("sha256")
    .update(Buffer.from(await res.arrayBuffer()))
    .digest("hex");
  return JSON.stringify({
    instance: settings.instance_id,
    analytics: settings.analyticsEnabled,
    result: res.ok ? result : `HTTP ${res.status}`,
  });
}

function launch() {
  rmSync(SESSION_FILE, { force: true });
  const child = spawn(INSTALLED, [], { detached: true, stdio: "ignore" });
  child.unref();
  return ready("the runtime");
}
const ready = (what) =>
  waitFor(
    what,
    async () => existsSync(SESSION_FILE) && (await api("/api/v1/settings")).ok,
    180_000,
  );

async function quit() {
  for (const p of appPids()) shOk("kill", ["-TERM", p]);
  await waitFor("the app to exit", () => appPids().length === 0, 60_000);
}

function dialog(title) {
  return shOk("xdotool", ["search", "--onlyvisible", "--name", `^${title}$`]).split("\n")[0];
}
/** Clicks a native dialog's button, `across` of the way along its bottom edge. */
async function clickDialog(title, across, shot) {
  const id = await waitFor(`the "${title}" dialog`, () => dialog(title), 30_000);
  // The dialog is mapped before GTK has laid its buttons out.
  const box = await waitFor("the dialog's size", () => geometry(id), 10_000);
  shOk("import", ["-window", "root", join(EVIDENCE, `updater-${shot}.png`)]);
  await waitFor(
    `the "${title}" dialog to close`,
    () => {
      if (dialog(title) !== id) return true;
      const x = box.X + Math.round(box.WIDTH * across);
      const y = box.Y + box.HEIGHT - 18;
      shOk("xdotool", ["mousemove", "--sync", String(x), String(y), "click", "1"]);
      return false;
    },
    15_000,
    1000,
  );
}
function geometry(id) {
  const out = shOk("xdotool", ["getwindowgeometry", "--shell", id]);
  const box = Object.fromEntries(
    out.split("\n").map((l) => [l.split("=")[0], Number(l.split("=")[1])]),
  );
  return box.HEIGHT > 50 ? box : null;
}

/**
 * The update card's primary button, found by its fill colour in the strip along
 * the bottom of the window: the card is part of the page, not a window.
 */
function cardButton() {
  const win = shOk("xdotool", ["search", "--onlyvisible", "--class", "snapotter"]).split("\n")[0];
  const box = win && geometry(win);
  if (!box) return null;
  const top = box.Y + box.HEIGHT - 90;
  const found = shOk("sh", [
    "-c",
    `import -window root -crop ${box.WIDTH}x90+${box.X}+${top} +repage png:- | convert - -fill black +opaque '#e07832' -trim -format '%w %h %X %Y' info:`,
  ]);
  const [w, h, x, y] = found.split(" ").map(Number);
  // The progress bar shares the colour, but is only a few pixels tall.
  return w > 40 && w < 300 && h > 18 ? { x: box.X + x + Math.round(w / 2), y: top + y + 5 } : null;
}
/** Presses the card's primary button once, when the card has stopped moving. */
async function pressCard(what, shot) {
  let last = "";
  const at = await waitFor(
    `the ${what} card`,
    () => {
      const now = cardButton();
      const settled = now && JSON.stringify(now) === last;
      last = JSON.stringify(now);
      return settled ? now : null;
    },
    30_000,
    500,
  );
  shOk("import", ["-window", "root", join(EVIDENCE, `updater-${shot}.png`)]);
  shOk("xdotool", ["mousemove", "--sync", String(at.x), String(at.y), "click", "1"]);
}

/** Serves the fixture; /broken/ is good/ with the download cut halfway. */
function serve(dir, port, hits) {
  const server = createServer((req, res) => {
    hits.push(req.url);
    const cut = req.url.startsWith("/broken/") && !req.url.endsWith("latest.json");
    const file = join(dir, req.url.replace("/broken/", "/good/"));
    if (!existsSync(file)) return res.writeHead(404).end();
    if (req.url === "/broken/latest.json") {
      return res.end(readFileSync(file, "utf8").replaceAll("/good/", "/broken/"));
    }
    const { size } = statSync(file);
    res.writeHead(200, { "content-length": size });
    if (!cut) return createReadStream(file).pipe(res);
    const half = createReadStream(file, { end: Math.floor(size / 2) });
    half.on("end", () => res.destroy());
    half.pipe(res, { end: false });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

/** Launches the old version against `endpoint` and waits for a log line that settles the check. */
async function checkAgainst(endpoint, pubkey, settled) {
  process.env.SNAPOTTER_TEST_UPDATE_ENDPOINT = endpoint;
  process.env.SNAPOTTER_TEST_UPDATE_PUBKEY = pubkey;
  const from = logSize();
  await launch();
  const line = await waitFor("the update check", () => logSince(from).match(settled)?.[0], 120_000);
  return { from, line };
}
const OFFERED = /updates: \S+ is available[^\n]*/u;
const waitLog = (from, what, pattern) =>
  waitFor(what, () => logSince(from).match(pattern)?.[0], 180_000);

async function downloadFromCard(from, shot) {
  await pressCard("offer", `${shot}-offer`);
  const line = await waitLog(
    from,
    "the download",
    /updates: (download failed|downloaded and verified)[^\n]*/u,
  );
  check(`${shot}: the update downloads`, line.includes("verified"), line);
}

/** A video conversion that runs far longer than the case that needs it. */
async function startLongJob() {
  const clip = join(DIR, "long.mp4");
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30:duration=180"],
    ...["-c:v", "libx264", "-preset", "ultrafast", clip],
  ]);
  const body = new FormData();
  body.append("file", new File([readFileSync(clip)], "long.mp4"));
  body.append("settings", JSON.stringify({ format: "webm", quality: "high" }));
  const res = await api("/api/v1/tools/video/convert-video", { method: "POST", body });
  const { jobId } = await res.json();
  if (!jobId) throw new Error(`the long job didn't start: HTTP ${res.status}`);
  return jobId;
}
const jobStatus = async (id) => (await (await api(`/api/v1/jobs/${id}`)).json()).status;
const OVER = ["completed", "failed", "canceled", "cancelled"];

/** Restart pressed while a job runs: the app asks, and Later keeps everything as it is. */
async function busyRestart(from) {
  const pids = appPids().join();
  const id = await startLongJob();
  await pressCard("restart", "busy-ready");
  // Restart Anyway is on the left, Later on the right.
  await clickDialog("SnapOtter is still working", 0.75, "busy-asks");
  const line = await waitLog(
    from,
    "the answer",
    /updates: (restart put off|installed|install)[^\n]*/u,
  );
  check("busy: Later puts the restart off", line.includes("put off"), line);
  check("busy: the app kept running", appPids().join() === pids);
  const status = await jobStatus(id);
  check("busy: the job is still going", !OVER.includes(status), status);
  await api(`/api/v1/jobs/${id}/cancel`, { method: "POST" });
  await waitFor("the job to stop", async () => OVER.includes(await jobStatus(id)), 60_000);
}

/** The old version still runs, unchanged, with its data. */
async function oldStillWorks(name, oldSha, before, pids) {
  check(`${name}: the installed AppImage is unchanged`, sha(INSTALLED) === oldSha);
  check(`${name}: the app kept running`, appPids().join() === pids.join());
  const now = await state().catch((e) => e.message);
  check(`${name}: the data is all there`, now === before, now === before ? "" : now);
}

async function main() {
  if (!UPDATE_APP || !existsSync(UPDATE_APP)) throw new Error("UPDATE_APP names no AppImage");
  if (!existsSync(join(RUN, "state.json"))) throw new Error("run phase `first` before `updater`");
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(HOME_DIR, { recursive: true });
  copyFileSync(APP, INSTALLED);
  chmodSync(INSTALLED, 0o755);
  const oldSha = sha(INSTALLED);
  const port = 18499;
  const fixture = buildUpdateFixture({
    repo: REPO,
    dir: join(DIR, "fixture"),
    installer: UPDATE_APP,
    currentVersion: UPDATE_FROM,
    port,
    target: APPIMAGE_TARGET,
  });
  const next = fixture.nextVersion;
  const hits = [];
  const server = await serve(fixture.dir, port, hits);
  const key = fixture.publicKey;
  try {
    let run = await checkAgainst(
      fixture.endpoints.downgrade,
      key,
      /updates: (up to date|\S+ is available|check failed)[^\n]*/u,
    );
    const before = await state();
    check("an older version isn't offered", run.line === "updates: up to date", run.line);
    await quit();

    // The signer the app doesn't trust: no key in the app matches.
    const stranger = buildUpdateFixture({
      repo: REPO,
      dir: join(DIR, "stranger"),
      installer: APP,
      currentVersion: UPDATE_FROM,
      port,
      target: APPIMAGE_TARGET,
    }).publicKey;
    run = await checkAgainst(
      fixture.endpoints.good,
      stranger,
      /updates: (\S+ is available|check failed)[^\n]*/u,
    );
    check("an unknown signer is refused before any offer", /unknown key/u.test(run.line), run.line);
    await oldStillWorks("unknown signer", oldSha, before, appPids());
    await quit();

    for (const [name, endpoint, why] of [
      ["tampered download", fixture.endpoints.tamper, /signature/iu],
      ["interrupted download", `${fixture.base}/broken/latest.json`, /./u],
    ]) {
      run = await checkAgainst(endpoint, key, OFFERED);
      const pids = appPids();
      await pressCard("offer", `${name.split(" ")[0]}-offer`);
      const line = await waitLog(
        run.from,
        name,
        /updates: (download failed|downloaded and verified)[^\n]*/u,
      );
      check(`${name}: refused`, line.includes("download failed") && why.test(line), line);
      check(
        `${name}: the card offers another try`,
        !!(await waitFor("the failure card", cardButton, 30_000)),
      );
      shOk("import", [
        "-window",
        "root",
        join(EVIDENCE, `updater-${name.split(" ")[0]}-refused.png`),
      ]);
      await oldStillWorks(name, oldSha, before, pids);
      await quit();
    }

    // A folder the user can't write, such as an AppImage an admin put in /opt.
    chmodSync(HOME_DIR, 0o555);
    run = await checkAgainst(fixture.endpoints.good, key, OFFERED);
    let old = appPids().join();
    await downloadFromCard(run.from, "readonly");
    await pressCard("restart", "readonly-ready");
    const readonly = await waitLog(
      run.from,
      "the read-only install",
      /updates: (install failed|installed)[^\n]*/u,
    );
    check("read-only folder: the install fails", readonly.includes("install failed"), readonly);
    rmSync(SESSION_FILE, { force: true });
    await clickDialog("The update didn't install", 0.5, "readonly-refused");
    await ready("the old version to come back");
    check("read-only folder: the app restarted itself", appPids().join() !== old);
    await oldStillWorks("read-only folder", oldSha, before, appPids());
    await quit();
    chmodSync(HOME_DIR, 0o755);

    run = await checkAgainst(fixture.endpoints.good, key, OFFERED);
    old = appPids().join();
    await downloadFromCard(run.from, "good");
    await busyRestart(run.from);
    rmSync(SESSION_FILE, { force: true });
    const started = Date.now();
    await pressCard("restart", "good-ready");
    const good = await waitLog(
      run.from,
      "the install",
      /updates: (install failed|installed)[^\n]*/u,
    );
    check("the update installs", good === `updates: installed ${next}, restarting`, good);
    await ready("the new version");
    console.log(`note updater: click to the new version ready in ${Date.now() - started} ms`);
    check("the AppImage file is the new version", sha(INSTALLED) === sha(UPDATE_APP));
    check("it stayed executable", (statSync(INSTALLED).mode & 0o111) !== 0);
    check("the app restarted by itself, once", appPids().length === 1 && appPids().join() !== old);
    const after = await state().catch((e) => e.message);
    check("the data and settings survive the update", after === before, after);
    const settled = await waitFor(
      "the new version's own check",
      () =>
        logSince(run.from)
          .split("restarting")
          .at(-1)
          .match(/updates: (up to date|\S+ is available)[^\n]*/u)?.[0],
      120_000,
    );
    check("the new version is up to date", settled === "updates: up to date", settled);
    await quit();
    check(
      "quit leaves no runtime behind",
      shOk("pgrep", ["-u", UID, "-f", "desktop-linux-init"]) === "",
    );
  } finally {
    if (existsSync(HOME_DIR)) chmodSync(HOME_DIR, 0o755);
    server.close();
  }
}

try {
  await main();
} catch (e) {
  check("the phase ran to the end", false, e.message);
  shOk("import", ["-window", "root", join(EVIDENCE, "updater-failure.png")]);
  for (const p of appPids()) shOk("kill", ["-TERM", p]);
}
console.log(`updater: ${failed === 0 ? "ALL PASSED" : `${failed} FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
