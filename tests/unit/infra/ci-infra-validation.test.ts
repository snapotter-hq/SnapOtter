import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";

/**
 * #4192: the Dockerfiles and ci.yml were only ever checked as strings, so a
 * commented-out line or a step parked in the wrong job still passed. The lint
 * job now runs actionlint, and docker-build validates the Dockerfiles and
 * builds the test image. These assertions read the parsed workflow, and they
 * execute its real change filter, so moving or disconnecting either check
 * fails here instead of only when a substring disappears.
 */

const root = path.resolve(import.meta.dirname, "../../..");

interface Step {
  name?: string;
  id?: string;
  if?: string;
  env?: Record<string, string>;
  run?: string;
}

interface Job {
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  steps?: Step[];
}

interface Workflow {
  jobs: Record<string, Job>;
}

const ci = load(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")) as Workflow;

const scratch = mkdtempSync(path.join(tmpdir(), "ci-docker-filter-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// Runs the real `changes` filter with a git stub that reports the given diff,
// the same way ci-unit-filter.test.ts does for the `unit` output.
function outputsFor(changed: string[], env: Record<string, string> = {}): Record<string, string> {
  const bin = path.join(scratch, "bin");
  const out = path.join(scratch, "output");
  writeFileSync(out, "");
  mkdirSync(bin, { recursive: true });
  const stub = path.join(bin, "git");
  writeFileSync(
    stub,
    `#!/bin/sh\nif [ "$1" = "diff" ]; then printf '%s\\n' ${changed.map((f) => `'${f}'`).join(" ")}; fi\nexit 0\n`,
  );
  chmodSync(stub, 0o755);
  const res = spawnSync(
    "bash",
    ["-c", ci.jobs.changes.steps?.find((s) => s.id === "filter")?.run ?? ""],
    {
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        EVENT_NAME: "push",
        PUSH_BEFORE_SHA: "a".repeat(40),
        GITHUB_OUTPUT: out,
        ...env,
      },
      encoding: "utf8",
    },
  );
  expect(res.status, res.stderr).toBe(0);
  return Object.fromEntries(
    readFileSync(out, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.split("=") as [string, string]),
  );
}

describe("workflow validation (#4192)", () => {
  it("runs a pinned actionlint from the lint job", () => {
    const install = ci.jobs.lint.steps?.find((step) => step.name === "Install actionlint");
    expect(install, "lint must install actionlint").toBeDefined();
    const version = install?.env?.ACTIONLINT_VERSION ?? "";
    // A floating tag (`latest`) or a moving branch is not a pin.
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);

    const script = install?.run ?? "";
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions approves the literal shell expansion
    expect(script).toContain("actionlint_${ACTIONLINT_VERSION}_linux_${asset}.tar.gz");
    expect(script).toContain("sha256sum --check --strict");
    expect(script).toMatch(/x86_64\) asset=amd64; sha=[0-9a-f]{64}/);
    expect(script).toMatch(/aarch64\|arm64\) asset=arm64; sha=[0-9a-f]{64}/);

    const validate = ci.jobs.lint.steps?.find(
      (step) => step.name === "Validate GitHub Actions workflows",
    );
    expect(validate?.run?.trim()).toMatch(/^actionlint(\s|$)/);
    // No condition: a step that only runs sometimes is not a PR gate.
    expect(install?.if).toBeUndefined();
    expect(validate?.if).toBeUndefined();
  });
});

