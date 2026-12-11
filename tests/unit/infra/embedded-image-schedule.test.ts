// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match GitHub expression syntax.
// The embedded lifecycle suite is the only automated proof that the all-in-one
// container boots, restarts without re-running initdb, shuts down cleanly and
// rejects a bad launch. It used to run only when someone pressed the button, so
// every one of those guarantees was enforced by memory (#1132). Keep it
// scheduled, and keep the heavy hosted job body intact.
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const workflowsDir = path.join(root, ".github/workflows");

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
}

interface Workflow {
  on?: Record<string, unknown>;
  jobs?: Record<
    string,
    {
      "runs-on"?: string;
      "timeout-minutes"?: number;
      steps?: WorkflowStep[];
      strategy?: {
        "fail-fast"?: boolean;
        matrix?: { include?: Array<{ arch?: string; runner?: string }> };
      };
    }
  >;
}

function readWorkflow(filename: string): Workflow {
  return load(readFileSync(path.join(workflowsDir, filename), "utf8")) as Workflow;
}

const embedded = readWorkflow("embedded-image.yml");
const nightly = readWorkflow("nightly.yml");

/** Every cron entry, so a future second schedule is still checked. */
function crons(workflow: Workflow): string[] {
  const schedule = workflow.on?.schedule;
  if (!Array.isArray(schedule)) return [];
  return schedule
    .map((entry) => (entry as { cron?: string }).cron)
    .filter((cron): cron is string => typeof cron === "string");
}

describe("embedded image lifecycle schedule (#1132)", () => {
  it("keeps the manual dispatch trigger", () => {
    expect(Object.keys(embedded.on ?? {})).toContain("workflow_dispatch");
  });

  it("runs on a daily schedule as well", () => {
    expect(crons(embedded)).toHaveLength(1);
    expect(crons(embedded)[0]).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });

  it("does not share the nightly run's minute and hour", () => {
    // Two ~8GB builds landing at once is exactly what this offset avoids.
    expect(crons(embedded)).not.toContain(crons(nightly)[0]);
  });

  it("stays the heavy hosted job that frees disk and boots the image", () => {
    const job = embedded.jobs?.["embedded-image"];
    expect(job?.["timeout-minutes"]).toBe(90);
    expect(job?.["runs-on"]).toBe("${{ matrix.runner }}");

    const runs = (job?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(runs).toContain("docker image prune");
    expect(runs).toContain("docker build -f docker/Dockerfile");
    expect(runs).toContain("tests/e2e-docker/embedded-mode.mjs");
  });

  it("boots both shipped architectures before release (#963)", () => {
    // amd64 takes jemalloc's 12-page branch and arm64 the 16-page branch, and
    // the arm64 base is node:22-bookworm, so a green amd64 leg proves nothing
    // about it. release.yml already uses these two runner labels.
    const job = embedded.jobs?.["embedded-image"];
    expect(job?.strategy?.["fail-fast"]).toBe(false);
    expect(job?.strategy?.matrix?.include).toEqual([
      { arch: "amd64", runner: "ubuntu-latest" },
      { arch: "arm64", runner: "ubuntu-24.04-arm" },
    ]);
  });
});
