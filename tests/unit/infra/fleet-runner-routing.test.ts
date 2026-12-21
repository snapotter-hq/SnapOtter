import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

// Self-hosted fleet runners on a public repo (#4965). A fork PR that lands on
// one runs arbitrary code on a shared host, so these tests evaluate the
// routing expressions against the event shapes GitHub sends rather than only
// matching their text.

const root = path.resolve(import.meta.dirname, "../../..");
const workflowsDir = path.join(root, ".github/workflows");
const FLEET_LABEL = "snapotter-fleet";
// A small runner of its own for the needs-only gate jobs, so they never queue
// behind heavy jobs on the fleet runners.
const GATE_LABEL = "snapotter-gate";
const GATE_JOBS = [
  "ai-sidecar-python-result",
  "ai-sidecar-rembg-result",
  "test-integration-result",
  "test-unit-result",
];

interface Step {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
}

interface Job {
  name?: string;
  "runs-on"?: string | string[];
  needs?: string | string[];
  outputs?: Record<string, string>;
  services?: Record<string, { ports?: (string | number)[] }>;
  steps?: Step[];
}

interface Workflow {
  on?: unknown;
  jobs: Record<string, Job>;
}

function readWorkflow(filename: string): Workflow {
  return load(readFileSync(path.join(workflowsDir, filename), "utf8")) as Workflow;
}

function unwrap(expression: string): string {
  const match = expression.match(/^\$\{\{\s*([\s\S]+?)\s*\}\}$/);
  if (!match) throw new Error(`not a single expression: ${expression}`);
  return match[1];
}

// Evaluates the subset of the Actions expression language these workflows use
// (property paths, string literals, ==, !=, &&, ||, parentheses, fromJSON,
// format and endsWith).
// Unknown properties resolve to null, the way GitHub resolves them.
function evaluate(expression: string, context: Record<string, unknown>): unknown {
  const tokens = expression.match(/'(?:[^']|'')*'|==|!=|&&|\|\||[()]|[A-Za-z_][\w.-]*|\S/g) ?? [];
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const lookup = (pathExpr: string): unknown =>
    pathExpr.split(".").reduce<unknown>((value, key) => {
      if (value && typeof value === "object" && key in value) {
        return (value as Record<string, unknown>)[key];
      }
      return null;
    }, context);

  const truthy = (value: unknown) =>
    !(value === null || value === false || value === "" || value === 0);
  const looseEqual = (a: unknown, b: unknown) =>
    typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : a === b;

  function primary(): unknown {
    const token = next();
    if (token === "(") {
      const value = or();
      if (next() !== ")") throw new Error("expected )");
      return value;
    }
    if (token.startsWith("'")) return token.slice(1, -1).replace(/''/g, "'");
    if (token === "true") return true;
    if (token === "false") return false;
    if (token === "fromJSON" || token === "format" || token === "endsWith") {
      if (next() !== "(") throw new Error(`expected ( after ${token}`);
      const args = [or()];
      while (peek() === ",") {
        next();
        args.push(or());
      }
      if (next() !== ")") throw new Error(`expected ) after ${token}`);
      const text = (value: unknown) => (value === null ? "" : String(value));
      if (token === "fromJSON") return JSON.parse(text(args[0]));
      if (token === "endsWith") {
        return text(args[0]).toLowerCase().endsWith(text(args[1]).toLowerCase());
      }
      return text(args[0]).replace(/\{(\d+)\}/g, (_m, i) => text(args[Number(i) + 1]));
    }
    if (/^[A-Za-z_]/.test(token)) return lookup(token);
    throw new Error(`unexpected token ${token}`);
  }
  function comparison(): unknown {
    let left = primary();
    while (peek() === "==" || peek() === "!=") {
      const op = next();
      const right = primary();
      left = op === "==" ? looseEqual(left, right) : !looseEqual(left, right);
    }
    return left;
  }
  function and(): unknown {
    let left = comparison();
    while (peek() === "&&") {
      next();
      const right = comparison();
      left = truthy(left) ? right : left;
    }
    return left;
  }
  function or(): unknown {
    let left = and();
    while (peek() === "||") {
      next();
      const right = and();
      left = truthy(left) ? left : right;
    }
    return left;
  }

  const result = or();
  if (pos !== tokens.length) throw new Error(`trailing tokens in ${expression}`);
  return result;
}

