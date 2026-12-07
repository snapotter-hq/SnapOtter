import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE_PROJECTS = [
  "chromium",
  "firefox",
  "webkit",
  "chromium-widths",
  "mobile-chromium",
  "mobile-webkit",
  "tablet-chromium",
  "tablet-webkit",
];

// The legacy broad matrix (visual-regression.spec.ts) keeps darwin-only
// baselines on purpose: the update-visual-baselines workflow regenerates only
// the maintained visual projects. Each visual lane is therefore gated on its
// OWN baselines, so a platform never runs comparisons that cannot have a
// snapshot (a missing snapshot is a test failure, not a skip).
const LEGACY_SNAPSHOT_DIR = "visual-regression.spec.ts";

function visualBaselineState(platform) {
  const screenshotRoot = path.resolve(process.cwd(), "tests/e2e/__screenshots__");
  const state = { maintained: false, legacy: false };
  if (!existsSync(screenshotRoot)) return state;
  for (const entry of readdirSync(screenshotRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const hasPlatform = readdirSync(path.join(screenshotRoot, entry.name)).some((file) =>
      file.endsWith(`-${platform}.png`),
    );
    if (!hasPlatform) continue;
    if (entry.name === LEGACY_SNAPSHOT_DIR) state.legacy = true;
    else state.maintained = true;
  }
  return state;
}

export function buildMainE2ePlan(platform = process.platform, coreOnly = false) {
  const projects = coreOnly ? ["chromium"] : RELEASE_PROJECTS;
  const standard = ["test", ...projects.map((project) => `--project=${project}`)];
  const baselines = visualBaselineState(platform);
  // Device @visual tests run inside the standard command's device projects
  // and share the maintained baseline set.
  if (!baselines.maintained) standard.push("--grep-invert=@visual");

  const plan = [standard, ["test", "--project=chromium-serial", "--workers=1"]];
  const visualLane = [
    ...(baselines.maintained ? ["--project=chromium-visual"] : []),
    ...(baselines.legacy ? ["--project=chromium-legacy-visual"] : []),
  ];
  if (visualLane.length > 0) plan.push(["test", ...visualLane]);
  return plan;
}

// Runs every lane, even after one fails, and returns the first failing exit
// code (0 when all pass). runCommand returns the lane's exit code, or the
// signal name when the lane was killed. Stopping at the first red lane hid
// everything after it: on a Mac the standard lane is always red for known
// reasons (#912), so a local run never reached chromium-serial or
// chromium-visual (#1390).
export function runPlan(plan, runCommand) {
  let firstFailure = 0;
  const failed = [];
  for (const args of plan) {
    const outcome = runCommand(args);
    if (outcome === 0) continue;
    const exited = typeof outcome === "number";
    failed.push(`playwright ${args.join(" ")} (${exited ? "exit" : "killed by"} ${outcome})`);
    if (firstFailure === 0) firstFailure = exited ? outcome : 1;
  }
  if (failed.length > 0) {
    process.stderr.write(`\nFailed e2e lanes:\n${failed.map((lane) => `  ${lane}\n`).join("")}`);
  }
  return firstFailure;
}

function main() {
  const planIndex = process.argv.indexOf("--plan");
  const coreOnly = process.argv.includes("--core");
  const platform = planIndex === -1 ? process.platform : process.argv[planIndex + 1];
  if (!platform || platform.startsWith("--")) {
    throw new Error("--plan requires a platform name such as darwin, linux, or win32");
  }

  const plan = buildMainE2ePlan(platform, coreOnly);
  if (planIndex !== -1) {
    process.stdout.write(JSON.stringify(plan));
    return;
  }

  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const status = runPlan(plan, (args) => {
    const result = spawnSync(pnpm, ["exec", "playwright", ...args], {
      env: process.env,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    return result.status ?? result.signal;
  });
  process.exit(status);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
