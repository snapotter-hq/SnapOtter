// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match GitHub Actions expression syntax.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";

/**
 * #1034: docs.snapotter.com and the Docker Hub overview previously deployed on
 * every push to main (and on a daily cron checking out main), while
 * snapotter/snapotter:latest moved only after release.yml cleared the
 * publish-images approvals. Container config merged between releases, or
 * sitting behind an unapproved publish-images gate, went live against an older
 * image that could not boot it (#1027).
 *
 * Both workflows now deploy only from published stable release tags, triggered
 * when Release completes cleanly or a GitHub release is published.
 */

const root = path.resolve(import.meta.dirname, "../../..");

interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}

interface Job {
  name?: string;
  if?: string;
  needs?: string | string[];
  steps?: Step[];
}

interface Workflow {
  name?: string;
  on?: {
    push?: unknown;
    pull_request?: unknown;
    release?: { types?: string[] };
    workflow_run?: { workflows?: string[]; types?: string[] };
    schedule?: Array<{ cron?: string }>;
    workflow_dispatch?: {
      inputs?: Record<string, { description?: string; required?: boolean; type?: string }>;
    };
  };
  permissions?: Record<string, string>;
  jobs?: Record<string, Job>;
}

function readWorkflowText(filename: string): string {
  return readFileSync(path.join(root, ".github/workflows", filename), "utf8");
}

function readWorkflow(filename: string): Workflow {
  return load(readWorkflowText(filename)) as Workflow;
}

const scratch = mkdtempSync(path.join(tmpdir(), "release-coupled-deploys-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface GhStubOptions {
  latestTag?: string;
  latestExit?: number;
  releases?: Record<string, { isDraft: boolean; isPrerelease: boolean }>;
}

function runResolveStep(
  script: string,
  inputTag: string,
  stubOptions: GhStubOptions,
): { status: number | null; stdout: string; stderr: string; outputs: Record<string, string> } {
  const caseDir = mkdtempSync(path.join(scratch, "case-"));
  const binDir = path.join(caseDir, "bin");
  const outPath = path.join(caseDir, "github-output");
  const stubStatePath = path.join(caseDir, "state.json");
  mkdirSync(binDir, { recursive: true });
  writeFileSync(outPath, "");
  writeFileSync(stubStatePath, JSON.stringify(stubOptions));

  const ghStub = path.join(binDir, "gh");
  writeFileSync(
    ghStub,
    [
      `#!${process.execPath}`,
      'const fs = require("node:fs");',
      "const state = JSON.parse(fs.readFileSync(process.env.GH_STUB_STATE, 'utf8'));",
      "const args = process.argv.slice(2);",
      'if (args[0] === "api" && args[1] === "repos/snapotter-hq/SnapOtter/releases/latest") {',
      "  if (state.latestExit) { process.stderr.write('no published release\\n'); process.exit(state.latestExit); }",
      "  process.stdout.write(`${state.latestTag ?? ''}\\n`);",
      "  process.exit(0);",
      "}",
      'if (args[0] === "release" && args[1] === "view") {',
      "  const tag = args[2];",
      "  const rel = (state.releases ?? {})[tag];",
      "  if (!rel) { process.stderr.write(`release not found: ${tag}\\n`); process.exit(1); }",
      "  process.stdout.write(`${rel.isDraft}:${rel.isPrerelease}\\n`);",
      "  process.exit(0);",
      "}",
      "process.stderr.write(`unexpected gh call: ${args.join(' ')}\\n`);",
      "process.exit(2);",
    ].join("\n"),
  );
  chmodSync(ghStub, 0o755);

  const res = spawnSync("bash", ["-c", script], {
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: "snapotter-hq/SnapOtter",
      GITHUB_TOKEN: "stub-token",
      GITHUB_OUTPUT: outPath,
      GH_STUB_STATE: stubStatePath,
      INPUT_TAG: inputTag,
    },
    encoding: "utf8",
  });

  const rawOut = readFileSync(outPath, "utf8").trim();
  const outputs = rawOut
    ? Object.fromEntries(
        rawOut.split("\n").map((line) => {
          const eq = line.indexOf("=");
          return [line.slice(0, eq), line.slice(eq + 1)];
        }),
      )
    : {};

  return { status: res.status, stdout: res.stdout, stderr: res.stderr, outputs };
}

