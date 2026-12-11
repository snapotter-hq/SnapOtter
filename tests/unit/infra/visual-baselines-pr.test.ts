// Runs scripts/visual-baselines-pr.sh against throwaway git repos. The bare
// "origin" carries a pre-receive hook that refuses a branch whose tree
// differs from main under .github/workflows/. That stands in for GitHub
// refusing a GITHUB_TOKEN push that would "create or update" a workflow, as
// it did to run 36539469767 (#1506) when main changed cla.yml mid-run; the
// tests check the script recovers from such a refusal and never loses the
// PNGs, not GitHub's exact rule. `gh` is a stub that logs its arguments.
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { load } from "js-yaml";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve("scripts/visual-baselines-pr.sh");
const WORKFLOW = resolve(".github/workflows/update-visual-baselines.yml");
const PLAYWRIGHT_INSTALL = resolve(".github/actions/playwright-install/install.sh");
const PLAYWRIGHT_CONFIG = resolve("playwright.config.ts");
const SHOTS = "tests/e2e/__screenshots__/gui-visual-tools.spec.ts";
const CHANGED = `${SHOTS}/tool-resize-linux.png`;
const ADDED = `${SHOTS}/tool-compress-image-to-100kb-linux.png`;
const UNTOUCHED = `${SHOTS}/tool-crop-linux.png`;
const BRANCH = "chore/visual-baselines-123-1";
const ARTIFACT = "visual-baselines-123-1";

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) removeFixture(dir);
});

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: gitEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function write(root: string, file: string, contents: string) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), contents);
}

function stub(path: string, body: string) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

/**
 * Pushes and commits can start `git maintenance run --auto` with --detach.
 * The child outlives the command that spawned it and may still be writing a
 * pack when the fixture is deleted, so turn it off in each repo the fixture
 * creates (#1854).
 */
function disableAutoMaintenance(repo: string) {
  git(repo, "config", "receive.autogc", "false");
  git(repo, "config", "maintenance.auto", "false");
  git(repo, "config", "gc.auto", "0");
}

const CLEANUP_RETRYABLE_ERRORS = new Set(["EBUSY", "EMFILE", "ENFILE", "ENOTEMPTY", "EPERM"]);

/**
 * Remove a fixture even if a detached git child is caught mid-write (#1854).
 * rmSync's own maxRetries retries rmdir, which keeps failing on a new pack, so
 * each attempt here re-runs the whole traversal and picks up whatever landed.
 */
function removeFixture(dir: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt === 9 || !CLEANUP_RETRYABLE_ERRORS.has(code ?? "")) throw error;
      // Sync backoff: afterEach is sync, so there is no timer to await here.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1));
    }
  }
}

type HookMode = "github" | "refuse-all";

/**
 * origin (bare, with the hook), a seed clone that owns main, and a shallow
 * work clone standing in for the runner's actions/checkout at the dispatch SHA.
 */
function setup(hook: HookMode = "github") {
  const dir = mkdtempSync(join(tmpdir(), "visual-baselines-pr-"));
  cleanups.push(dir);
  const origin = join(dir, "origin.git");
  const seed = join(dir, "seed");
  const work = join(dir, "work");
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  disableAutoMaintenance(origin);

  const hooks: Record<HookMode, string> = {
    github: `while read -r old new ref; do
  [ "$ref" = refs/heads/main ] && continue
  if [ -n "$(git diff --name-only refs/heads/main "$new" -- .github/workflows)" ]; then
    echo "refusing to allow a GitHub App to create or update workflow without workflows permission" >&2
    exit 1
  fi
done`,
    "refuse-all": `echo "simulated permanent refusal" >&2; exit 1`,
  };

  git(dir, "clone", "-q", `file://${origin}`, seed);
  disableAutoMaintenance(seed);
  write(seed, ".github/workflows/cla.yml", "name: CLA\n");
  // The repo's real .gitignore has loose patterns like this one.
  write(seed, ".gitignore", "settings-*.png\n");
  write(seed, CHANGED, "old-resize");
  write(seed, UNTOUCHED, "crop");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "seed");
  git(seed, "push", "-q", "origin", "main");

  // Install the hook only now, so seeding main isn't subject to it.
  stub(join(origin, "hooks", "pre-receive"), `${hooks[hook]}\nexit 0`);

  git(dir, "clone", "-q", "--depth=1", `file://${origin}`, work);
  disableAutoMaintenance(work);

  // The run regenerates: one baseline changes, one is new.
  write(work, CHANGED, "new-resize");
  write(work, ADDED, "compress-100kb");

  const bin = join(dir, "bin");
  const ghLog = join(dir, "gh.log");
  mkdirSync(bin);
  stub(
    join(bin, "gh"),
    `printf '%s\\n' "$@" >> "${ghLog}"\necho https://github.com/example/pull/1`,
  );

  return { dir, origin, seed, work, bin, ghLog };
}