const REPO = "snapotter-hq/SnapOtter";

// Even by default: with FLEET_PR_SHARE unset, only even-numbered PRs use the fleet.
function pullRequest(headRepo: string, author = "snapotter-hq", number = 4970) {
  return {
    github: {
      event_name: "pull_request",
      ref: "refs/pull/1/merge",
      repository: REPO,
      event: {
        pull_request: { number, head: { repo: { full_name: headRepo } }, user: { login: author } },
      },
    },
    vars: {},
  };
}

const EVENTS: Record<string, { context: Record<string, unknown>; fleet: boolean }> = {
  "push to main": {
    context: { github: { event_name: "push", ref: "refs/heads/main", repository: REPO }, vars: {} },
    fleet: true,
  },
  "same-repo PR": { context: pullRequest(REPO), fleet: true },
  "odd same-repo PR (FLEET_PR_SHARE unset means even)": {
    context: pullRequest(REPO, "snapotter-hq", 4971),
    fleet: false,
  },
  "odd same-repo PR with FLEET_PR_SHARE=even": {
    context: { ...pullRequest(REPO, "snapotter-hq", 5083), vars: { FLEET_PR_SHARE: "even" } },
    fleet: false,
  },
  "odd same-repo PR with FLEET_PR_SHARE=all": {
    context: { ...pullRequest(REPO, "snapotter-hq", 4971), vars: { FLEET_PR_SHARE: "all" } },
    fleet: true,
  },
  "even same-repo PR with FLEET_PR_SHARE=none": {
    context: { ...pullRequest(REPO, "snapotter-hq", 4970), vars: { FLEET_PR_SHARE: "none" } },
    fleet: false,
  },
  "even fork PR with FLEET_PR_SHARE=all": {
    context: {
      ...pullRequest("someone/SnapOtter", "someone", 4970),
      vars: { FLEET_PR_SHARE: "all" },
    },
    fleet: false,
  },
  "Dependabot PR with FLEET_PR_SHARE=all": {
    context: { ...pullRequest(REPO, "dependabot[bot]", 4970), vars: { FLEET_PR_SHARE: "all" } },
    fleet: false,
  },
  "push to main with FLEET_PR_SHARE=none": {
    context: {
      github: { event_name: "push", ref: "refs/heads/main", repository: REPO },
      vars: { FLEET_PR_SHARE: "none" },
    },
    fleet: true,
  },
  "fork PR": { context: pullRequest("someone/SnapOtter", "someone"), fleet: false },
  "fork PR from a fork named like the repo's owner": {
    context: pullRequest("snapotter-hq-fork/SnapOtter", "someone"),
    fleet: false,
  },
  "fork PR with the head repo missing (deleted fork)": {
    context: {
      github: {
        event_name: "pull_request",
        ref: "refs/pull/1/merge",
        repository: REPO,
        event: { pull_request: { head: { repo: null }, user: { login: "someone" } } },
      },
      vars: {},
    },
    fleet: false,
  },
  "Dependabot PR from a branch of this repo": {
    context: pullRequest(REPO, "dependabot[bot]"),
    fleet: false,
  },
  "push to a non-main ref": {
    context: {
      github: { event_name: "push", ref: "refs/heads/feature", repository: REPO },
      vars: {},
    },
    fleet: false,
  },
  "workflow_dispatch on main": {
    context: {
      github: { event_name: "workflow_dispatch", ref: "refs/heads/main", repository: REPO },
      vars: {},
    },
    fleet: false,
  },
  merge_group: {
    context: {
      github: {
        event_name: "merge_group",
        ref: "refs/heads/gh-readonly-queue/main/pr-1",
        repository: REPO,
      },
      vars: {},
    },
    fleet: false,
  },
  "pull_request_target from a fork": {
    context: {
      github: {
        event_name: "pull_request_target",
        ref: "refs/heads/main",
        repository: REPO,
        event: {
          pull_request: { head: { repo: { full_name: REPO } }, user: { login: "someone" } },
        },
      },
      vars: {},
    },
    fleet: false,
  },
  "push to main with FLEET_RUNNERS=off": {
    context: {
      github: { event_name: "push", ref: "refs/heads/main", repository: REPO },
      vars: { FLEET_RUNNERS: "off" },
    },
    fleet: false,
  },
  "same-repo PR with FLEET_RUNNERS=off": {
    context: { ...pullRequest(REPO), vars: { FLEET_RUNNERS: "off" } },
    fleet: false,
  },
};