describe("Shell script lint (#1131)", () => {
  it("pins and installs shellcheck for the lint job", () => {
    const install = ci.jobs.lint.steps?.find((step) => step.name === "Install shellcheck");
    expect(install, "lint must install shellcheck").toBeDefined();
    const version = install?.env?.SHELLCHECK_VERSION ?? "";
    // A floating tag (`latest`) or a moving branch is not a pin.
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);

    const script = install?.run ?? "";
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions approves the literal shell expansion
    expect(script).toContain("shellcheck-v${SHELLCHECK_VERSION}.linux.${asset}.tar.gz");
    expect(script).toContain("sha256sum --check --strict");
    expect(script).toMatch(/x86_64\) asset=x86_64; sha=[0-9a-f]{64}/);
    expect(script).toMatch(/aarch64\|arm64\) asset=aarch64; sha=[0-9a-f]{64}/);
    expect(install?.if).toBeUndefined();
  });

  it("lints every docker .sh and the s6 shell services at the default severity", () => {
    const step = ci.jobs.lint.steps?.find((step) => step.name === "Lint shell scripts");
    expect(step, "lint must run shellcheck").toBeDefined();
    const script = step?.run ?? "";
    expect(script).toContain("find docker -name '*.sh' -print0");
    expect(script).toContain("xargs -0 shellcheck\n");
    // A severity flag would let style and info findings back below the gate.
    expect(script).not.toContain("--severity");
    // s6 shebangs are unrecognized, so those files are named and forced to sh.
    expect(script).toContain("shellcheck --shell=sh");
    expect(script).toContain("docker/embedded-lib.sh");
    expect(script).toContain("docker/s6/s6-rc.d/*/run");
    expect(script).toContain("docker/s6/s6-rc.d/*/finish");
    expect(script).toContain("docker/s6/s6-rc.d/postgres-init/up");
    // The execline `up` units are not sh and are excluded, not annotated.
    expect(script).not.toContain("s6-rc.d/*/up");
    expect(step?.if).toBeUndefined();
  });

  // The libs are copied to /usr/local/bin in the image, so shellcheck cannot
  // resolve the `.` argument from the checkout. Each source line carries a
  // repo-relative directive instead, which is also why the s6 command names
  // embedded-lib.sh: a source target must be an input for the directive to
  // resolve without -x.
  it.each([
    [
      "docker/entrypoint.sh",
      ["/usr/local/bin/entrypoint-lib.sh", "/usr/local/bin/embedded-lib.sh"],
    ],
    ["docker/entrypoint-lib.sh", []],
    ["docker/embedded-lib.sh", []],
    ["docker/reseed-ai-venv.sh", ["/usr/local/bin/entrypoint-lib.sh"]],
    ["docker/embedded/postgres-bootstrap.sh", ["/usr/local/bin/embedded-lib.sh"]],
    ["docker/s6/s6-rc.d/postgres/run", ["/usr/local/bin/embedded-lib.sh"]],
    ["docker/s6/s6-rc.d/redis/run", ["/usr/local/bin/embedded-lib.sh"]],
    ["docker/s6/s6-rc.d/snapotter/run", ["/usr/local/bin/embedded-lib.sh"]],
    ["docker/s6/s6-rc.d/snapotter/finish", ["/usr/local/bin/embedded-lib.sh"]],
  ])("pins the image-only sources in %s", (file, expected) => {
    const lines = readFileSync(path.join(root, file), "utf8").split("\n");
    const sources = lines.flatMap((line, index) => {
      const match = line.match(/^\s*\.\s+(\/usr\/local\/bin\/\S+)$/);
      return match ? [{ line: index + 1, path: match[1], directive: lines[index - 1] }] : [];
    });

    expect(sources.map((source) => source.path)).toEqual(expected);
    for (const source of sources) {
      expect(
        source.directive,
        `${file}:${source.line} must pin ${source.path} for shellcheck`,
      ).toBe(`# shellcheck source=docker/${path.posix.basename(source.path)}`);
    }
  });
});

describe("Dockerfile build check (#4192)", () => {
  it("is gated by the changes job's docker output, not by code", () => {
    const job = ci.jobs["docker-build"];
    expect(job, "docker-build job").toBeDefined();
    expect(job?.if).toBe("needs.changes.outputs.docker == 'true'");
    expect([job?.needs ?? []].flat()).toContain("changes");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions output expression
    expect(ci.jobs.changes.outputs?.docker).toBe("${{ steps.filter.outputs.docker }}");
  });

  it("validates both Dockerfiles and builds the test image", () => {
    const steps = ci.jobs["docker-build"]?.steps ?? [];
    const validate = steps.find((step) => step.name === "Validate Dockerfiles");
    expect(
      validate?.run
        ?.trim()
        .split("\n")
        .map((line) => line.trim()),
    ).toEqual([
      "docker build --check -f docker/Dockerfile .",
      "docker build --check -f docker/Dockerfile.test .",
    ]);

    const build = steps.find((step) => step.name === "Build the test image");
    // The test image is the one the docker suite runs; the production image is
    // too large to build on a PR (embedded-image.yml), so --check above covers
    // its structure and the string guards still cover its lines.
    expect(build?.run?.trim()).toBe(
      "docker build -f docker/Dockerfile.test -t snapotter:docker-check .",
    );
    expect(build?.if).toBeUndefined();
  });

  it.each([
    "docker/Dockerfile",
    "docker/Dockerfile.test",
    "docker/entrypoint.sh",
    "docker/feature-manifest.json",
    "pnpm-lock.yaml",
    "package.json",
    "apps/web/package.json",
    "packages/ai/python/install_feature.py",
  ])("runs when %s changes", (file) => {
    expect(outputsFor([file]).docker).toBe("true");
  });

  it.each([
    "README.md",
    "docs/notes.md",
    "apps/web/src/App.tsx",
    "apps/api/src/server.ts",
    "tests/unit/infra/ci-infra-validation.test.ts",
  ])("skips when only %s changes", (file) => {
    expect(outputsFor([file]).docker).toBe("false");
  });

  it("fails open when the base commit is unknown", () => {
    expect(outputsFor([], { EVENT_NAME: "workflow_dispatch", PUSH_BEFORE_SHA: "" }).docker).toBe(
      "true",
    );
  });

  it.each([
    "tests/e2e/__screenshots__/gui-visual-desktop.spec.ts/desktop-home-empty-light-darwin.png",
    "packages/shared/src/tools/image.ts",
    "apps/web/src/pages/home-page.tsx",
  ])("runs the visual lanes when %s changes (#6421)", (file) => {
    expect(outputsFor([file]).visual).toBe("true");
  });

  it("skips the visual lanes for a server-only change", () => {
    expect(outputsFor(["apps/api/src/server.ts"]).visual).toBe("false");
  });
});