/** A workflow change lands on main while the run is still rendering. */
function mainChangesAWorkflow(seed: string): string {
  write(seed, ".github/workflows/cla.yml", "name: CLA\non: issue_comment\n");
  git(seed, "commit", "-q", "-am", "ci: change cla.yml mid-run");
  git(seed, "push", "-q", "origin", "main");
  return git(seed, "rev-parse", "HEAD");
}

/** What an all-mode run does to a baseline whose render didn't change. */
function rewriteUntouchedWithSameBytes(ctx: ReturnType<typeof setup>) {
  write(ctx.work, UNTOUCHED, "crop");
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(ctx.work, UNTOUCHED), later, later);
}

function run(ctx: ReturnType<typeof setup>, args: string[], env: Record<string, string> = {}) {
  const summary = join(ctx.dir, "summary.md");
  const output = join(ctx.dir, "output.txt");
  const result = spawnSync("bash", [SCRIPT, ...args], {
    cwd: ctx.work,
    encoding: "utf8",
    env: {
      ...gitEnv,
      PATH: `${ctx.bin}:${process.env.PATH}`,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: output,
      GITHUB_RUN_ID: "123",
      BRANCH,
      SOURCE_REF: "main",
      RETRY_DELAY: "0",
      ARTIFACT_NAME: ARTIFACT,
      // The developer's shell must not pick the PR body's mode or OS label.
      UPDATE_SNAPSHOTS: "",
      OS_LABEL: "",
      ...env,
    },
  });
  const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  return { ...result, summary: read(summary), output: read(output), gh: read(ctx.ghLog) };
}

function collect(ctx: ReturnType<typeof setup>) {
  const staging = join(ctx.dir, "staging");
  const list = join(ctx.dir, "changed-baselines");
  const result = run(ctx, ["collect", staging, list]);
  const listed = existsSync(list) ? readFileSync(list, "utf8").split("\0").filter(Boolean) : [];
  return { staging, list, listed, result };
}

function collectAndPush(ctx: ReturnType<typeof setup>, env: Record<string, string> = {}) {
  const collected = collect(ctx);
  expect(collected.result.status, collected.result.stderr).toBe(0);
  return { ...collected, pushed: run(ctx, ["push", collected.list], env) };
}

function branchFiles(ctx: ReturnType<typeof setup>): string[] {
  return git(ctx.origin, "diff", "--name-only", "-z", "main", BRANCH)
    .split("\0")
    .filter(Boolean)
    .sort();
}

function ghArgs(log: string): string[] {
  return log.split("\n");
}

function flagValue(args: string[], flag: string): string | undefined {
  expect(args).toContain(flag);
  return args[args.indexOf(flag) + 1];
}

describe("fixture", () => {
  it("disables the auto maintenance a push can leave running after the test", () => {
    const ctx = setup();
    // A push into the bare origin starts `git maintenance run --auto` with
    // --detach, and the child outlives the push. It can then write a pack
    // into origin.git/objects/pack while afterEach removes the fixture, which
    // surfaces as ENOTEMPTY (#1854).
    expect(git(ctx.origin, "config", "--get", "receive.autogc")).toBe("false");
    for (const repo of [ctx.origin, ctx.seed, ctx.work]) {
      expect(git(repo, "config", "--get", "maintenance.auto")).toBe("false");
      expect(git(repo, "config", "--get", "gc.auto")).toBe("0");
    }
  });
});

