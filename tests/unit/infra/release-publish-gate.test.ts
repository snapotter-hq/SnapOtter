import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const GATE_ENVIRONMENT = "publish-images";

interface Job {
  needs?: string | string[];
  if?: string;
  environment?: string | { name?: string };
  permissions?: Record<string, string> | string;
}

interface Workflow {
  jobs: Record<string, Job>;
}

function readWorkflow(filename: string): Workflow {
  return load(readFileSync(path.join(root, ".github/workflows", filename), "utf8")) as Workflow;
}

function needsOf(job: Job): string[] {
  if (!job.needs) return [];
  return Array.isArray(job.needs) ? job.needs : [job.needs];
}

function ancestors(workflow: Workflow, name: string): Set<string> {
  const seen = new Set<string>();
  const queue = [...needsOf(workflow.jobs[name])];
  while (queue.length > 0) {
    const next = queue.shift() as string;
    if (seen.has(next)) continue;
    expect(workflow.jobs[next], `${name} needs a missing job ${next}`).toBeDefined();
    seen.add(next);
    queue.push(...needsOf(workflow.jobs[next]));
  }
  return seen;
}

function isGate(job: Job): boolean {
  const environment = typeof job.environment === "string" ? job.environment : job.environment?.name;
  return environment === GATE_ENVIRONMENT;
}

// A job-level always(), !cancelled(), or failure() runs a job even when the
// approval was rejected, which would skip the gate.
const FORCE_RUN = /always\(\)|cancelled\(\)|failure\(\)/;

// A job can write to Docker Hub, GHCR, or Hugging Face if it holds a write
// credential for one of them or pushes an image.
function canPublish(job: Job): boolean {
  const text = JSON.stringify(job);
  const packagesWrite = typeof job.permissions === "object" && job.permissions.packages === "write";
  return (
    packagesWrite ||
    text.includes("secrets.DOCKERHUB_TOKEN") ||
    text.includes("secrets.HF_TOKEN") ||
    text.includes("secrets.DESKTOP_SIGNING_PRIVATE_KEY") ||
    text.includes("secrets.R2_") ||
    text.includes("push=true") ||
    text.includes('"secrets":"inherit"')
  );
}

describe("release publish approval gate (#4329)", () => {
  const release = readWorkflow("release.yml");

  it("finds the jobs that push to Docker Hub, GHCR, and Hugging Face", () => {
    const publishers = Object.keys(release.jobs).filter((name) => canPublish(release.jobs[name]));
    expect(publishers).toEqual(expect.arrayContaining(["docker", "ai-bundles", "manifest"]));
  });

  it("runs every publishing job only after the publish-images approval", () => {
    const ungated = Object.keys(release.jobs).filter((name) => {
      const job = release.jobs[name];
      if (!canPublish(job) || isGate(job)) return false;
      return ![...ancestors(release, name)].some((ancestor) => isGate(release.jobs[ancestor]));
    });
    expect(ungated).toEqual([]);
  });

  it("never force-runs a publishing job or anything it needs past a rejected approval", () => {
    const forced = Object.keys(release.jobs)
      .filter((name) => canPublish(release.jobs[name]))
      .flatMap((name) => [name, ...ancestors(release, name)])
      .filter((name) => FORCE_RUN.test(release.jobs[name].if ?? ""));
    expect(forced).toEqual([]);
  });

  it("asks for approval before the first image push, not after the scan", () => {
    const gates = [...ancestors(release, "docker")].filter((name) => isGate(release.jobs[name]));
    expect(gates).not.toEqual([]);
  });

  it("only uploads AI bundles to Hugging Face when release.yml calls ai-bundles.yml", () => {
    // ai-bundles.yml also runs on dispatch and schedule. Its publish job must
    // stay behind validate-inputs, which only runs for a release call, so the
    // Hugging Face upload can never bypass release.yml's approval.
    const bundles = readWorkflow("ai-bundles.yml");
    const publishers = Object.keys(bundles.jobs).filter((name) => canPublish(bundles.jobs[name]));
    expect(publishers).toContain("publish");
    for (const name of publishers) {
      const chain = ancestors(bundles, name);
      expect(chain.has("validate-inputs"), `${name} must need validate-inputs`).toBe(true);
      for (const ancestor of [name, ...chain]) {
        expect(bundles.jobs[ancestor].if ?? "", `${ancestor} must not force-run`).not.toMatch(
          FORCE_RUN,
        );
      }
    }
    expect(bundles.jobs["validate-inputs"].if).toBe("inputs.release_commit != ''");
  });
});

