// Real engine updates on one machine: a fleet-test shell, real runtimes, real
// data. Everything is asserted from outside the app: its log, shell.json and
// the engine's own API.
//
//   node run.mjs [scenario...]
//
// Environment:
//   ENGINE_APP     the shell's binary (built with --features fleet-test)
//   ENGINE_ROOT    the app's data folder; must not exist when `install` runs
//   ENGINE_WORK    a folder for this test's own files
//   ENGINE_SERVE   where make-runtime.py's output is served from (a folder),
//                  or an http base some other machine serves
//   ENGINE_PUBKEY  the throwaway public key that signed the runtimes
//   ENGINE_OLD, ENGINE_BAD, ENGINE_NEW, ENGINE_HUGE   the runtime versions
//
// The scenarios are one story and run in order; each needs the one before.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`set ${name}`);
  return value;
};
const APP = need("ENGINE_APP");
const ROOT = need("ENGINE_ROOT");
const WORK = need("ENGINE_WORK");
const SERVE = need("ENGINE_SERVE");
const PUBKEY = need("ENGINE_PUBKEY");
const OLD = process.env.ENGINE_OLD ?? "0.0.1-r1";
const BAD = process.env.ENGINE_BAD ?? "0.0.1-r2";
const NEW = process.env.ENGINE_NEW ?? "0.0.1-r3";
const HUGE = process.env.ENGINE_HUGE ?? "0.0.1-r4";
const WINDOWS = process.platform === "win32";
const MINUTE = 60_000;
const SESSION = path.join(WORK, "session.json");
const SAVED = path.join(WORK, "saved.json");
const LOG = path.join(ROOT, "logs/shell.log");
const DEAD = "http://127.0.0.1:9/none";
const remote = /^https?:/u.test(SERVE);
const PORT = 18478;
const BASE = remote ? SERVE : `http://127.0.0.1:${PORT}`;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const config = () => JSON.parse(readFileSync(path.join(ROOT, "shell.json"), "utf8"));
const phase = () => config().engine_update?.phase ?? null;

function check(what, ok, detail = "") {
  if (!ok) throw new Error(`${what}${detail === "" ? "" : `: ${detail}`}`);
  console.log(`  ok  ${what}`);
}

async function until(what, probe, timeout = 5 * MINUTE, every = 100) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await delay(every);
  }
}

function running() {
  const name = path.basename(APP);
  if (WINDOWS) {
    const out = spawnSync("tasklist", ["/NH", "/FI", `IMAGENAME eq ${name}`], { encoding: "utf8" });
    return out.stdout.includes(name);
  }
  return spawnSync("pgrep", ["-f", `^${APP}`]).status === 0;
}

let sinceLaunch = 0;
/** What this launch logged. The log rotates by size, far above one test's use. */
const log = () => read(LOG).slice(sinceLaunch);
const waitForLog = (pattern, timeout, every) =>
  until(`${pattern} in shell.log`, () => pattern.exec(log()), timeout, every);

let child;
function launch(target, { base = BASE, args = [] } = {}) {
  if (running()) throw new Error("the app is still running from the previous step");
  sinceLaunch = read(LOG).length;
  rmSync(SESSION, { force: true });
  const out = openSync(path.join(WORK, "app-output.log"), "a");
  child = spawn(APP, args, {
    stdio: ["ignore", out, out],
    env: {
      ...process.env,
      SNAPOTTER_TEST_RUNTIME_BASE: base,
      SNAPOTTER_TEST_RUNTIME_VERSION: target,
      SNAPOTTER_TEST_PUBKEY: PUBKEY,
      SNAPOTTER_TEST_SESSION_FILE: SESSION,
    },
  });
}

/** kill -9: what a crash or a power cut leaves behind, short of a lost write. */
async function kill() {
  if (WINDOWS) spawnSync("taskkill", ["/F", "/IM", path.basename(APP)]);
  else child.kill("SIGKILL");
  await until("the app to die", () => !running(), MINUTE);
}

/** The way a user quits. On Windows the runner has to be told how. */
async function quit() {
  if (process.env.ENGINE_QUIT)
    spawnSync(process.env.ENGINE_QUIT, { shell: true, stdio: "inherit" });
  else child.kill("SIGTERM");
  await until("the app to quit", () => !running(), 3 * MINUTE);
}