describe("visual-baselines-pr.sh collect", () => {
  it("stages every new and modified baseline with its repo path, and only those", () => {
    const ctx = setup();
    const { staging, listed, result } = collect(ctx);

    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toContain("count=2");
    expect([...listed].sort()).toEqual([ADDED, CHANGED].sort());
    expect(readFileSync(join(staging, CHANGED), "utf8")).toBe("new-resize");
    expect(readFileSync(join(staging, ADDED), "utf8")).toBe("compress-100kb");
    expect(existsSync(join(staging, UNTOUCHED))).toBe(false);
    // The summary names modified files too, not only created ones.
    expect(result.summary).toContain(CHANGED);
  });

  it("keeps baselines a .gitignore pattern matches and names git would quote", () => {
    const ctx = setup();
    const ignored = `${SHOTS}/settings-panel-linux.png`;
    const accented = `${SHOTS}/tool-café-linux.png`;
    write(ctx.work, ignored, "settings");
    write(ctx.work, accented, "cafe");
    const { staging, listed, pushed } = collectAndPush(ctx);

    expect([...listed].sort()).toEqual([ADDED, CHANGED, ignored, accented].sort());
    expect(readFileSync(join(staging, ignored), "utf8")).toBe("settings");
    expect(readFileSync(join(staging, accented), "utf8")).toBe("cafe");
    expect(pushed.status, pushed.stderr).toBe(0);
    expect(branchFiles(ctx)).toEqual([ADDED, CHANGED, ignored, accented].sort());
  });

  it("leaves out a baseline rewritten with the same bytes", () => {
    // --update-snapshots=all refreshes any baseline whose bytes differ
    // (#1705), so the PR must carry only content changes: a same-bytes
    // rewrite or a bare timestamp change stays out.
    const ctx = setup();
    rewriteUntouchedWithSameBytes(ctx);
    const { staging, listed, result } = collect(ctx);

    expect(result.status, result.stderr).toBe(0);
    expect([...listed].sort()).toEqual([ADDED, CHANGED].sort());
    expect(existsSync(join(staging, UNTOUCHED))).toBe(false);
  });

  it("reports zero when the run changed nothing", () => {
    const ctx = setup();
    git(ctx.work, "checkout", "--", CHANGED);
    rmSync(join(ctx.work, ADDED));
    const { result, listed } = collect(ctx);

    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toContain("count=0");
    expect(result.stdout).toContain("No baseline changes.");
    expect([...listed].sort()).toEqual([]);
  });
});

