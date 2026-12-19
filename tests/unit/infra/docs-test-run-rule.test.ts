// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * tests/README.md still said "integration (4 shards)" after ci.yml moved to
 * six, and CONTRIBUTING.md told every contributor to run the full suite while
 * the maintainer gate ran a targeted pair (#4334). One rule now lives in both
 * pages. The shard counts are read out of ci.yml rather than restated here, so
 * the next matrix change fails this test instead of drifting the docs again.
 */

const root = path.resolve(import.meta.dirname, "../../..");

interface Job {
  strategy?: { matrix?: { shard?: number[] } };
}

const ci = load(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")) as {
  jobs: Record<string, Job>;
};

function shardCount(job: string): number {
  const shard = ci.jobs[job]?.strategy?.matrix?.shard;
  if (!shard?.length) throw new Error(`could not read the shard matrix for ci.yml job ${job}`);
  return shard.length;
}

const readme = readFileSync(path.join(root, "tests/README.md"), "utf8");
const contributing = readFileSync(path.join(root, "CONTRIBUTING.md"), "utf8");

describe("the test-run rule in tests/README.md and CONTRIBUTING.md", () => {
  it("reads both shard counts out of ci.yml", () => {
    expect(shardCount("test-unit")).toBeGreaterThan(0);
    expect(shardCount("test-integration")).toBeGreaterThan(0);
  });

  it("names the shard counts ci.yml actually runs", () => {
    const match = readme.match(
      /PRs run: lint, typecheck, unit \((\d+) shards\), integration \((\d+) shards\)/,
    );
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(shardCount("test-unit"));
    expect(Number(match?.[2])).toBe(shardCount("test-integration"));
  });

  it("lists the changes that need the full suite instead of a targeted run", () => {
    const section = readme.match(/### What to Run Before a PR\n([\s\S]*?)\n### /)?.[1];
    expect(section).toBeDefined();
    for (const trigger of [
      "tests/setup/",
      "tests/helpers/",
      "vitest.config.ts",
      "pnpm-lock.yaml",
    ]) {
      expect(section).toContain(trigger);
    }
    expect(section).toContain("targeted run");
  });

  it("tells contributors a targeted run is enough for ordinary changes", () => {
    expect(contributing).toContain("tests/setup/");
    expect(contributing).toContain("Anything else is a targeted run");
  });
});
