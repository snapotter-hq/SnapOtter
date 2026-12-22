// The update gate: installs an older test build of the desktop app, offers it
// the candidate through a local feed, and fails unless the good update works
// and every broken one is refused. See RELEASE.md, "The update test".
//
//   node run.mjs --format <windows|macos|appimage|deb> --old <package>
//     --old-version <x.y.z> --candidate <dir> --version <x.y.z>
//     [--cases a,b] [--engine] [--signed] [--release] [--work <dir>]
//     [--live] [--sabotage <case>=<mode>] [--scenario <name>]
//
//   --engine    also install the real engine and check the data it wrote (Linux)
//   --signed    the candidate must carry its platform signature (Gatekeeper, Authenticode)
//   --release   the candidate must have its release keys, so it checks for updates itself
//   --work      keep the work folder there; a second run (AppImage after .deb)
//               goes on with its data
//   --live      update from the staged release on dl.snapotter.com, with its
//               real signatures, instead of a local feed
//   --sabotage  serve <mode> where <case> expects something else, to check the
//               gate itself. The run then passes only if that case fails.
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  compareVersions,
  DL_BASE,
  releaseFiles,
} from "../../../../scripts/desktop/desktop-release.mjs";
import { App, FLEET_MARKER, MINUTE, until } from "./app.mjs";
import { buildFeed, startFeed } from "./feed.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
/** An engine update test registers here (scenarios/engine-bump.mjs). */
const SCENARIOS = {
  updates: () => import("./scenarios/updates.mjs"),
  apt: () => import("./scenarios/apt.mjs"),
};

const { values: opt } = parseArgs({
  options: {
    format: { type: "string" },
    old: { type: "string" },
    "old-version": { type: "string" },
    candidate: { type: "string" },
    version: { type: "string" },
    cases: { type: "string" },
    scenario: { type: "string" },
    work: { type: "string" },
    sabotage: { type: "string" },
    engine: { type: "boolean", default: false },
    signed: { type: "boolean", default: false },
    release: { type: "boolean", default: false },
    live: { type: "boolean", default: false },
  },
});
for (const name of ["format", "old", "old-version", "candidate", "version"]) {
  if (!opt[name]) throw new Error(`--${name} is missing`);
}
const { format, version } = opt;
const old = path.resolve(opt.old);
const oldVersion = opt["old-version"];
const candidate = path.resolve(opt.candidate);
if (compareVersions(oldVersion, version) >= 0) {
  throw new Error(`${oldVersion} is not older than ${version}, so there is no update to test`);
}
if (!existsSync(old)) throw new Error(`no old package at ${old}`);

const scenario = opt.scenario ?? (format === "deb" ? "apt" : "updates");
if (!SCENARIOS[scenario]) throw new Error(`unknown scenario: ${scenario}`);
const { CASES, SERVES, run } = await SCENARIOS[scenario]();
const cases = opt.live ? ["good"] : (opt.cases?.split(",") ?? CASES);
for (const c of cases) if (!CASES.includes(c)) throw new Error(`${scenario} has no case ${c}`);
const [sabotaged, instead] = opt.sabotage?.split("=") ?? [];
if (opt.sabotage && !(cases.includes(sabotaged) && SERVES.includes(instead))) {
  throw new Error(`can't sabotage ${opt.sabotage}`);
}

const work = path.resolve(opt.work ?? mkdtempSync(path.join(os.tmpdir(), "update-gate-")));
mkdirSync(work, { recursive: true });
const memory = path.join(work, "memory.json");
const before = existsSync(memory) ? JSON.parse(readFileSync(memory, "utf8")) : null;
const app = new App(format, work, { keepData: Boolean(before) });

const seeded = before?.seeded ?? {
  config: {
    schema: 1,
    instance_id: randomUUID(),
    port: 17391,
    analytics_first_boot: false,
    check_updates: true,
    // The shell keeps settings it doesn't know; an update must too.
    update_gate: "kept",
  },
  sentinel: { name: "update-gate.txt", text: `written before the update ${randomUUID()}\n` },
};

const json = (file) => JSON.parse(readFileSync(path.join(repo, file), "utf8"));
const releaseKey = json("docker/desktop/release-keys.json").current;
const live = opt.live && {
  endpoint: `${DL_BASE}/staging/latest.json`,
  apt: `${DL_BASE}/staging/apt`,
};
const feed = live
  ? {
      endpoint: live.endpoint,
      publicKey: releaseKey,
      serve() {},
      packageRequested: () => false,
      close() {},
    }
  : await startFeed(
      await buildFeed({
        repo,
        candidate,
        version,
        oldVersion,
        format,
        work: path.join(work, `feed-${format}`),
      }),
    );

// The failures below are made on purpose: keep them out of real crash reports
// and usage data. Everything the app starts inherits this.
process.env.SNAPOTTER_TELEMETRY = "off";
const env = {
  SNAPOTTER_TEST_UPDATE_ENDPOINT: feed.endpoint,
  SNAPOTTER_TEST_UPDATE_PUBKEY: feed.publicKey,
};
if (opt.engine) {
  // The published engine, checked with the release key, like a user's install.
  env.SNAPOTTER_TEST_RUNTIME_BASE = "https://dl.snapotter.com/runtime";
  env.SNAPOTTER_TEST_RUNTIME_VERSION = json(
    "apps/desktop/src-tauri/runtime-target.json",
  ).runtime_version;
  env.SNAPOTTER_TEST_PUBKEY = releaseKey;
}