describe("visual-baselines-pr.sh push", () => {
  it("the fake origin refuses what the old workflow pushed once main changed a workflow", () => {
    const ctx = setup();
    mainChangesAWorkflow(ctx.seed);
    // The pre-#1506 step: branch off the dispatch commit, commit, push.
    git(ctx.work, "checkout", "-q", "-b", BRANCH);
    git(ctx.work, "add", "tests");
    git(ctx.work, "commit", "-q", "-m", "baselines");
    const push = spawnSync("git", ["push", "origin", BRANCH], {
      cwd: ctx.work,
      env: gitEnv,
      encoding: "utf8",
    });
    expect(push.status).not.toBe(0);
    expect(push.stderr).toContain("refusing to allow a GitHub App");
  });

  it("commits onto main's current tip when main changed a workflow mid-run", () => {
    const ctx = setup();
    const newMain = mainChangesAWorkflow(ctx.seed);
    const headBefore = git(ctx.work, "rev-parse", "HEAD");
    const { pushed } = collectAndPush(ctx);

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(git(ctx.origin, "rev-parse", `${BRANCH}^`)).toBe(newMain);
    expect(branchFiles(ctx)).toEqual([ADDED, CHANGED].sort());
    expect(git(ctx.origin, "show", `${BRANCH}:${CHANGED}`)).toBe("new-resize");
    expect(git(ctx.origin, "show", `${BRANCH}:${ADDED}`)).toBe("compress-100kb");
    // The checkout is left exactly as the run produced it.
    expect(git(ctx.work, "rev-parse", "HEAD")).toBe(headBefore);
    expect(readFileSync(join(ctx.work, CHANGED), "utf8")).toBe("new-resize");

    const args = ghArgs(pushed.gh);
    expect(args.slice(0, 2)).toEqual(["pr", "create"]);
    expect(flagValue(args, "--head")).toBe(BRANCH);
    expect(flagValue(args, "--base")).toBe("main");
    expect(args).not.toContain("--draft");
    expect(pushed.summary).toContain("https://github.com/example/pull/1");
  });

  it("opens a draft with restore steps for a run dispatched on a branch that edits a workflow", () => {
    const ctx = setup();
    // The dispatched ref carries its own workflow edit, as a fix branch does.
    write(ctx.work, ".github/workflows/cla.yml", "name: CLA on the fix branch\n");
    git(ctx.work, "commit", "-q", "-m", "ci: edit cla.yml", ".github/workflows/cla.yml");
    const { pushed } = collectAndPush(ctx, { SOURCE_REF: "fix/branch" });

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(branchFiles(ctx)).toEqual([ADDED, CHANGED].sort());
    const args = ghArgs(pushed.gh);
    expect(args).toContain("--draft");
    const body = flagValue(args, "--body") ?? "";
    expect(pushed.gh).toContain("`fix/branch`");
    expect(pushed.gh).toContain(`gh run download 123 -n ${ARTIFACT} -D .`);
    expect(body).toContain("Automated baseline refresh");
  });

  it("fetches main again and retries when main moves between fetch and push", () => {
    const ctx = setup();
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const moved = join(ctx.dir, "moved");
    // On the script's first push, a workflow change lands on main first, so
    // the commit it's pushing sits on a stale tip and the origin refuses it.
    stub(
      join(ctx.bin, "git"),
      `if [ "$1" = push ] && [ ! -e "${moved}" ]; then
  touch "${moved}"
  printf 'on: push\\n' >> "${ctx.seed}/.github/workflows/cla.yml"
  "${realGit}" -C "${ctx.seed}" commit -q -am "ci: move main during the push"
  "${realGit}" -C "${ctx.seed}" push -q origin main
fi
exec "${realGit}" "$@"`,
    );
    const { pushed } = collectAndPush(ctx);

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(pushed.stderr).toContain("refusing to allow a GitHub App");
    expect(pushed.stdout).toContain("Attempt 2/3");
    expect(existsSync(moved)).toBe(true);
    expect(git(ctx.origin, "rev-parse", `${BRANCH}^`)).toBe(git(ctx.seed, "rev-parse", "HEAD"));
    expect(branchFiles(ctx)).toEqual([ADDED, CHANGED].sort());
  });

  it("fails loudly and points at the artifact when every push is refused", () => {
    const ctx = setup("refuse-all");
    const { pushed, staging } = collectAndPush(ctx);

    expect(pushed.status).not.toBe(0);
    expect(pushed.stdout).toContain("Attempt 3/3");
    expect(pushed.stdout).toContain(`${ARTIFACT} artifact`);
    expect(pushed.summary).toContain(`gh run download 123 -n ${ARTIFACT} -D .`);
    expect(pushed.gh).toBe("");
    // The staged copies the artifact uploads are still there.
    expect(readFileSync(join(staging, CHANGED), "utf8")).toBe("new-resize");
  });

  it("says no copy survived when the upload failed too", () => {
    const ctx = setup("refuse-all");
    const { pushed } = collectAndPush(ctx, { UPLOAD_OUTCOME: "failure" });

    expect(pushed.status).not.toBe(0);
    expect(pushed.stdout).toContain("kept no copy");
    expect(pushed.summary).not.toContain("gh run download");
  });

  it("points at the artifact when building the commit fails, not only when pushing does", () => {
    const ctx = setup();
    const { list } = collect(ctx);
    // A listed file that has vanished makes `git add` fail mid-attempt.
    rmSync(join(ctx.work, ADDED));
    const pushed = run(ctx, ["push", list]);

    expect(pushed.status).not.toBe(0);
    expect(pushed.stdout).toContain(`${ARTIFACT} artifact`);
    expect(pushed.summary).toContain("gh run download");
    expect(git(ctx.origin, "branch", "--list", BRANCH)).toBe("");
  });

  it("says in the PR body that a changed-mode run skips changes under the color threshold", () => {
    const ctx = setup();
    const { pushed } = collectAndPush(ctx);

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(pushed.gh).toContain("Mode `changed`");
    expect(pushed.gh).toContain("threshold");
    expect(pushed.gh).not.toContain("maxDiffPixelRatio");
    expect(pushed.gh).toContain("update_snapshots: all");
  });

  it("says in the PR body that an all-mode run refreshed every baseline", () => {
    const ctx = setup();
    rewriteUntouchedWithSameBytes(ctx);
    const { pushed } = collectAndPush(ctx, { UPDATE_SNAPSHOTS: "all" });

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(pushed.gh).toContain("Mode `all`");
    expect(pushed.gh).toContain("threshold");
    expect(pushed.gh).not.toContain("maxDiffPixelRatio");
    expect(pushed.gh).not.toContain("update_snapshots: all");
    expect(branchFiles(ctx)).toEqual([ADDED, CHANGED].sort());
  });

  it("opens a draft PR when the regenerate step failed", () => {
    const ctx = setup();
    const { pushed } = collectAndPush(ctx, { REGENERATE_OUTCOME: "failure" });

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(ghArgs(pushed.gh)).toContain("--draft");
    expect(pushed.gh).toContain("ended `failure`");
  });

  it("fails when the branch pushed but the PR could not be opened", () => {
    const ctx = setup();
    stub(join(ctx.bin, "gh"), "echo 'GraphQL: something went wrong' >&2; exit 1");
    const { pushed } = collectAndPush(ctx);

    expect(pushed.status).not.toBe(0);
    expect(pushed.stdout).toContain(`Pushed ${BRANCH} but could not open its PR`);
    expect(pushed.summary).toContain("PR not opened");
    expect(git(ctx.origin, "branch", "--list", BRANCH)).toContain(BRANCH);
  });

  it("opens nothing when main already carries the same PNGs", () => {
    const ctx = setup();
    // Say another run's baseline PR merged while this one rendered.
    write(ctx.seed, CHANGED, "new-resize");
    write(ctx.seed, ADDED, "compress-100kb");
    git(ctx.seed, "add", ".");
    git(ctx.seed, "commit", "-q", "-m", "test(e2e): refresh linux visual baselines");
    git(ctx.seed, "push", "-q", "origin", "main");
    const { pushed } = collectAndPush(ctx);

    expect(pushed.status, pushed.stderr).toBe(0);
    expect(pushed.stdout).toContain("Nothing to push");
    expect(git(ctx.origin, "branch", "--list", BRANCH)).toBe("");
    expect(pushed.gh).toBe("");
  });

  it("uses OS_LABEL for the commit and PR title when set and defaults to linux", () => {
    const defaultCtx = setup();
    const { pushed: defaultPushed } = collectAndPush(defaultCtx);

    expect(defaultPushed.status, defaultPushed.stderr).toBe(0);
    expect(git(defaultCtx.origin, "log", "-1", "--format=%s", BRANCH)).toBe(
      "test(e2e): refresh linux visual baselines",
    );
    expect(flagValue(ghArgs(defaultPushed.gh), "--title")).toBe(
      "test(e2e): refresh linux visual baselines",
    );

    const darwinCtx = setup();
    const { pushed: darwinPushed } = collectAndPush(darwinCtx, { OS_LABEL: "darwin" });

    expect(darwinPushed.status, darwinPushed.stderr).toBe(0);
    expect(git(darwinCtx.origin, "log", "-1", "--format=%s", BRANCH)).toBe(
      "test(e2e): refresh darwin visual baselines",
    );
    expect(flagValue(ghArgs(darwinPushed.gh), "--title")).toBe(
      "test(e2e): refresh darwin visual baselines",
    );
  });

  it("rejects an unsupported OS_LABEL before touching git", () => {
    const ctx = setup();
    const { list } = collect(ctx);
    const pushed = run(ctx, ["push", list], { OS_LABEL: "windows" });

    expect(pushed.status).toBe(2);
    expect(pushed.stderr).toContain("Invalid OS_LABEL: windows");
    expect(git(ctx.origin, "branch", "--list", BRANCH)).toBe("");
  });
});

interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  "continue-on-error"?: boolean;
  "timeout-minutes"?: number;
  with?: Record<string, string>;
  env?: Record<string, string>;
}

/** A GitHub Actions expression as it appears in the workflow source. */
const expr = (inner: string) => `$\{{ ${inner} }}`;

interface DispatchInput {
  description?: string;
  type?: string;
  options?: string[];
  default?: string;
}

describe("update-visual-baselines.yml", () => {
  const workflow = load(readFileSync(WORKFLOW, "utf8")) as {
    on: { workflow_dispatch: { inputs?: Record<string, DispatchInput> } | null };
    jobs: Record<
      string,
      {
        "runs-on"?: string;
        strategy?: {
          "fail-fast"?: boolean;
          matrix?: { include?: Array<{ os?: string; "os-label"?: string }> };
        };
        services?: Record<string, { image?: string }>;
        steps: Step[];
        env?: Record<string, string>;
      }
    >;
  };
  const job = workflow.jobs["update-baselines"];
  const steps = job.steps;
  const find = (predicate: (step: Step) => boolean) => {
    const at = steps.findIndex(predicate);
    expect(at).toBeGreaterThanOrEqual(0);
    return at;
  };

  const regenerate = find((step) => step.run?.includes("--update-snapshots") ?? false);
  const collectStep = find((step) => step.run?.includes("visual-baselines-pr.sh collect") ?? false);
  const upload = find((step) => step.id === "upload");
  const push = find((step) => step.run?.includes("visual-baselines-pr.sh push") ?? false);

  it("runs both linux and darwin legs with OS-appropriate services and browser cache paths (#2042)", () => {
    expect(job["runs-on"]).toBe(expr("matrix.os"));
    expect(job.strategy?.["fail-fast"]).toBe(false);
    expect(job.strategy?.matrix?.include).toEqual([
      { os: "ubuntu-latest", "os-label": "linux" },
      { os: "macos-latest", "os-label": "darwin" },
    ]);
    expect(job.env?.OS_LABEL).toBe(expr("matrix.os-label"));

    // Docker service containers are Linux-only in GitHub Actions; an empty
    // image expression skips container creation on macos-latest while the
    // macOS step starts Postgres 17 and Redis via Homebrew before regenerate.
    expect(job.services?.postgres?.image).toBe(
      expr("matrix.os-label == 'linux' && 'postgres:17-alpine' || ''"),
    );
    expect(job.services?.redis?.image).toBe(
      expr("matrix.os-label == 'linux' && 'redis:8-alpine' || ''"),
    );
    const macServices = find((step) => step.if === "runner.os == 'macOS'");
    expect(macServices).toBeLessThan(regenerate);
    expect(steps[macServices].run).toContain("postgresql@17");
    expect(steps[macServices].run).toContain("redis");

    const cache = steps.find((step) => step.uses?.startsWith("actions/cache@"));
    expect(cache?.with?.path).toContain("~/.cache/ms-playwright");
    expect(cache?.with?.path).toContain("~/Library/Caches/ms-playwright");

    const install = find((step) => step.uses === "./.github/actions/playwright-install");
    expect(install).toBeLessThan(regenerate);
    expect(steps.filter((step) => /playwright install\b/.test(step.run ?? ""))).toEqual([]);
  });

  it("skips Linux apt install-deps when playwright-install runs on macOS (#2483)", () => {
    const dir = mkdtempSync(join(tmpdir(), "pw-install-"));
    cleanups.push(dir);
    const bin = join(dir, "bin");
    const log = join(dir, "calls.log");
    mkdirSync(bin);
    stub(join(bin, "pnpm"), `printf 'pnpm %s\\n' "$*" >> "${log}"`);
    stub(join(bin, "timeout"), `shift 3; "$@"`);

    stub(join(bin, "uname"), "echo Darwin");
    const darwin = spawnSync("bash", [PLAYWRIGHT_INSTALL], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BROWSERS: "chromium" },
    });
    expect(darwin.status, darwin.stderr).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "pnpm playwright install chromium",
    ]);

    writeFileSync(log, "");
    stub(join(bin, "uname"), "echo Linux");
    const linux = spawnSync("bash", [PLAYWRIGHT_INSTALL], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BROWSERS: "chromium",
        APT_SOURCES_DIR: join(dir, "apt-absent"),
        RUNNER_ENVIRONMENT: "github-hosted",
      },
    });
    expect(linux.status, linux.stderr).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "pnpm playwright install chromium",
      "pnpm playwright install-deps chromium",
    ]);

    // The fleet runners have no sudo and carry the libraries already (#4965).
    writeFileSync(log, "");
    const selfHosted = spawnSync("bash", [PLAYWRIGHT_INSTALL], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BROWSERS: "chromium",
        RUNNER_ENVIRONMENT: "self-hosted",
      },
    });
    expect(selfHosted.status, selfHosted.stderr).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "pnpm playwright install chromium",
    ]);
  });

  it("drops the packages.microsoft.com apt source before install-deps (#6001)", () => {
    // The runner image's Microsoft source intermittently answers 403, which
    // fails apt-get update before playwright resolves its package list.
    const script = readFileSync(PLAYWRIGHT_INSTALL, "utf8");
    const drop = script.indexOf("packages.microsoft.com");
    const deps = script.indexOf("playwright install-deps");
    expect(drop, "install.sh must drop the broken Microsoft source").toBeGreaterThan(-1);
    expect(drop).toBeLessThan(deps);
  });

  it("keeps going past a failing regenerate step, then fails the job", () => {
    expect(steps[regenerate]["continue-on-error"]).toBe(true);
    expect(steps[regenerate].id).toBe("regenerate");
    expect(steps[regenerate]["timeout-minutes"]).toBeGreaterThan(0);
    const failStep = steps
      .slice(push + 1)
      .find((step) => step.if?.includes("steps.regenerate.outcome == 'failure'"));
    expect(failStep?.run).toContain("exit 1");
    // With continue-on-error, `conclusion` always reads success; only
    // `outcome` carries the failure into the PR.
    expect(steps[push].env?.REGENERATE_OUTCOME).toBe(expr("steps.regenerate.outcome"));
  });

  it("lets a dispatch ask for every baseline, not only the failing ones (#1705)", () => {
    // changed mode rewrites only files with a pixel over the per-pixel color
    // threshold (0.2); all mode rewrites any whose bytes differ, picking up
    // sub-threshold changes too.
    const input = workflow.on.workflow_dispatch?.inputs?.update_snapshots;
    expect(input?.type).toBe("choice");
    expect(input?.options).toEqual(["changed", "all"]);
    expect(input?.default).toBe("changed");
    // The description names the live threshold, not the removed pixel budget.
    expect(input?.description).toContain("threshold");
    expect(input?.description).not.toContain("maxDiffPixelRatio");

    // One job-level value feeds both the run and the PR body, so the body
    // can't name a mode the run didn't use.
    expect(job.env?.UPDATE_SNAPSHOTS).toBe(expr("inputs.update_snapshots || 'changed'"));
    expect(steps.filter((step) => step.env?.UPDATE_SNAPSHOTS !== undefined)).toEqual([]);
    expect(steps[regenerate].run).toContain('"--update-snapshots=$UPDATE_SNAPSHOTS"');
    // The input reaches the shell through env, never spliced into the script.
    expect(steps[regenerate].run).not.toContain("inputs.");
    // A bare --update-snapshots means changed, whatever the input says.
    expect(steps[regenerate].run).not.toMatch(/--update-snapshots(?!=)/);
  });

  it("describes every mode the input offers in the PR body", () => {
    const options = workflow.on.workflow_dispatch?.inputs?.update_snapshots?.options ?? [];
    const script = readFileSync(SCRIPT, "utf8");
    for (const option of options) {
      expect(script).toContain(`    ${option})\n`);
      expect(script).toContain(`Mode \\\`${option}\\\`:`);
    }
  });

  it("runs exactly the projects and spec files that write @visual baselines (#2483)", () => {
    // The maintained baselines come from VISUAL_SPECS and device-visual.spec.ts.
    // A device project that grep-inverts @visual writes none, the other
    // DEVICE_SPECS files (device-mobile, device-tablet, device-a11y) write
    // none, and the legacy lane (LEGACY_VISUAL_SPECS) has none maintained.
    const config = readFileSync(PLAYWRIGHT_CONFIG, "utf8");
    const blocks = config.split(/\n {4}\{\n/).slice(1);
    const visualProjects = blocks
      .filter((block) => /testMatch: (VISUAL_SPECS|DEVICE_SPECS),/.test(block))
      .filter((block) => !/grepInvert: \/@visual\//.test(block))
      .map((block) => /^ {6}name: "([^"]+)",$/m.exec(block)?.[1]);
    const run = steps[regenerate].run ?? "";
    const projects = [...run.matchAll(/--project=(\S+)/g)].map((m) => m[1]).sort();
    expect(projects).toEqual(
      expect.arrayContaining(["chromium-visual", "mobile-chromium", "tablet-chromium"]),
    );
    expect(projects).toEqual([...visualProjects].sort());
    expect(run).not.toMatch(/webkit|firefox/);

    const visualSpecs = readdirSync(resolve("tests/e2e"))
      .filter((file) => /^(?:gui-visual-|device-visual).*\.spec\.ts$/.test(file))
      .map((file) => `tests/e2e/${file}`)
      .sort();
    const specArgs = [...run.matchAll(/\btests\/e2e\/\S+\.spec\.ts\b/g)].map((m) => m[0]).sort();
    expect(specArgs).toEqual(visualSpecs);
  });

  it("uploads the PNGs before it tries to push them, even after a failure", () => {
    expect(regenerate).toBeLessThan(collectStep);
    expect(collectStep).toBeLessThan(upload);
    expect(upload).toBeLessThan(push);
    expect(steps[collectStep].if).toContain("always()");
    expect(steps[upload].if).toContain("always()");
    expect(steps[upload].uses).toMatch(/^actions\/upload-artifact@[0-9a-f]{40}$/);
    // The upload reads what collect staged, under the name the push step's
    // failure message tells people to download.
    expect(steps[collectStep].run).toContain('"$RUNNER_TEMP/visual-baselines"');
    expect(steps[upload].with?.path).toBe(`${expr("runner.temp")}/visual-baselines/`);
    expect(steps[upload].with?.name).toBe(expr("env.ARTIFACT_NAME"));
    expect(job.env?.ARTIFACT_NAME).toContain(expr("matrix.os-label"));
    expect(job.env?.ARTIFACT_NAME).toContain(expr("github.run_attempt"));
    expect(steps[push].env?.UPLOAD_OUTCOME).toBe(expr("steps.upload.outcome"));
  });

  it("keeps the screenshots when collecting them fails", () => {
    const fallback = steps.find((step) => step.if?.includes("steps.collect.outcome == 'failure'"));
    expect(fallback?.uses).toMatch(/^actions\/upload-artifact@/);
    expect(fallback?.with?.path).toBe("tests/e2e/__screenshots__/");
  });

  it("pushes onto main under a branch unique to the OS and run attempt", () => {
    expect(steps[push].env?.BASE_BRANCH).toBe("main");
    expect(steps[push].env?.BRANCH).toContain(
      `${expr("matrix.os-label")}-${expr("github.run_id")}-${expr("github.run_attempt")}`,
    );
    const inline = steps.filter((step) => /git (commit|push)\b/.test(step.run ?? ""));
    expect(inline).toEqual([]);
  });
});
