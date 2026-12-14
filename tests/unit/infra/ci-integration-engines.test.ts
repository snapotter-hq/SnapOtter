import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * #4444: the pre-merge Integration shards skipped every suite that needs ffmpeg
 * (62 files) or caire (content-aware resize) and still reported green, because
 * nothing on the runner installed either one. ffmpeg is an apt package now and
 * caire is built from the same checksummed module graph docker/Dockerfile
 * builds it from, in the shared .github/actions/caire action (#6274). These
 * assertions keep both installs, the build's provenance and the presence check
 * that runs before the shard from disappearing quietly.
 */

interface Step {
  name?: string;
  run?: string;
  uses?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface Workflow {
  jobs: Record<string, { steps?: Step[] }>;
}

interface CompositeAction {
  runs: { steps: Step[] };
}

const root = join(import.meta.dirname, "../../..");

function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

const ci = load(read(".github/workflows/ci.yml")) as Workflow;
const nightly = load(read(".github/workflows/nightly.yml")) as Workflow;
const CAIRE_ACTION = "./.github/actions/caire";

function steps(): Step[] {
  return ci.jobs["test-integration"]?.steps ?? [];
}

function caireSteps(): Step[] {
  return (load(read(".github/actions/caire/action.yml")) as CompositeAction).runs.steps;
}

const HOSTED = "runner.environment == 'github-hosted'";

function script(step: Step | undefined): string {
  return step?.run ?? "";
}

function aptPackages(): string[] {
  return steps()
    .filter((step) => step.uses === "./.github/actions/apt-install")
    .flatMap((step) => String(step.with?.packages ?? "").split(/\s+/))
    .filter(Boolean);
}

const CAIRE_BUILD = /go build\b[^\n]*github\.com\/esimov\/caire\/cmd\/caire/;

describe("PR integration shard optional engines", () => {
  it("installs ffmpeg and WeasyPrint's runtime libraries from apt", () => {
    const packages = aptPackages();
    for (const pkg of [
      "ffmpeg",
      // WeasyPrint imports fine without these and then fails every conversion,
      // so the Python package alone is not enough (docker/Dockerfile lists the
      // same set).
      "libpango-1.0-0",
      "libpangocairo-1.0-0",
      "libcairo2",
      "libgdk-pixbuf-2.0-0",
      "fonts-dejavu-core",
    ]) {
      expect(packages, `test-integration should apt install ${pkg}`).toContain(pkg);
    }
  });

  it("builds caire from the checksummed module graph docker/Dockerfile uses", () => {
    const build = caireSteps().find((step) => CAIRE_BUILD.test(script(step)));
    expect(build, "the caire action should build caire").toBeDefined();
    const run = script(build);
    // Building from the repository's go.mod/go.sum is what keeps the binary the
    // tests run identical to the one users get, patched transitive versions
    // included; `go install caire@latest` would not.
    expect(run).toContain("docker/go-tools/caire/go.mod");
    expect(run).toContain("docker/go-tools/caire/go.sum");
    expect(run).toContain("go mod verify");

    const golang = read("docker/Dockerfile").match(/^FROM\b[^\n]*golang:([0-9][0-9.]*)-/m)?.[1];
    expect(golang, "docker/Dockerfile should build caire in a golang image").toBeDefined();
    const setup = caireSteps().find((step) => step.uses?.startsWith("actions/setup-go@"));
    expect(setup?.with?.["go-version"], "the caire action vs docker/Dockerfile").toBe(golang);
  });

  it("caches the caire build so only a module-graph change pays the CGO build", () => {
    const key = "hashFiles('docker/go-tools/caire/go.mod', 'docker/go-tools/caire/go.sum')";
    const restore = caireSteps().find(
      (step) =>
        step.uses?.startsWith("actions/cache/restore@") &&
        String(step.with?.path).includes("caire"),
    );
    const save = caireSteps().find(
      (step) =>
        step.uses?.startsWith("actions/cache/save@") && String(step.with?.path).includes("caire"),
    );
    expect(restore, "the caire action should restore a caire cache").toBeDefined();
    expect(save, "the caire action should save a caire cache").toBeDefined();
    expect(String(restore?.with?.key)).toContain(key);
    expect(String(save?.with?.key)).toBe(restore?.with?.key);

    const build = caireSteps().find((step) => CAIRE_BUILD.test(script(step)));
    expect(build?.if).toContain("cache-hit != 'true'");
  });

  it("installs caire's graphics libraries even when the build is cached", () => {
    // #6105 shipped the opposite first: the libraries sat behind the cache-hit
    // test, so the five shards that restored the binary had no libEGL to load
    // it with and died on "error while loading shared libraries". The binary
    // links against them at build time, so the install cannot depend on the
    // build running.
    const libraries = caireSteps().find((step) =>
      String(step.with?.packages ?? "").includes("libegl1-mesa-dev"),
    );
    expect(libraries, "the caire libraries should come from an apt-install step").toBeDefined();
    expect(libraries?.uses).toBe("./.github/actions/apt-install");
    expect(libraries?.if).not.toContain("cache-hit");
  });

  it("installs caire through the shared action before the shard checks it", () => {
    const action = steps().findIndex((step) => step.uses === CAIRE_ACTION);
    expect(action, "test-integration should use the caire action").toBeGreaterThanOrEqual(0);
    // The fleet carries caire and only needs the PATH step, so the action runs
    // everywhere and guards its own install steps instead.
    expect(steps()[action]?.if).toBeUndefined();
    const verify = steps().findIndex((step) => /caire -help/.test(script(step)));
    expect(action).toBeLessThan(verify);
  });

  it("keeps every sudo, cache and build step of the caire action to hosted runners", () => {
    // The fleet runner user has no sudo, so a step that installs or builds has
    // to start with the hosted-runner guard (fleet-runner-routing.test.ts holds
    // workflow steps to the same rule). Only the PATH step runs everywhere.
    for (const step of caireSteps()) {
      if (step.name === "Put caire on PATH") {
        expect(step.if).toBeUndefined();
        continue;
      }
      const condition = step.if ?? "";
      expect(
        condition === HOSTED || condition.startsWith(`${HOSTED} && `),
        `${step.name ?? step.uses}: ${condition}`,
      ).toBe(true);
    }
  });

  it("gives the content-aware stress fixture a caire budget its engine can meet", () => {
    // The 12 MP stress fixture becomes a 3 MP width-only carve, and caire's
    // default max(120s, 80s per source megapixel) would be 960s. It needs more
    // than the old 120s floor on a 4-vCPU hosted runner, but the test window
    // is 270s, so the shard lowers the documented per-source-megapixel budget
    // to keep the engine's 240s ceiling inside the window (#4444, #6137)
    // instead of letting the test flake or skipping it.
    const run = steps().find((step) => /vitest run tests\/integration\//.test(script(step)));
    expect(run?.env?.CONTENT_AWARE_TIMEOUT_S_PER_MP, "the shard's caire budget").toBe("20");
  });

  it("checks every engine on the runner, not only where it installed it", () => {
    const verify = steps().find((step) => /ffmpeg -version/.test(script(step)));
    expect(verify, "test-integration should check ffmpeg before the shard").toBeDefined();
    // ffmpegAvailable() needs both binaries; caire is the third engine no
    // installed apt package provides.
    expect(script(verify)).toContain("ffprobe -version");
    expect(script(verify)).toContain("caire -help");
    // The fleet host carries these without the workflow installing them. An
    // unconditional check is what turns that assumption into a failed job
    // instead of a silently skipped suite.
    expect(verify?.if).toBeUndefined();
    const integration = steps().findIndex((step) =>
      /vitest run tests\/integration\//.test(script(step)),
    );
    expect(steps().indexOf(verify as Step)).toBeLessThan(integration);
  });
});

describe("nightly api-fuzz lane caire", () => {
  it("puts caire on PATH before the API starts", () => {
    // content-aware-resize is not excluded from the fuzz, and without caire it
    // answers 503 ENGINE_UNAVAILABLE, which not_a_server_error reports (#6274).
    const fuzz = nightly.jobs["api-fuzz"]?.steps ?? [];
    const action = fuzz.findIndex((step) => step.uses === CAIRE_ACTION);
    const start = fuzz.findIndex((step) => step.name === "Start API server");
    expect(action, "api-fuzz should use the caire action").toBeGreaterThanOrEqual(0);
    expect(start, "api-fuzz should start the API").toBeGreaterThanOrEqual(0);
    expect(action).toBeLessThan(start);
  });
});

describe("nightly integration lanes caire", () => {
  // Extended Matrix + Fuzz and Coverage Report both run tests/integration, and
  // they are the only lanes with FULL_MATRIX and FUZZ on. Without caire the
  // content-aware suites skip there and the run still reports green (#6277).
  for (const job of ["extended-matrix", "coverage-report"]) {
    const jobSteps = () => nightly.jobs[job]?.steps ?? [];
    const integration = () =>
      jobSteps().findIndex((step) => /vitest run\b[^\n]*tests\/integration\//.test(script(step)));

    it(`${job} installs caire and checks it before the integration run`, () => {
      const action = jobSteps().findIndex((step) => step.uses === CAIRE_ACTION);
      const verify = jobSteps().findIndex((step) => /caire -help/.test(script(step)));
      expect(action, `${job} should use the caire action`).toBeGreaterThanOrEqual(0);
      expect(verify, `${job} should check caire before the run`).toBeGreaterThanOrEqual(0);
      expect(jobSteps()[verify]?.if).toBeUndefined();
      expect(integration()).toBeGreaterThanOrEqual(0);
      expect(action).toBeLessThan(verify);
      expect(verify).toBeLessThan(integration());
    });

    it(`${job} gives the content-aware stress fixture the PR shards' caire budget`, () => {
      // Same reason as the PR shards (#6137): caire's default budget for the
      // 12 MP fixture overruns the test's 270s window.
      expect(jobSteps()[integration()]?.env?.CONTENT_AWARE_TIMEOUT_S_PER_MP).toBe("20");
    });
  }
});
