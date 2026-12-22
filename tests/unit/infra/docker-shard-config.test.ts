import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = process.cwd();

type Workflow = {
  jobs: Record<
    string,
    {
      strategy?: { matrix?: { shard?: number[] } };
      steps?: { name?: string; run?: string }[];
    }
  >;
};

function testUnitService(): string {
  const compose = readFileSync(resolve(root, "docker/docker-compose.test.yml"), "utf8");
  const start = compose.indexOf("  test-unit:\n");
  const end = compose.indexOf("  test-e2e:\n");
  expect(start, "test-unit service not found").toBeGreaterThanOrEqual(0);
  expect(end, "test-e2e service not found").toBeGreaterThan(start);
  return compose.slice(start, end);
}

function testE2eService(): string {
  const compose = readFileSync(resolve(root, "docker/docker-compose.test.yml"), "utf8");
  const start = compose.indexOf("\n  test-e2e:\n") + 1;
  const end = compose.indexOf("\n  postgres:\n") + 1;
  expect(start, "test-e2e service not found").toBeGreaterThan(0);
  expect(end, "postgres service not found").toBeGreaterThan(start);
  return compose.slice(start, end);
}

describe("docker container suite shard configuration", () => {
  it("selects the docker cost profile and the shared shard argument in test-unit", () => {
    const service = testUnitService();
    expect(service).toMatch(/- VITEST_COST_PROFILE=docker\b/);
    // CostAwareSequencer reads vitest's parsed --shard index/count, so the
    // partition uses the same code path as the host CI shards.
    expect(service).toContain('"--shard=$' + '{VITEST_SHARD:-1/1}"');
  });

  it("matches the nightly docker-e2e matrix shard count to the shard denominator", () => {
    const workflow = load(
      readFileSync(resolve(root, ".github/workflows/nightly.yml"), "utf8"),
    ) as Workflow;
    const job = workflow.jobs["docker-e2e"];
    const shards = job?.strategy?.matrix?.shard ?? [];
    expect(shards.length, "docker-e2e matrix must list its shards").toBeGreaterThan(1);
    // The matrix must cover 1..N once each, or a shard index repeats or vanishes.
    expect(shards).toEqual(Array.from({ length: shards.length }, (_, index) => index + 1));

    const step = job?.steps?.find((candidate) => candidate.name === "Run container test suite");
    const run = step?.run ?? "";
    const match = run.match(/VITEST_SHARD=\$\{\{\s*matrix\.shard\s*\}\}\/(\d+)/);
    expect(match, "nightly docker-e2e passes matrix.shard/<count> as VITEST_SHARD").toBeTruthy();
    expect(
      Number(match?.[1]),
      `docker-e2e matrix has ${shards.length} shards but the run command uses /${match?.[1]}`,
    ).toBe(shards.length);
  });

  it("runs test-e2e with NODE_ENV unset so Vite builds production React", () => {
    const service = testE2eService();
    // Dockerfile.test exports NODE_ENV=test; Vite folds it into the preview
    // build, and a development React build double-invokes StrictMode effects.
    // The sign-pdf handoff then creates two sessions and polls the wrong one.
    expect(service).toContain("env -u NODE_ENV pnpm playwright test --project=chromium ");
    expect(service).toContain("env -u NODE_ENV pnpm playwright test --project=chromium-serial ");
  });

  it("leaves scripts/test-docker.sh unsharded for local runs", () => {
    const script = readFileSync(resolve(root, "scripts/test-docker.sh"), "utf8");
    expect(script).not.toMatch(/VITEST_SHARD\s*=/);
  });
});