const ci = readWorkflow("ci.yml");
const fleetOutput = ci.jobs.changes.outputs?.fleet ?? "";

function routedJobs(workflow: Workflow): [string, Job][] {
  return Object.entries(workflow.jobs).filter(([, job]) => {
    const runsOn = JSON.stringify(job["runs-on"] ?? "");
    return runsOn.includes(FLEET_LABEL) || runsOn.includes(GATE_LABEL);
  });
}

// Every routed job but `changes` reads the decision from its output; `changes`
// inlines the same condition because a job can't read its own outputs.
const jobsReadingFleetOutput = routedJobs(ci).filter(([id]) => id !== "changes");

function resolveRunsOn(job: Job, fleet: boolean): unknown {
  const runsOn = job["runs-on"];
  if (typeof runsOn !== "string") return runsOn;
  return evaluate(unwrap(runsOn), {
    needs: { changes: { outputs: { fleet: String(fleet) } } },
  });
}

describe("self-hosted fleet runner routing (#4965)", () => {
  it.each(Object.entries(EVENTS))(
    "%s resolves the fleet output correctly",
    (_name, { context, fleet }) => {
      // Job outputs are strings, so the routed jobs compare against 'true'.
      expect(String(evaluate(unwrap(fleetOutput), context))).toBe(String(fleet));
    },
  );

  it.each([...Array(10).keys()])(
    "a same-repo PR ending in %i goes to the fleet only when even (FLEET_PR_SHARE unset)",
    (digit) => {
      const context = pullRequest(REPO, "snapotter-hq", 5000 + digit);
      expect(String(evaluate(unwrap(fleetOutput), context))).toBe(String(digit % 2 === 0));
      const changesRunsOn = evaluate(unwrap(String(ci.jobs.changes["runs-on"])), context);
      expect(changesRunsOn).toEqual(
        digit % 2 === 0 ? ["self-hosted", FLEET_LABEL] : "ubuntu-latest",
      );
    },
  );

  it.each(Object.entries(EVENTS))(
    "%s puts the Changes job on the same side as the fleet output",
    (_name, { context, fleet }) => {
      const resolved = evaluate(unwrap(String(ci.jobs.changes["runs-on"])), context);
      expect(resolved).toEqual(fleet ? ["self-hosted", FLEET_LABEL] : "ubuntu-latest");
    },
  );

  it("routes every CI job, so a trusted run never waits in the hosted queue", () => {
    // Hosted capacity for this account can drop to a single job; any job left
    // hosted, an aggregator included, would hold every merge behind it.
    // The exceptions are the PR visual comparisons: the committed baselines
    // were rendered on the hosted OS images (Ubuntu 24.04 for linux,
    // macos-latest for darwin), and the fleet's OS releases draw fonts
    // differently, so they have to stay hosted (#1873, #6421).
    const HOSTED_ONLY = new Set(["e2e-visual-pr", "e2e-visual-pr-darwin"]);
    expect(
      routedJobs(ci)
        .map(([id]) => id)
        .sort(),
    ).toEqual(
      Object.keys(ci.jobs)
        .filter((id) => !HOSTED_ONLY.has(id))
        .sort(),
    );
  });

  it.each(routedJobs(ci).filter(([, job]) => job.services))(
    "%s publishes its service ports on random host ports",
    (_id, job) => {
      // The fleet host runs its own dev Postgres and Redis on 5432 and 6379,
      // and two fleet jobs can run at once.
      for (const service of Object.values(job.services ?? {})) {
        for (const port of service.ports ?? []) {
          expect(String(port)).toMatch(/^\d+$/);
        }
      }
    },
  );

  it.each(jobsReadingFleetOutput)(
    "%s never resolves to the fleet label for a fork PR",
    (_id, job) => {
      const needs = [job.needs ?? []].flat();
      expect(needs).toContain("changes");
      const forkFleet = String(evaluate(unwrap(fleetOutput), EVENTS["fork PR"].context)) === "true";
      const resolved = resolveRunsOn(job, forkFleet);
      expect(typeof resolved).toBe("string");
      expect(String(resolved)).toMatch(/^ubuntu-/);
    },
  );

  it.each(jobsReadingFleetOutput)(
    "%s resolves to exactly its self-hosted labels when allowed",
    (id, job) => {
      const label = GATE_JOBS.includes(id) ? GATE_LABEL : FLEET_LABEL;
      expect(resolveRunsOn(job, true)).toEqual(["self-hosted", label]);
    },
  );

  // `playwright install-deps` reads Playwright's per-OS package list, which
  // does not resolve on the Ubuntu 26.04 image `ubuntu-latest` now hands out
  // (#5958): several font packages are gone and the step exits 100 before a
  // spec runs. Pin the hosted fallback to 24.04 so the required e2e checks
  // stay meaningful until Playwright ships a 26.04 list.
  const PLAYWRIGHT_JOBS = [
    "test-e2e-smoke",
    "test-e2e-mobile-smoke",
    "test-e2e-landing",
    "test-e2e-docs",
  ];

  it.each(PLAYWRIGHT_JOBS)(
    "%s pins the hosted runner image to ubuntu-24.04, not ubuntu-latest",
    (id) => {
      const job = ci.jobs[id];
      expect(job).toBeDefined();
      expect(resolveRunsOn(job, false)).toBe("ubuntu-24.04");
    },
  );

  it.each(routedJobs(ci))("%s skips every sudo step on a self-hosted runner", (_id, job) => {
    // The fleet runner user has no passwordless sudo; the host carries CI's
    // packages instead. The condition has to be the env guard itself, or a
    // conjunction that starts with it: a suffix like the caire cache-hit test
    // can only narrow when the step runs, never reach the fleet (#4444).
    const sudoSteps = (job.steps ?? []).filter(
      (step) =>
        /\bsudo\b/.test(step.run ?? "") ||
        // playwright-install skips its sudo half itself on self-hosted
        // runners (RUNNER_ENVIRONMENT; tested in visual-baselines-pr.test.ts).
        ["apt-install", "imagemagick-exr", "doc-binaries"].some((action) =>
          (step.uses ?? "").endsWith(`/actions/${action}`),
        ),
    );
    for (const step of sudoSteps) {
      const condition = step.if ?? "";
      expect(
        condition === "runner.environment == 'github-hosted'" ||
          condition.startsWith("runner.environment == 'github-hosted' && "),
        `${step.name ?? step.uses}: ${condition}`,
      ).toBe(true);
    }
  });

  it.each(GATE_JOBS)("%s is a needs-only gate that fits the small gate runner", (id) => {
    const job = ci.jobs[id];
    expect([job.needs ?? []].flat().length).toBeGreaterThan(1);
    // No checkout, no actions: only a shell check of the needs results.
    expect((job.steps ?? []).every((step) => step.run && !step.uses)).toBe(true);
  });

  it("only ci.yml routes jobs to the fleet", () => {
    // Release, publish and bundle workflows run with secrets and must never
    // land on a shared self-hosted host through this label.
    const others = readdirSync(workflowsDir)
      .filter((file) => /\.ya?ml$/.test(file) && file !== "ci.yml")
      .filter((file) => {
        const text = readFileSync(path.join(workflowsDir, file), "utf8");
        return text.includes(FLEET_LABEL) || text.includes(GATE_LABEL);
      });
    expect(others).toEqual([]);
  });
});
