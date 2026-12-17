// tests/e2e-docker is the only browser suite that runs against a production
// image, so it is the only lane that exercises the API's real
// Content-Security-Policy, static asset content types and proxy routing.
// Without a scheduled job the CSP regression guard added in #2106 only ran
// when someone started a container by hand (#6099). Keep the nightly job
// building the production image, booting it in embedded mode and running the
// spec against it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");

interface Step {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  "continue-on-error"?: boolean | string;
}

interface Job {
  name?: string;
  if?: string;
  "continue-on-error"?: boolean | string;
  "runs-on"?: string;
  "timeout-minutes"?: number;
  env?: Record<string, string>;
  steps?: Step[];
}

interface Workflow {
  on?: Record<string, unknown>;
  jobs?: Record<string, Job>;
}

const workflow = load(
  readFileSync(path.join(root, ".github/workflows/nightly.yml"), "utf8"),
) as Workflow;
const job = workflow.jobs?.["e2e-external"];
const steps = job?.steps ?? [];

function stepMatching(pattern: RegExp): Step {
  const step = steps.find((candidate) => pattern.test(candidate.run ?? ""));
  if (!step) throw new Error(`nightly e2e-external has no step matching ${pattern}`);
  return step;
}

describe("nightly external e2e (#6099)", () => {
  it("runs on the nightly schedule and can't be made to pass on a failure", () => {
    expect(workflow.on?.schedule).toBeDefined();
    expect(job, "nightly.yml has an e2e-external job").toBeDefined();
    expect(job?.if).toBeUndefined();
    expect(job?.["continue-on-error"]).toBeUndefined();
    for (const step of steps) {
      expect(step["continue-on-error"], step.name).toBeUndefined();
    }
  });

  it("frees runner disk before building the production image", () => {
    const buildIndex = steps.findIndex((step) =>
      (step.run ?? "").includes("docker build -f docker/Dockerfile"),
    );
    expect(buildIndex, "a step builds the production image").toBeGreaterThanOrEqual(0);
    const before = steps
      .slice(0, buildIndex)
      .map((step) => step.run ?? "")
      .join("\n");
    expect(before).toContain("sudo rm -rf");
    expect(before).toContain("docker image prune");
  });

  it("boots the image in embedded mode with no forced password change and no egress", () => {
    const start = stepMatching(/docker run/);
    const run = start.run ?? "";
    expect(run).toContain("SKIP_MUST_CHANGE_PASSWORD=true");
    expect(run).toContain("ANALYTICS_ENABLED=false");
    expect(run).toContain("SNAPOTTER_TELEMETRY=0");
    expect(run).not.toContain("DATABASE_URL");
    expect(run).not.toContain("REDIS_URL");
    expect(run).toContain("/api/v1/health");
    expect(run).toContain("docker inspect");
    expect(run).toContain("exit 1");
  });

  it("runs the production CSP spec against the container's base URL", () => {
    const testStep = stepMatching(/playwright test/);
    const run = testStep.run ?? "";
    expect(run).toContain("tests/e2e-docker/pdf-preview-csp.spec.ts");
    expect(run).toContain("--config playwright.analytics.config.ts");
    const baseUrl = testStep.env?.BASE_URL ?? job?.env?.BASE_URL;
    expect(baseUrl).toBe("http://127.0.0.1:1349");
  });

  it("stops the container even when the spec fails", () => {
    const cleanup = steps.find((step) => /docker rm -f/.test(step.run ?? ""));
    expect(cleanup, "a cleanup step removes the container").toBeDefined();
    expect(cleanup?.if).toBe("always()");
  });
});
