import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

/**
 * Runs the shared script with stubbed apt and a stub convert that emits a long
 * format list, so the EXR line is far from the end of the producer's output.
 * That is the shape that made `convert -list format | grep -q EXR` racy: grep
 * exits on the match, convert takes SIGPIPE mid-write, and pipefail reports 141
 * (#5697).
 */
function runWithStubConvert(opts: { exr?: boolean; fillerLines?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "image-codecs-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const stubs: Record<string, string> = {
    // The Docker builds are root, so the script installs without sudo.
    id: "echo 0",
    // timeout -k <grace> <budget> cmd...: run cmd as-is.
    timeout: 'shift 3; exec "$@"',
    // Both coder packages resolve, so the EXR probe always runs.
    "apt-cache": "exit 0",
    "apt-get": "exit 0",
    convert: [
      "printf '  PNG  rw-  Portable Network Graphics\\n'",
      opts.exr === false ? "" : "printf '  EXR* rw-  High Dynamic Range\\n'",
      // Well past any pipe buffer, so a grep that exits on the EXR line would
      // close the pipe on the still-writing producer.
      `for _ in $(seq 1 ${opts.fillerLines ?? 4000}); do`,
      "  printf '  ABC  ---   filler filler filler filler filler filler filler filler\\n'",
      "done",
    ]
      .filter(Boolean)
      .join("\n"),
  };
  for (const [name, body] of Object.entries(stubs)) {
    const path = join(bin, name);
    writeFileSync(path, `#!/bin/bash\n${body}\n`);
    chmodSync(path, 0o755);
  }
  const result = spawnSync("bash", [resolve(root, sharedScript), "all"], {
    encoding: "utf8",
    timeout: 30_000,
    env: { PATH: `${bin}:${process.env.PATH}` },
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
  };
}

describe.skipIf(process.platform === "win32")(
  "EXR probe survives a long format list (#5697)",
  () => {
    it("tests a captured format list instead of piping convert into grep -q", () => {
      const script = read(sharedScript);
      expect(script).toMatch(/formats="\$\(convert -list format\)"/);
      expect(script).toMatch(/grep -Eq '[^']*EXR[^']*' <<<"\$formats"/);
      // The old shape lets grep -q close the pipe while convert is still writing.
      expect(script).not.toMatch(/convert -list format\s*\|/);
    });

    it("passes when the EXR coder is listed early in a long output", () => {
      const run = runWithStubConvert({ exr: true });
      expect(run.status, run.output).toBe(0);
    });

    it("still fails when the coder is not listed", () => {
      // Capture-then-test must keep the probe's verdict, not just avoid the race.
      const run = runWithStubConvert({ exr: false });
      expect(run.status, run.output).toBe(1);
    });
  },
);