interface Step {
  name?: string;
  run?: string;
  env?: Record<string, string>;
}

interface DispatchWorkflow extends Workflow {
  on: { workflow_dispatch?: { inputs?: Record<string, { type?: string; default?: unknown }> } };
  jobs: Record<string, Job & { steps?: Step[] }>;
}

describe("desktop runtime publish gate", () => {
  const runtime = load(
    readFileSync(path.join(root, ".github/workflows/desktop-runtime.yml"), "utf8"),
  ) as DispatchWorkflow;

  it("runs only by hand, with publishing off unless asked", () => {
    expect(Object.keys(runtime.on)).toEqual(["workflow_dispatch"]);
    expect(runtime.on.workflow_dispatch?.inputs?.publish).toMatchObject({
      type: "boolean",
      default: false,
    });
  });

  it("has exactly one job that can sign with the release key or upload", () => {
    const publishers = Object.keys(runtime.jobs).filter((name) => canPublish(runtime.jobs[name]));
    expect(publishers).toEqual(["publish"]);
  });

  it("puts that job behind the publish input and the publish-images approval", () => {
    const job = runtime.jobs.publish;
    expect(isGate(job)).toBe(true);
    expect(job.if).toBe("inputs.publish");
    for (const name of ["publish", ...ancestors(runtime, "publish")]) {
      expect(runtime.jobs[name].if ?? "", `${name} must not force-run`).not.toMatch(FORCE_RUN);
    }
  });

  it("uploads to R2 with the bucket credentials and no Hugging Face token", () => {
    const upload = (runtime.jobs.publish.steps ?? []).find((step) =>
      /upload-runtime\.py/.test(step.run ?? ""),
    );
    expect(Object.keys(upload?.env ?? {}).sort()).toEqual([
      "R2_ACCESS_KEY_ID",
      "R2_ACCOUNT_ID",
      "R2_BUCKET",
      "R2_SECRET_ACCESS_KEY",
    ]);
    expect(JSON.stringify(runtime)).not.toMatch(/HF_TOKEN|huggingface/i);
  });

  it("signs with the lockfile's signer and verifies against the shipped keys before uploading", () => {
    const steps = runtime.jobs.publish.steps ?? [];
    const index = (pattern: RegExp) => steps.findIndex((step) => pattern.test(step.run ?? ""));
    const install = index(/npm ci --prefix docker\/desktop\/signer --ignore-scripts/);
    const sign = index(/sign-manifest\.sh/);
    const verify = index(/verify-runtime\.mjs/);
    const upload = index(/upload-runtime\.py/);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(steps[sign].env?.TAURI_CLI).toMatch(
      /docker\/desktop\/signer\/node_modules\/\.bin\/tauri$/,
    );
    expect([install < sign, sign < verify, verify < upload]).toEqual([true, true, true]);
    const run = steps[verify].run ?? "";
    expect(run).toMatch(/release-keys\.json/);
    expect(run).toMatch(/\.current/);
    expect(run).toMatch(/\.next/);
  });
});

