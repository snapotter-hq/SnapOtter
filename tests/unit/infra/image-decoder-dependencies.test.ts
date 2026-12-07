import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const sharedScript = "scripts/install-image-codecs.sh";

function read(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

function workflowJob(workflow: string, name: string, nextName: string): string {
  const start = workflow.indexOf(`  ${name}:\n`);
  const end = workflow.indexOf(`  ${nextName}:\n`, start + name.length + 3);
  expect(start, `${name} should exist in ci.yml`).toBeGreaterThanOrEqual(0);
  expect(end, `${nextName} should follow ${name} in ci.yml`).toBeGreaterThan(start);
  return workflow.slice(start, end);
}

describe("cross-platform image decoder dependencies", () => {
  it("defines the EXR coder and libx265 installs once in a shared script (#4191)", () => {
    const script = read(sharedScript);

    // The probe follows the ImageMagick and distro majors, newest first.
    expect(script).toMatch(
      /for candidate in libmagickcore-6\.q16-7-extra libmagickcore-6\.q16-6-extra/,
    );
    expect(script).toMatch(/for candidate in libx265-199 libx265-209/);
    expect(script).toContain("No supported ImageMagick EXR coder package found");
    expect(script).toContain("convert -list format");

    // Bounded so a degraded mirror cannot hang the caller until its ceiling
    // (#4124), and a failure has to reach the caller's && / if chain.
    expect(script).toContain("timeout -k 30 300 apt-get install -y --no-install-recommends");
    expect(script).toContain("set -euo pipefail");
  });

  it("runs the shared script from the CI action after the apt index refresh (#4777)", () => {
    const action = read(".github/actions/imagemagick-exr/action.yml");
    expect(action).toMatch(/install-image-codecs\.sh"?[\s]+exr/);

    const workflow = read(".github/workflows/ci.yml");
    // The docker build check must run when the script changes.
    expect(workflow).toContain(sharedScript);
    for (const job of [
      workflowJob(workflow, "test-unit", "test-integration"),
      workflowJob(workflow, "test-integration", "test-e2e-smoke"),
    ]) {
      expect(job).toContain("uses: ./.github/actions/imagemagick-exr");
      expect(job).not.toContain("apt-get install -y --no-install-recommends libmagickcore");
      // apt-cache show reads the index the apt-install action refreshes.
      expect(job.indexOf("uses: ./.github/actions/apt-install")).toBeLessThan(
        job.indexOf("uses: ./.github/actions/imagemagick-exr"),
      );
    }
  });

  it("keeps the shared script inside the production build context (#4191)", () => {
    // The production .dockerignore strips scripts/* except an explicit list; a
    // missing negation turns the Dockerfile COPY into a build failure.
    const patterns = read(".dockerignore")
      .split("\n")
      .map((line) => line.trim());
    expect(patterns).toContain("scripts/*");
    expect(patterns).toContain(`!${sharedScript}`);
  });

  it("installs the same coders in production and test containers through the shared script", () => {
    for (const path of ["docker/Dockerfile", "docker/Dockerfile.test"]) {
      const source = read(path);
      const copy = source.indexOf(`COPY ${sharedScript} /usr/local/bin/install-image-codecs.sh`);
      const run = source.indexOf("install-image-codecs.sh all");
      expect(copy, `${path} should COPY the shared script`).toBeGreaterThanOrEqual(0);
      expect(run, `${path} should RUN the shared script`).toBeGreaterThan(copy);

      // The script probes with apt-cache, so its RUN must refresh the index
      // first, the same way the four copies used to.
      const runBlock = source.slice(source.lastIndexOf("RUN ", run), run);
      expect(runBlock, `${path} should refresh the apt index in the same RUN`).toMatch(
        /apt-get .*\bupdate\b/,
      );

      expect(source).not.toContain("apt-cache show libmagickcore");
      expect(source).not.toContain("apt-cache show libx265");
      expect(source).not.toContain("convert -list format");
    }
  });

  it("fails on an unknown mode so a caller's chain stops (#4191)", () => {
    const result = spawnSync("bash", [resolve(root, sharedScript), "bogus"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage: install-image-codecs.sh");
  });
});
