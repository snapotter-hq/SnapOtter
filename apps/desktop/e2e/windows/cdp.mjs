// Helpers for driving the SnapOtter window on the windows fleet laptop from
// this Mac (Plan 5 W16). A fleet-test build started with
// SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT serves the Chrome DevTools Protocol from
// WebView2 on the laptop's 127.0.0.1; an ssh tunnel brings it here and
// Playwright attaches with connectOverCDP. CDP input events are trusted input
// inside the page, the same path a real click or key press takes.
//
// Everything outside the page goes over ssh: the session-1 scripts through
// windows-fleet.sh interactive, state through ps/state.ps1, files with scp.
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "../../../..");
export const HOST = process.env.WINDOWS_HOST ?? "windows";
/** The laptop user's profile, as scp and PowerShell paths. */
export const HOME_SCP = process.env.LAPTOP_HOME ?? "C:/Users/user";
export const HOME_PS = HOME_SCP.replaceAll("/", "\\");
export const BASE_PS = `${HOME_PS}\\snapotter-desktop`;
export const BASE_SCP = `${HOME_SCP}/snapotter-desktop`;
export const APPDATA_SCP = `${HOME_SCP}/AppData/Local/SnapOtter`;
export const SESSION_PS = `${BASE_PS}\\session.json`;
export const REMOTE_CDP_PORT = Number(process.env.REMOTE_CDP_PORT ?? 9222);
export const EVIDENCE = path.resolve(process.env.EVIDENCE ?? path.join(tmpdir(), "plan5-evidence"));
mkdirSync(EVIDENCE, { recursive: true });
const FLEET = path.join(REPO, "apps/desktop/scripts/windows-fleet.sh");
const PS = path.join(HERE, "ps");

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Thrown from a waitFor callback to stop waiting at once (a failure card showed). */
export class Fatal extends Error {}

/** Polls `fn` until it returns something truthy, up to `seconds`. */
export async function waitFor(what, seconds, fn, everyMs = 1000) {
  const deadline = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      if (error instanceof Fatal) throw error;
      last = error;
    }
    await pause(everyMs);
  }
  throw new Error(
    `timed out after ${seconds} s waiting for ${what}${last ? `: ${last.message}` : ""}`,
  );
}

// The laptop's ssh prints a post-quantum key exchange warning on stderr.
const SSH_NOISE =
  /post-quantum key exchange|store now, decrypt later|may need to be upgraded|openssh\.com\/pq\.html/;
const quiet = (text) =>
  text
    .split("\n")
    .filter((l) => !SSH_NOISE.test(l))
    .join("\n");

/** Runs a command; returns { code, out } and never throws. */
export function run(cmd, args, { timeoutMs = 600_000, input } = {}) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { code: 0, out: quiet(out).replaceAll("\r", "").trim() };
  } catch (error) {
    const out = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    return { code: error.status ?? 1, out: quiet(out).replaceAll("\r", "").trim() };
  }
}

/** One plain PowerShell command on the laptop. Keep it free of quotes. */
export function ssh(command, timeoutMs = 120_000) {
  return run("ssh", [HOST, command], { timeoutMs });
}

/** Copies every ps/*.ps1 script to the laptop's scripts directory. */
export function shipScripts() {
  ssh(`New-Item -ItemType Directory -Force ${BASE_PS}\\scripts | Out-Null`);
  const files = readdirSync(PS)
    .filter((f) => f.endsWith(".ps1"))
    .map((f) => path.join(PS, f));
  const r = run("scp", ["-q", ...files, `${HOST}:${BASE_SCP}/scripts/`]);
  if (r.code !== 0) throw new Error(`could not copy the scripts to ${HOST}: ${r.out}`);
}

/**
 * A ps/*.ps1 script in the logged-on user's session 1 (windows-fleet.sh
 * interactive). `args` are positional; `env` is an object.
 */
export function interactive(script, { args = [], env = {}, timeout = 300, noWait = false } = {}) {
  const argv = ["interactive", path.join(PS, script), "--timeout", String(timeout)];
  if (noWait) argv.push("--no-wait");
  for (const [k, v] of Object.entries(env)) argv.push("--env", `${k}=${v}`);
  if (args.length) argv.push("--", ...args);
  return run("bash", [FLEET, ...argv], { timeoutMs: (timeout + 120) * 1000 });
}

/** Removes the scheduled tasks run-interactive.ps1 left registered (the app's launches). */
export function cleanupTasks() {
  return ssh(
    `powershell -NoProfile -ExecutionPolicy Bypass -File ${BASE_PS}\\scripts\\run-interactive.ps1 -Cleanup`,
  );
}

/** ps/state.ps1 on the laptop, parsed. `opts` become its parameters. */
export function laptopState(opts = {}) {
  const params = [];
  if (opts.since) params.push(`-Since ${opts.since}`);
  if (opts.ports?.length) params.push(`-Ports ${opts.ports.join(",")}`);
  if (opts.needleFile) params.push(`-NeedleFile ${opts.needleFile}`);
  if (opts.distroLog) params.push(`-DistroLog ${opts.distroLog}`);
  if (opts.kept) params.push("-Kept");
  if (opts.marker) params.push("-Marker");
  if (opts.noWsl) params.push("-NoWsl");
  const r = ssh(
    `powershell -NoProfile -ExecutionPolicy Bypass -File ${BASE_PS}\\scripts\\state.ps1 ${params.join(" ")}`,
    180_000,
  );
  const line = r.out.split("\n").find((l) => l.trim().startsWith("{"));
  if (!line) throw new Error(`state.ps1 printed no JSON: ${r.out.slice(0, 400)}`);
  return JSON.parse(line);
}