const oldIdentity = app.expected(old, oldVersion);
const newIdentity = app.expected(path.join(candidate, releaseFiles(version).appimage), version);
function assertVersion(wanted) {
  const found = app.version();
  if (found !== wanted) throw new Error(`installed version is ${found}, expected ${wanted}`);
}

const passed = [];
const passedCases = () => CASES.filter((c) => passed.some((line) => line.startsWith(`${c}:`)));
let current = "setup";
const ctx = {
  app,
  feed,
  env,
  live,
  repo,
  work,
  cases,
  version,
  oldVersion,
  old,
  candidate,
  engine: opt.engine,
  made: before?.made,
  /** The mode to serve for a case: its own, unless this run sabotages it. */
  served: (name) => (name === sabotaged ? instead : name),
  assertOld: () => assertVersion(oldIdentity),
  assertNew: () => assertVersion(newIdentity),
  async within(what, promise) {
    let done = false;
    promise.then(() => {
      done = true;
    });
    await until(what, () => done);
  },
  /** After a self-update: the app restarted itself, and it is the new one. */
  async assertUpdated() {
    await until(
      "the app to restart itself",
      () => app.previousLog().includes("updates: downloaded and verified"),
      5 * MINUTE,
    );
    await ctx.assertRunsAsNew();
  },
  /** The running app is the candidate, it stays up, and it has the old one's data. */
  async assertRunsAsNew() {
    assertVersion(newIdentity);
    const [, keys] = await until("the new version to start", () =>
      /updates: (\d+) keys/u.exec(app.currentLog()),
    );
    if (app.currentLog().includes(FLEET_MARKER)) throw new Error("the old test build is running");
    if (opt.release && keys === "0") throw new Error("the candidate has no release keys");
    if (keys !== "0") {
      // Its own first check, a minute in. The feed it trusts may hold no
      // release yet, so any answer counts: the app is still up and working.
      await until("the new version's own update check", () =>
        /updates: (?:up to date|check failed|.* is available)/u.test(app.currentLog()),
      );
    }
    if (!app.running()) throw new Error("the new version exited");
    app.verify(opt.signed);
    const now = app.readConfig();
    for (const [key, value] of Object.entries(seeded.config)) {
      if (now[key] !== value) {
        throw new Error(`the setting ${key} is ${JSON.stringify(now[key])}, was ${value}`);
      }
    }
    if (app.readFile(seeded.sentinel.name) !== seeded.sentinel.text) {
      throw new Error("a file in the data folder is gone or changed");
    }
  },
  async step(name, body) {
    current = name;
    const from = Date.now();
    const note = await body();
    const line = note ? `${name} (${note})` : name;
    console.log(`ok: ${line}, ${Math.round((Date.now() - from) / 1000)} s`);
    passed.push(line);
  },
};

let failure = null;
try {
  app.install(old);
  ctx.assertOld();
  if (!before) app.seed(seeded.config, seeded.sentinel);
  const { made } = await run(ctx);
  ctx.made = made;
  const missing = cases.filter((c) => !passedCases().includes(c));
  if (missing.length > 0) throw new Error(`never ran: ${missing.join(", ")}`);
} catch (error) {
  failure = error;
  app.diagnose();
  const level = opt.sabotage ? "notice" : "error";
  console.log(`::${level}::update gate, ${format}: ${error.message.split("\n")[0]}`);
  console.log(error.stack);
} finally {
  await app.stop({ force: true }).catch((e) => console.log(e.message));
  await feed.close();
}
const caught = failure !== null && current.startsWith(`${sabotaged}:`);
const ok = opt.sabotage ? caught : !failure;
if (ok) writeFileSync(memory, JSON.stringify({ seeded, made: ctx.made }));
let verdict = failure
  ? `**FAILED**: ${current}: ${failure.message}`
  : `All ${passed.length} checks passed.`;
if (opt.sabotage) {
  verdict = caught
    ? `Caught as it should be: ${current}: ${failure.message}`
    : `**FAILED**: ${opt.sabotage} went unnoticed. ${verdict}`;
}
const report = [
  `### ${format}: ${oldVersion} to ${version}${opt.sabotage ? `, sabotaged with ${opt.sabotage}` : ""}`,
  "",
  ...passed.map((line) => `- ${line}`),
  "",
  verdict,
  "",
].join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
// For results.mjs, which fails unless every expected check is there.
const { GITHUB_OUTPUT } = process.env;
if (GITHUB_OUTPUT) {
  const checks = [...passedCases(), ...(opt.engine && ctx.made ? ["engine"] : [])];
  appendFileSync(GITHUB_OUTPUT, `passed=${checks.join(" ")}\n`);
}
process.exit(ok ? 0 : 1);
