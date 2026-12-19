// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match GitHub expression and shell interpolation syntax.
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import {
  checkFreshness,
  compareVersions,
  newestInSeries,
  newestStable,
  parseRedisPin,
  parseVersion,
} from "../../../scripts/check-embedded-redis-freshness.mjs";

/**
 * #734 moved the embedded Redis onto a source build, which removed the deb's
 * SBOM/CVE surface and left ARG REDIS_VERSION invisible to Dependabot, so
 * nothing noticed a stale pin (#961). The scheduled freshness workflow is the
 * signal. These assertions keep its Dockerfile contract and its drift verdict
 * honest while staying offline: the workflow itself does the network call.
 */

const root = path.resolve(import.meta.dirname, "../../..");
const dockerfile = readFileSync(path.join(root, "docker/Dockerfile"), "utf8");

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}

interface Workflow {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean };
  jobs?: Record<string, { steps?: WorkflowStep[] }>;
}

function freshnessWorkflow(): Workflow {
  return load(
    readFileSync(path.join(root, ".github/workflows/embedded-redis-freshness.yml"), "utf8"),
  ) as Workflow;
}

const release = (tag_name: string, extra: Record<string, boolean> = {}) => ({
  tag_name,
  draft: false,
  prerelease: false,
  ...extra,
});

function parts(tag: string): number[] {
  const parsed = parseVersion(tag);
  if (!parsed) throw new Error(`${tag} is not a stable version`);
  return parsed;
}

describe("embedded Redis freshness signal", () => {
  it("reads the version and coupled checksum out of the Dockerfile", () => {
    const pin = parseRedisPin(dockerfile);

    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pin.sha256).toMatch(/^[a-f0-9]{64}$/);
    // The ARG is the version actually fetched, not a decorative declaration.
    expect(dockerfile).toContain(
      "https://github.com/redis/redis/releases/download/${REDIS_VERSION}/redis-full.tar.gz",
    );
  });

  it("fails loudly when the Dockerfile shape it depends on changes", () => {
    // A restructured stage that hides the pin must break the signal instead of
    // letting the scheduled job report "fresh" forever.
    expect(() => parseRedisPin("FROM node:22\n")).toThrow(/ARG REDIS_VERSION/);

    const withoutChecksum = dockerfile.replace(
      /echo "[a-f0-9]{64} \*redis\.tar\.gz"[^\n]*\n?/g,
      "",
    );
    expect(() => parseRedisPin(withoutChecksum)).toThrow(/inline sha256/);
  });

  it("compares versions numerically, not as strings", () => {
    expect(compareVersions(parts("8.9.0"), parts("8.10.0"))).toBe(-1);
    expect(compareVersions(parts("8.10.2"), parts("8.10.10"))).toBe(-1);
    expect(compareVersions(parts("v8.12.2"), parts("8.12.2"))).toBe(0);
    expect(parseVersion("8.12-rc3")).toBeNull();
  });

  it("ignores drafts and prereleases when picking the newest stable release", () => {
    const newest = newestStable([
      release("8.10.1"),
      release("8.13-rc1", { prerelease: true }),
      release("8.12.2"),
      release("9.0.0", { draft: true }),
      release("9.0.0-rc1", { prerelease: true }),
    ]);

    expect(newest?.tag).toBe("8.12.2");
  });

  it("flags a stale pin and names the newest patch in its own series", () => {
    const pin = parseRedisPin(dockerfile);
    const result = checkFreshness(pin, [
      release(pin.version),
      release("8.10.5"),
      release("8.12.2"),
      release("8.12-rc3", { prerelease: true }),
    ]);

    expect(result).toEqual({
      status: "stale",
      pinned: pin.version,
      latest: "8.12.2",
      sameSeries: "8.10.5",
    });
  });

  it("passes when the pin is the newest stable release", () => {
    const pin = { version: "8.12.2", sha256: "a".repeat(64) };
    const result = checkFreshness(pin, [release("8.10.5"), release("8.12.2")]);

    expect(result.status).toBe("current");
    expect(result.latest).toBe("8.12.2");
  });

  it("does not fail when the pin leads upstream, and reports an unparseable pin", () => {
    const ahead = checkFreshness({ version: "8.13.0", sha256: "a".repeat(64) }, [
      release("8.12.2"),
    ]);
    expect(ahead.status).toBe("current");

    const unreadable = checkFreshness({ version: "latest", sha256: "a".repeat(64) }, [
      release("8.12.2"),
    ]);
    expect(unreadable.status).toBe("unreadable-pin");
  });

  it("keeps the check scheduled, off the PR path, and pointed at the script", () => {
    const workflow = freshnessWorkflow();
    expect(Object.keys(workflow.on ?? {})).toEqual(["schedule", "workflow_dispatch"]);
    expect(workflow.on?.pull_request).toBeUndefined();
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.concurrency).toEqual({
      group: "embedded-redis-freshness",
      "cancel-in-progress": true,
    });

    const steps = workflow.jobs?.freshness?.steps ?? [];
    const check = steps.find((step) => step.run?.includes("check-embedded-redis-freshness.mjs"));
    expect(check, "the scheduled job must run the freshness script").toBeDefined();
    expect(check?.env?.GITHUB_TOKEN).toBe("${{ secrets.GITHUB_TOKEN }}");

    // Every external action stays pinned to an immutable commit.
    for (const step of steps.filter((entry) => entry.uses?.startsWith("actions/"))) {
      expect(step.uses, `${step.uses} must use an immutable commit`).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it("names only the real newest patch in the pinned series", () => {
    const series = newestInSeries(
      [release("8.9.9"), release("8.10.1"), release("8.10.4"), release("8.11.0")],
      [8, 10, 1],
    );
    expect(series?.tag).toBe("8.10.4");
  });
});