/** Copies a laptop file here; returns the local path, or null when it isn't there. */
export function fetchFile(remoteScp, local) {
  mkdirSync(path.dirname(local), { recursive: true });
  rmSync(local, { force: true });
  const r = run("scp", ["-q", `${HOST}:${remoteScp}`, local]);
  return r.code === 0 && existsSync(local) ? local : null;
}

/** A laptop text file's content, or "" when it isn't there. */
export function remoteText(remoteScp) {
  const dir = mkdtempSync(path.join(tmpdir(), "plan5-fetch-"));
  try {
    const local = fetchFile(remoteScp, path.join(dir, "f"));
    return local ? readFileSync(local, "utf8") : "";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Puts `text` in a laptop file through scp, never through a command line. */
export function putText(remoteScp, text) {
  const dir = mkdtempSync(path.join(tmpdir(), "plan5-put-"));
  try {
    const local = path.join(dir, "f");
    writeFileSync(local, text, { mode: 0o600 });
    const r = run("scp", ["-q", local, `${HOST}:${remoteScp}`]);
    if (r.code !== 0) throw new Error(`could not write ${remoteScp}: ${r.out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Forwards a free local port to the laptop's 127.0.0.1:remotePort. The tunnel
 * accepts connections as soon as ssh is up, whether or not anything listens
 * on the far side, so callers still retry their first request.
 */
const tunnels = new Set();
// A failed phase can exit before closing its tunnels; ssh would outlive it.
process.on("exit", () => {
  for (const child of tunnels) child.kill();
});

export async function openTunnel(remotePort) {
  const port = await freePort();
  const child = spawn(
    "ssh",
    ["-N", "-o", "ExitOnForwardFailure=yes", "-L", `${port}:127.0.0.1:${remotePort}`, HOST],
    { stdio: "ignore" },
  );
  tunnels.add(child);
  let exited = false;
  child.on("exit", () => {
    exited = true;
    tunnels.delete(child);
  });
  await waitFor(
    `the ssh tunnel to ${HOST}:${remotePort}`,
    30,
    async () => {
      if (exited) throw new Fatal(`ssh -L for ${remotePort} exited`);
      return new Promise((resolve) => {
        const sock = net.connect(port, "127.0.0.1", () => {
          sock.destroy();
          resolve(true);
        });
        sock.on("error", () => resolve(false));
      });
    },
    250,
  );
  return {
    port,
    close() {
      if (!exited) child.kill();
    },
  };
}

/**
 * Attaches Playwright to the app's WebView2. The DevTools server names its
 * websocket on the laptop's port, so it's rewritten to the tunnel's.
 * noDefaults keeps Playwright from taking over downloads (it would point
 * them at a folder on this Mac), so the app's own download handler runs.
 */
export async function connect(tunnel, seconds = 120) {
  const ws = await waitFor("the app's DevTools endpoint", seconds, async () => {
    const res = await fetch(`http://127.0.0.1:${tunnel.port}/json/version`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const url = new URL((await res.json()).webSocketDebuggerUrl);
    url.host = `127.0.0.1:${tunnel.port}`;
    return url.toString();
  });
  return chromium.connectOverCDP(ws, { noDefaults: true, timeout: 60_000 });
}

/** The app's one window: the page on the bundled origin or the runtime's. */
export async function mainPage(browser, seconds = 60) {
  return waitFor(
    "the app window over CDP",
    seconds,
    async () => {
      const pages = browser.contexts().flatMap((c) => c.pages());
      return (
        pages.find((p) => /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(p.url())) ?? null
      );
    },
    500,
  );
}

export async function shot(page, name) {
  try {
    await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`) });
  } catch (error) {
    console.log(`note: no screenshot ${name}: ${error.message}`);
  }
}

export function noteJson(name, data) {
  writeFileSync(path.join(EVIDENCE, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
}

const MIME = {
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
};

/**
 * Uploads through the page's "Upload from computer" button: a trusted click,
 * the file chooser it opens (intercepted over CDP, so no native dialog), and
 * the files set on the input the page created. Then waits for the page to
 * list every file name; one more pick follows a miss, like the Mac harness.
 */
export async function upload(page, files) {
  const payloads = files.map((f) => ({
    name: path.basename(f),
    mimeType: MIME[path.extname(f).toLowerCase()] ?? "application/octet-stream",
    buffer: readFileSync(f),
  }));
  const names = payloads.map((p) => p.name);
  const button = page.getByRole("button", { name: /upload from computer/i }).first();
  await button.waitFor({ timeout: 30_000 });
  for (const attempt of [1, 2]) {
    const chooser = page.waitForEvent("filechooser", { timeout: 15_000 });
    await button.click();
    await (await chooser).setFiles(payloads);
    try {
      await waitFor(
        `the page to show ${names.join(", ")}`,
        15,
        async () => {
          // A lone image can show as a preview only, so alt and title count too.
          const text = await page.evaluate(() =>
            [
              document.body.innerText,
              ...[...document.querySelectorAll("[alt],[title],[aria-label]")].flatMap((e) => [
                e.getAttribute("alt"),
                e.getAttribute("title"),
                e.getAttribute("aria-label"),
              ]),
            ].join("\n"),
          );
          return names.every((n) => text.includes(n));
        },
        500,
      );
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      console.log(`note: the page didn't show ${names.join(", ")} after a pick; picking again`);
    }
  }
}
