import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const text = readFileSync(path.join(root, ".github/workflows/desktop-build.yml"), "utf8");

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

interface Job {
  "runs-on": string;
  env?: Record<string, string>;
  permissions?: unknown;
  environment?: unknown;
  steps: Step[];
}

interface Workflow {
  on: Record<string, unknown> & { pull_request: { paths: string[] }; schedule: unknown[] };
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

const wf = load(text) as Workflow;
const steps = Object.values(wf.jobs).flatMap((job) => job.steps);
const runs = steps.map((step) => step.run ?? "").join("\n");

function stepIndex(job: Job, match: (step: Step) => boolean): number {
  const index = job.steps.findIndex(match);
  expect(index, "step not found").toBeGreaterThanOrEqual(0);
  return index;
}

describe("desktop-build.yml", () => {
  it("runs on desktop and boot-script PRs and every night", () => {
    expect(wf.on.pull_request.paths).toEqual(
      expect.arrayContaining([
        "apps/desktop/**",
        "docker/desktop/**",
        "docker/s6/**",
        "scripts/desktop/**",
      ]),
    );
    expect(wf.on.schedule).toHaveLength(1);
  });

  // The repo is public: anything uploaded from a run is downloadable by
  // anyone, and the app hasn't been announced.
  it("uploads nothing, so no .deb, AppImage or binary leaves the runner", () => {
    for (const step of steps) {
      expect(step.uses ?? "").not.toMatch(
        /upload-artifact|download-artifact|upload-release|release-action|gh-release/u,
      );
    }
    expect(runs).not.toMatch(
      /\bgh release\b|\bdocker push\b|\bimagetools create\b|huggingface|\bcurl\b[^\n]*-T\b/u,
    );
  });

  it("uses only checkout, cache and this repo's own actions, each third-party one pinned to a commit", () => {
    for (const step of steps) {
      if (!step.uses) continue;
      if (step.uses.startsWith("./")) {
        expect(step.uses).toMatch(/^\.\/\.github\/actions\//u);
        continue;
      }
      expect(step.uses).toMatch(/^actions\/(checkout|cache)@[0-9a-f]{40}$/u);
    }
  });

  it("never leaves the job token in the checkout", () => {
    const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkouts.length).toBe(Object.keys(wf.jobs).length);
    for (const step of checkouts) expect(step.with?.["persist-credentials"]).toBe(false);
  });

  it("reads no secrets and gives fork PRs nothing beyond a read-only token", () => {
    expect(text).not.toMatch(/\bsecrets(\.[A-Za-z_]|\[)/u);
    expect(text).not.toMatch(/secrets:\s*inherit/u);
    expect(Object.keys(wf.on).sort()).toEqual(["pull_request", "schedule", "workflow_dispatch"]);
    expect(wf.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(wf.jobs)) {
      expect(job.permissions).toBeUndefined();
      expect(job.environment).toBeUndefined();
    }
  });

  it("runs the real-sandbox Rust tests under the .deb's AppArmor profile", () => {
    const job = wf.jobs["linux-shell"];
    const install = stepIndex(
      job,
      (s) => s.run === "sudo bash apps/desktop/scripts/ci-install-bwrap.sh",
    );
    const tests = stepIndex(job, (s) => s.run === "cargo test");
    expect(install).toBeLessThan(tests);
    expect(job.steps[tests].env?.SNAPOTTER_TEST_BWRAP).toBe("/usr/lib/snapotter/bwrap");
    expect(runs).toContain("bash apps/desktop/scripts/build-linux.sh");
  });

  // tauri-build refuses to compile while a bundle resource is missing, and
  // linux/bwrap is staged, not committed.
  it("stages bwrap before any cargo step on Linux", () => {
    for (const [name, job] of Object.entries(wf.jobs)) {
      if (!job["runs-on"].startsWith("ubuntu-")) continue;
      const firstCargo = job.steps.findIndex((s) =>
        /\bcargo (clippy|test|build)\b/u.test(s.run ?? ""),
      );
      if (firstCargo < 0) continue;
      const stage = job.steps.findIndex(
        (s) => s.run === "bash apps/desktop/scripts/stage-bwrap.sh",
      );
      expect(stage, `${name} stages bwrap`).toBeGreaterThanOrEqual(0);
      expect(stage, `${name} stages bwrap first`).toBeLessThan(firstCargo);
    }
  });

  it("builds nothing with the fleet-test hooks", () => {
    expect(runs).not.toContain("--fleet");
    expect(runs).not.toContain("fleet-test");
  });

  it("cross-checks the shell's manifest verdicts against the reference verifier", () => {
    const job = wf.jobs["manifest-cross-check"];
    const signer = stepIndex(job, (s) =>
      (s.run ?? "").includes("npm ci --prefix docker/desktop/signer"),
    );
    const gen = stepIndex(job, (s) =>
      (s.run ?? "").includes("node apps/desktop/scripts/manifest-cross-check.mjs"),
    );
    const check = stepIndex(job, (s) =>
      (s.run ?? "").includes("agrees_with_the_reference_verifier"),
    );
    expect(signer).toBeLessThan(gen);
    expect(gen).toBeLessThan(check);
    expect(job.steps[check].run).toContain("SNAPOTTER_MANIFEST_CROSS_CHECK_DIR=");
    expect(job.steps[check].run).toContain("--ignored");
  });

  it("boot-smokes an exported runtime under bwrap", () => {
    const job = wf.jobs["linux-boot-smoke"];
    const install = stepIndex(
      job,
      (s) => s.run === "sudo bash apps/desktop/scripts/ci-install-bwrap.sh",
    );
    const smoke = stepIndex(job, (s) => (s.run ?? "").includes("bwrap-boot-smoke.sh"));
    expect(install).toBeLessThan(smoke);
  });

  it("builds and checks the macOS .dmg on Apple Silicon", () => {
    const job = wf.jobs.macos;
    expect(job["runs-on"]).toMatch(/^macos-\d+$/u);
    const page = stepIndex(job, (s) => s.run === "pnpm --filter @snapotter/desktop build");
    const sidecars = stepIndex(job, (s) =>
      (s.run ?? "").includes("apps/desktop/scripts/fetch-macos-sidecars.sh"),
    );
    const firstCargo = stepIndex(job, (s) => /\bcargo (clippy|test|build)\b/u.test(s.run ?? ""));
    const tests = stepIndex(job, (s) => s.run === "cargo test --lib backend::macos");
    const build = stepIndex(job, (s) =>
      (s.run ?? "").includes("apps/desktop/scripts/build-macos.sh"),
    );
    // tauri-build refuses to compile while an externalBin or frontendDist is missing.
    expect(page).toBeLessThan(firstCargo);
    expect(sidecars).toBeLessThan(firstCargo);
    expect(tests).toBeLessThan(build);
  });

  // Developer ID signing and notarization are the release workflow's, behind
  // the owner's approval. Here the .dmg must stay ad hoc signed.
  it("signs the macOS build ad hoc only", () => {
    const job = wf.jobs.macos;
    const envs = [job.env ?? {}, ...job.steps.map((s) => s.env ?? {})];
    for (const env of envs) {
      expect(Object.keys(env).filter((k) => /^(APPLE_|RELEASE$)/u.test(k))).toEqual([]);
    }
    const jobRuns = job.steps.map((s) => s.run ?? "").join("\n");
    expect(jobRuns).not.toMatch(/\bRELEASE=1\b|notarytool|stapler|APPLE_SIGNING_IDENTITY/u);
  });
});