async function call(route, init = {}) {
  const { port, token } = JSON.parse(readFileSync(SESSION, "utf8"));
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    ...init,
    headers: { ...init.headers, cookie: `snapotter-desktop=${token}` },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${route} answered ${res.status}: ${await res.text()}`);
  return res;
}

const ready = async (timeout = 15 * MINUTE) => {
  await waitForLog(/runtime ready in \d+ ms/u, timeout);
  await until("the session file", () => existsSync(SESSION), MINUTE);
};

/** A resized picture in the library plus a preference: a file and two database rows. */
async function makeData(name) {
  const form = new FormData();
  const sample = readFileSync(path.join(repo, "tests/fixtures/image/formats/sample.png"));
  form.set("file", new Blob([sample], { type: "image/png" }), "sample.png");
  form.set("settings", JSON.stringify({ width: 64 }));
  const job = await (
    await call("/api/v1/tools/image/resize", { method: "POST", body: form })
  ).json();
  const url = job.downloadUrl ?? (await finished(job.jobId));
  const result = Buffer.from(await (await call(url)).arrayBuffer());
  const upload = new FormData();
  upload.set("file", new Blob([result], { type: "image/png" }), `${name}.png`);
  const saved = await (await call("/api/v1/files/upload", { method: "POST", body: upload })).json();
  await call("/api/v1/preferences", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ [`engineTest${name}`]: name }),
  });
  const made = existsSync(SAVED) ? JSON.parse(read(SAVED)) : [];
  made.push({ name, id: saved.files[0].id, sha256: sha256(result) });
  writeFileSync(SAVED, JSON.stringify(made));
}

async function finished(jobId) {
  return until(`job ${jobId}`, async () => {
    const text = await (await call(`/api/v1/jobs/${jobId}/progress`)).text();
    const frames = text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)));
    return frames.findLast((frame) => frame.phase === "complete")?.result?.downloadUrl;
  });
}

async function dataIntact() {
  const { preferences } = await (await call("/api/v1/preferences")).json();
  const made = JSON.parse(read(SAVED));
  for (const { name, id, sha256: want } of made) {
    const got = Buffer.from(await (await call(`/api/v1/files/${id}/download`)).arrayBuffer());
    check(`the file "${name}" is unchanged`, sha256(got) === want);
    check(`the setting "${name}" is unchanged`, preferences[`engineTest${name}`] === name);
  }
}

const inUse = () => config().installed_runtime;
const partial = () => {
  const dir = path.join(ROOT, "downloads");
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { recursive: true })
    .map((name) => path.join(dir, name))
    .filter((file) => file.endsWith(".part"))
    .reduce((sum, file) => sum + statSync(file).size, 0);
};

/** Linux keeps runtimes and the copy where this test can look; other systems keep them in a VM. */
const engines = () =>
  readdirSync(path.join(ROOT, "runtimes"))
    .filter((name) => name.endsWith(".ok"))
    .map((name) => name.slice(0, -3))
    .sort()
    .join(" ");
const copies = () =>
  readdirSync(path.join(ROOT, "data"))
    .filter((name) => name.startsWith(".engine-backup"))
    .join(" ");
const onLinux = process.platform === "linux";

async function killedDuringSwitch(when) {
  launch(NEW);
  await waitForLog(when, 5 * MINUTE, 5);
  await kill();
  console.log(`  killed at ${when}, journal: ${phase()}`);
}

const SCENARIOS = {
  async install() {
    if (existsSync(ROOT)) throw new Error(`${ROOT} exists; this test needs its own folder`);
    mkdirSync(ROOT, { recursive: true });
    rmSync(SAVED, { force: true });
    writeFileSync(
      path.join(ROOT, "shell.json"),
      JSON.stringify({
        schema: 1,
        instance_id: "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41",
        analytics_first_boot: false,
        check_updates: false,
      }),
    );
    launch(OLD, { args: ["--resume-setup"] });
    await ready(30 * MINUTE);
    check("the old engine is in use", inUse() === OLD, inUse());
    await makeData("first");
    await dataIntact();
    await quit();
  },

  async offline() {
    launch(NEW, { base: DEAD });
    await ready();
    await waitForLog(/engine update: .*trying again later/u);
    check("the old engine is in use", inUse() === OLD, inUse());
    check("nothing is pending", phase() === null, phase());
    await dataIntact();
    await quit();
  },

  async lowDisk() {
    launch(HUGE);
    await ready();
    const line = await waitForLog(/engine update: no room, \d+ free of \d+/u);
    console.log(`  ${line[0]}`);
    check("the old engine is in use", inUse() === OLD, inUse());
    await dataIntact();
    await quit();
  },

  async killedMidDownload() {
    launch(BAD);
    await ready();
    const got = await until("part of the download", partial, MINUTE, 10);
    await kill();
    check("the download was cut", partial() > 0 && phase() === null, `${got} bytes, ${phase()}`);
    const before = partial();
    launch(BAD);
    await ready();
    await dataIntact();
    await waitForLog(/is installed and waits for a restart/u, 15 * MINUTE);
    check("it carried on from the cut", before > 0, before);
    check("the update waits", phase() === "staged", phase());
    check("the old engine is in use", inUse() === OLD, inUse());
    await makeData("second");
    await quit();
  },

  async unhealthy() {
    launch(BAD);
    await waitForLog(/engine update: going back from/u, 10 * MINUTE);
    await ready();
    console.log(
      log()
        .match(/engine update: .*/gu)
        ?.join("\n  "),
    );
    check("the old engine is in use", inUse() === OLD, inUse());
    check("the failure is recorded", phase() === "failed", phase());
    await dataIntact();
    await quit();
    launch(BAD);
    await ready();
    await dataIntact();
    check("it doesn't try that engine again", !/engine update: (?!removed)/u.test(log()), log());
    await quit();
    if (onLinux) check("only the old engine is left", engines() === OLD, engines());
  },

  async killedMidSwitch() {
    launch(NEW);
    await ready();
    await waitForLog(/is installed and waits for a restart/u, 15 * MINUTE);
    await makeData("third");
    await quit();
    await killedDuringSwitch(new RegExp(`engine update: ${OLD} to ${NEW}`, "u"));
    check("the update still waits", phase() === "staged", phase());
    await killedDuringSwitch(/engine update: data copied in/u);
    check("the switch is on record", phase() === "switching", phase());
    check("the old engine is still the one in use", inUse() === OLD, inUse());
  },

  async success() {
    launch(NEW);
    await waitForLog(/the switch to .* didn't finish; putting the data back/u);
    await waitForLog(new RegExp(`engine update: now on ${NEW}`, "u"), 10 * MINUTE);
    await ready();
    console.log(
      log()
        .match(/engine update: .*/gu)
        ?.join("\n  "),
    );
    check("the new engine is in use", inUse() === NEW, inUse());
    check("the old one isn't removed yet", phase() === "cleanup", phase());
    if (onLinux) {
      check("both engines are there", engines() === [OLD, NEW].sort().join(" "), engines());
      check("the copy is there", copies() !== "");
    }
    await dataIntact();
    await makeData("fourth");
    await kill();
  },

  async cleanup() {
    launch(NEW);
    await ready();
    await waitForLog(/removed the previous engine and the data copy/u);
    await until("the journal to clear", () => phase() === null, MINUTE);
    await dataIntact();
    check("no old data came back", !/putting the data back/u.test(log()));
    if (onLinux) {
      check("only the new engine is left", engines() === NEW, engines());
      check("the copy is gone", copies() === "", copies());
    }
    await quit();
    launch(NEW);
    await ready();
    await dataIntact();
    await quit();
  },
};

const names = process.argv.slice(2);
mkdirSync(WORK, { recursive: true });
const server = remote
  ? null
  : spawn(
      "python3",
      [
        path.join(repo, "docker/desktop/serve-runtime.py"),
        SERVE,
        "--port",
        String(PORT),
        "--bind",
        "127.0.0.1",
      ],
      { stdio: "ignore" },
    );
try {
  for (const name of names.length ? names : Object.keys(SCENARIOS)) {
    console.log(name);
    await SCENARIOS[name]();
  }
  console.log("PASS");
} catch (e) {
  console.error(`FAIL ${e.stack}`);
  console.error(read(LOG).slice(-6000));
  process.exitCode = 1;
  if (running()) await kill();
} finally {
  server?.kill();
}