const COUPLED_WORKFLOWS = [
  { file: "deploy-docs.yml", jobName: "deploy" },
  { file: "dockerhub-description.yml", jobName: "sync" },
] as const;

describe("release-coupled docs and Docker Hub deploys (#1034)", () => {
  it("keeps workflow_run pointed at the real Release workflow name after aliases publish", () => {
    const release = readWorkflow("release.yml");
    expect(release.name).toBe("Release");
    const publishNeeds = [release.jobs?.["publish-release"]?.needs ?? []].flat();
    expect(publishNeeds).toContain("aliases");
  });

  it.each(COUPLED_WORKFLOWS)(
    "$file never triggers on main pushes or PRs and listens for published releases",
    ({ file, jobName }) => {
      const wf = readWorkflow(file);

      expect(wf.on?.push).toBeUndefined();
      expect(wf.on?.pull_request).toBeUndefined();
      expect(wf.on?.release).toEqual({ types: ["published"] });
      expect(wf.on?.workflow_run).toEqual({
        workflows: ["Release"],
        types: ["completed"],
      });
      expect(wf.on?.workflow_dispatch?.inputs?.tag).toMatchObject({
        required: false,
        type: "string",
      });
      expect(wf.permissions).toEqual({ contents: "read" });

      const job = wf.jobs?.[jobName];
      expect(job, `${file} must define jobs.${jobName}`).toBeDefined();
      expect(job?.if).toContain("github.event.workflow_run.conclusion == 'success'");
      expect(job?.if).toContain(
        "github.event.workflow_run.head_repository.full_name == github.repository",
      );
      expect(job?.if).toContain("!github.event.release.draft");
      expect(job?.if).toContain("!github.event.release.prerelease");
    },
  );

  it("keeps deploy-docs.yml on its daily star-count schedule without rebuilding main", () => {
    const wf = readWorkflow("deploy-docs.yml");
    expect(wf.on?.schedule).toEqual([{ cron: "23 8 * * *" }]);
  });

  it.each(COUPLED_WORKFLOWS)(
    "$file resolves the published release tag before checkout and avoids expression injection",
    ({ file, jobName }) => {
      const wf = readWorkflow(file);
      const steps = wf.jobs?.[jobName]?.steps ?? [];
      const resolveIndex = steps.findIndex((step) => step.id === "release");
      const checkoutIndex = steps.findIndex((step) => step.uses?.startsWith("actions/checkout@"));

      expect(resolveIndex, `${file} must have a step with id: release`).toBeGreaterThanOrEqual(0);
      expect(checkoutIndex, `${file} must check out the repository`).toBeGreaterThan(resolveIndex);

      const resolveStep = steps[resolveIndex];
      expect(resolveStep.env?.GITHUB_TOKEN).toBe("${{ secrets.GITHUB_TOKEN }}");
      expect(resolveStep.env?.INPUT_TAG).toBe("${{ inputs.tag }}");

      const checkoutStep = steps[checkoutIndex];
      expect(checkoutStep.with?.ref).toBe("${{ steps.release.outputs.ref }}");

      for (const step of steps) {
        if (step.uses && !step.uses.startsWith("./")) {
          expect(step.uses, `${file}: ${step.uses} must be SHA-pinned`).toMatch(/@[0-9a-f]{40}$/);
        }
        if (step.run) {
          expect(
            step.run,
            `${file}: step "${step.name ?? step.id}" must pass GitHub expressions through env, not inline in run`,
          ).not.toContain("${{");
        }
      }
    },
  );

  it("refreshes check-live-egress.mjs from the workflow commit after building the release tag", () => {
    // Older release tags such as v2.4.0 predate newer check-live-egress CLI
    // flags (--allow-edge), while scheduled and workflow_run deploys execute the
    // workflow definition from main. Build and deploy the pure release tag first,
    // then run the workflow commit's egress auditor script.
    const wf = readWorkflow("deploy-docs.yml");
    const steps = wf.jobs?.deploy?.steps ?? [];
    const deployIndex = steps.findIndex((step) => step.name === "Deploy to Cloudflare Pages");
    const egressIndex = steps.findIndex(
      (step) => step.name === "Verify the live site loads nothing third-party",
    );
    expect(deployIndex).toBeGreaterThanOrEqual(0);
    expect(egressIndex).toBeGreaterThan(deployIndex);

    const egressStep = steps[egressIndex];
    expect(egressStep.env?.WORKFLOW_SHA).toBe("${{ github.sha }}");
    expect(egressStep.run).toContain(
      'git checkout "${WORKFLOW_SHA}" -- scripts/check-live-egress.mjs',
    );
    const checkoutLine = egressStep.run?.indexOf("git checkout") ?? -1;
    const auditLine = egressStep.run?.indexOf("node scripts/check-live-egress.mjs") ?? -1;
    expect(checkoutLine).toBeGreaterThanOrEqual(0);
    expect(auditLine).toBeGreaterThan(checkoutLine);
  });

  describe.each(COUPLED_WORKFLOWS)("$file tag resolution step", ({ file, jobName }) => {
    function stepScript(): string {
      const wf = readWorkflow(file);
      const script = wf.jobs?.[jobName]?.steps?.find((step) => step.id === "release")?.run;
      expect(script, `${file} is missing steps[id=release].run`).toBeDefined();
      return script ?? "";
    }

    it("resolves the latest published release when no dispatch tag is given", () => {
      // Simulates the unapproved publish-images gate window: v2.5.0 exists as a
      // draft release on a pushed tag, while v2.4.0 is the latest published one.
      const res = runResolveStep(stepScript(), "", {
        latestTag: "v2.4.0",
        releases: {
          "v2.4.0": { isDraft: false, isPrerelease: false },
          "v2.5.0": { isDraft: true, isPrerelease: false },
        },
      });

      expect(res.status, res.stderr).toBe(0);
      expect(res.outputs).toEqual({
        tag: "v2.4.0",
        ref: "refs/tags/v2.4.0",
      });
    });

    it("accepts an explicit published release tag on workflow_dispatch", () => {
      const bare = runResolveStep(stepScript(), "v2.3.0", {
        latestTag: "v2.4.0",
        releases: {
          "v2.3.0": { isDraft: false, isPrerelease: false },
        },
      });
      expect(bare.status, bare.stderr).toBe(0);
      expect(bare.outputs).toEqual({
        tag: "v2.3.0",
        ref: "refs/tags/v2.3.0",
      });

      const qualified = runResolveStep(stepScript(), "refs/tags/v2.3.0", {
        latestTag: "v2.4.0",
        releases: {
          "v2.3.0": { isDraft: false, isPrerelease: false },
        },
      });
      expect(qualified.status, qualified.stderr).toBe(0);
      expect(qualified.outputs).toEqual({
        tag: "v2.3.0",
        ref: "refs/tags/v2.3.0",
      });
    });

    it("refuses a draft release tag even when requested explicitly", () => {
      const res = runResolveStep(stepScript(), "v2.5.0", {
        latestTag: "v2.4.0",
        releases: {
          "v2.5.0": { isDraft: true, isPrerelease: false },
        },
      });

      expect(res.status).not.toBe(0);
      expect(res.stdout + res.stderr).toContain("not a published stable release");
      expect(res.outputs).toEqual({});
    });

    it("refuses prereleases, branch names, and shell metacharacters", () => {
      for (const bad of ["main", "refs/heads/main", "v2.5.0-rc.1", "v2.4.0; id", "2.4.0"]) {
        const res = runResolveStep(stepScript(), bad, {
          latestTag: "v2.4.0",
          releases: {
            "v2.4.0": { isDraft: false, isPrerelease: false },
            "v2.5.0-rc.1": { isDraft: false, isPrerelease: true },
          },
        });
        expect(res.status, `input "${bad}" should fail`).not.toBe(0);
        expect(res.outputs).toEqual({});
      }
    });
  });
});