describe("desktop installer publish gate", () => {
  const desktop = load(
    readFileSync(path.join(root, ".github/workflows/desktop-release.yml"), "utf8"),
  ) as DispatchWorkflow;

  it("runs only by hand, uploading nothing unless asked", () => {
    expect(Object.keys(desktop.on)).toEqual(["workflow_dispatch"]);
    expect(desktop.on.workflow_dispatch?.inputs?.upload).toMatchObject({
      type: "choice",
      default: "none",
    });
  });

  it("has exactly two jobs that can sign with the release key or upload to R2", () => {
    const publishers = Object.keys(desktop.jobs).filter((name) => canPublish(desktop.jobs[name]));
    expect(publishers).toEqual(["publish-staging", "publish-production"]);
  });

  it("puts each one behind the upload input and its own publish-images approval", () => {
    const conditions = {
      "publish-staging": "inputs.upload != 'none'",
      "publish-production": "inputs.upload == 'production'",
    };
    for (const [name, condition] of Object.entries(conditions)) {
      expect(isGate(desktop.jobs[name]), name).toBe(true);
      expect(desktop.jobs[name].if).toBe(condition);
      for (const job of [name, ...ancestors(desktop, name)]) {
        expect(desktop.jobs[job].if ?? "", `${job} must not force-run`).not.toMatch(FORCE_RUN);
      }
    }
    expect([...ancestors(desktop, "publish-production")]).toContain("publish-staging");
  });
});

describe("desktop pull and live check", () => {
  const read = (file: string) =>
    load(readFileSync(path.join(root, ".github/workflows", file), "utf8")) as DispatchWorkflow;

  it("pulls a release only by hand, after the publish-images approval", () => {
    const pull = read("desktop-pull.yml");
    expect(Object.keys(pull.on)).toEqual(["workflow_dispatch"]);
    expect(Object.keys(pull.jobs)).toEqual(["pull"]);
    expect(isGate(pull.jobs.pull)).toBe(true);
    expect(JSON.stringify(pull)).not.toContain("DESKTOP_SIGNING");
  });

  it("never pulls while a release publishes", () => {
    const group = (job: Job) => (job as { concurrency?: { group?: string } }).concurrency?.group;
    const release = read("desktop-release.yml");
    const names = [
      group(read("desktop-pull.yml").jobs.pull),
      group(release.jobs["publish-staging"]),
      group(release.jobs["publish-production"]),
    ];
    expect(names[0]).toBeTruthy();
    expect(new Set(names).size).toBe(1);
  });

  it("checks the live site every day with no secrets, and only the alarm can write", () => {
    const live = read("desktop-live-check.yml");
    expect(Object.keys(live.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(JSON.stringify(live)).not.toContain("secrets.");
    expect(live.jobs.check.permissions).toBeUndefined();
    expect(live.jobs.alarm.permissions).toEqual({ issues: "write" });
    expect(live.jobs.alarm.if).toBe("failure()");
  });
});

// ubuntu-latest moved to an image without Python 3.11.14 and a runtime publish
// died after hours of building. The tools are tried first, on the same image.
describe("desktop workflow runners", () => {
  const files = readdirSync(path.join(root, ".github/workflows")).filter((f) =>
    f.startsWith("desktop-"),
  );

  it("pins every runner image", () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const text = readFileSync(path.join(root, ".github/workflows", file), "utf8");
      expect(text, file).not.toMatch(/(?:ubuntu|macos|windows)-latest/);
    }
  });

  it.each([
    ["desktop-release.yml", ["publish-staging", "publish-production"]],
    ["desktop-runtime.yml", ["publish"]],
  ])(
    "%s rehearses the publish on the publish jobs' runner before any build",
    (file, publishers) => {
      const wf = load(
        readFileSync(path.join(root, ".github/workflows", file), "utf8"),
      ) as DispatchWorkflow & { jobs: Record<string, { "runs-on": string; steps?: Step[] }> };
      const { tooling } = wf.jobs;
      expect(JSON.stringify(tooling)).toContain("scripts/desktop/rehearse-publish.mjs");
      for (const name of Object.keys(wf.jobs)) {
        if (name !== "tooling") expect([...ancestors(wf, name)], name).toContain("tooling");
      }
      const setups = (job: { steps?: Step[] }) =>
        (job.steps ?? []).flatMap((s) => {
          const { uses, with: args } = s as { uses?: string; with?: unknown };
          return uses?.startsWith("actions/setup-") ? [JSON.stringify([uses, args])] : [];
        });
      for (const name of publishers) {
        expect(wf.jobs[name]["runs-on"], name).toBe(tooling["runs-on"]);
        expect(setups(tooling)).toEqual(expect.arrayContaining(setups(wf.jobs[name])));
      }
    },
  );
});
