// Every entry script decides whether to run main() by comparing process.argv[1]
// with import.meta.url. Node realpaths the entry module, so a path routed through
// a symlink used to make the comparison false and the script exited 0 silently.
// The fixture path also carries a space and a "#" so the old `file://${argv[1]}`
// form cannot match either.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = process.cwd();
const tsx = path.resolve(root, "apps/api/node_modules/.bin/tsx");

type EntryCase = {
  script: string;
  args: string[];
  command?: string;
  env?: NodeJS.ProcessEnv;
  status: number;
  stream: "stdout" | "stderr";
  contains: string;
  /** Needs every workspace's dependencies, which the lean docker test image never installs. */
  fullInstall?: boolean;
};

// The docker test image (docker/Dockerfile.test) installs only the workspaces
// the suite imports, so a script that inventories every package cannot run
// there. Host CI runs these cases on every PR.
const inLeanTestImage = existsSync("/.dockerenv");

const cases: EntryCase[] = [
  {
    script: "scripts/bundle-api.mjs",
    args: ["--help"],
    status: 0,
    stream: "stdout",
    contains: "Usage: node scripts/bundle-api.mjs",
  },
  {
    script: "scripts/check-production-licenses.mjs",
    args: [],
    // `pnpm licenses list` fails on the landing and docs packages it can't find (#5820).
    fullInstall: true,
    status: 0,
    stream: "stdout",
    contains: "Production Node license policy passed",
  },
  {
    script: "scripts/manage-release-notes.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "Usage: manage-release-notes.mjs",
  },
  {
    script: "scripts/release/check-expected-version.mjs",
    args: [],
    status: 2,
    stream: "stderr",
    contains: "Usage: check-expected-version.mjs",
  },
  {
    script: "scripts/sync-published-docs-version.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "Usage: sync-published-docs-version.mjs",
  },
  {
    script: "scripts/sync-dockerhub-version.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "Usage: sync-dockerhub-version.mjs",
  },
  {
    script: "scripts/run-main-e2e.mjs",
    args: ["--plan", "linux", "--core"],
    status: 0,
    stream: "stdout",
    contains: '[["test","--project=chromium"]',
  },
  {
    script: "scripts/run-fuzz-gate.mjs",
    args: ["--help"],
    status: 0,
    stream: "stdout",
    contains: "usage: pnpm test:fuzz",
  },
  {
    script: "scripts/test-coverage/campaign-runner.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "usage: campaign-runner.mjs",
  },
  {
    script: "scripts/trivy-unfixed-gate.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "Usage: trivy-unfixed-gate.mjs",
  },
  {
    // check-parity imports the shared TypeScript i18n sources, so it runs under tsx.
    script: "scripts/i18n/check-parity.mjs",
    args: ["--surface=bogus"],
    command: tsx,
    status: 2,
    stream: "stderr",
    contains: 'Unknown --surface "bogus"',
  },
  {
    script: "scripts/check-audited-lock-markers.mjs",
    args: [],
    status: 2,
    stream: "stderr",
    contains: "Usage: node scripts/check-audited-lock-markers.mjs",
  },
  {
    script: "scripts/api-examples/generate.mjs",
    args: ["--check"],
    status: 0,
    stream: "stdout",
    contains: '"unfilled"',
  },
  {
    // Imports the shared TypeScript i18n sources, so it runs under tsx.
    script: "scripts/i18n/check-release-changelog.mjs",
    args: [],
    command: tsx,
    status: 0,
    stream: "stdout",
    contains: "Release changelog translations are in sync.",
  },
  {
    script: "scripts/update-readme-sponsors.mjs",
    args: [],
    env: { SPONSORS_TOKEN: "" },
    status: 1,
    stream: "stderr",
    contains: "SPONSORS_TOKEN is required",
  },
  {
    script: "scripts/rembg-test-pins.mjs",
    args: [],
    status: 2,
    stream: "stderr",
    contains: "usage: node scripts/rembg-test-pins.mjs",
  },
  {
    // Imports the shared TypeScript tool catalog, so it runs under tsx.
    script: "apps/landing/scripts/generate-redirects.mjs",
    args: [],
    command: tsx,
    status: 0,
    stream: "stdout",
    contains: "redirect lines",
  },
  {
    // The recovery scripts import the API's TypeScript sources, so they run under tsx.
    script: "apps/api/src/scripts/mfa-recover.ts",
    args: ["--help"],
    command: tsx,
    status: 0,
    stream: "stdout",
    contains: "offline account and MFA recovery",
  },
  {
    script: "apps/api/src/scripts/admin-recovery.ts",
    args: ["--help"],
    command: tsx,
    status: 0,
    stream: "stdout",
    contains: "offline account and MFA recovery",
  },
  {
    script: "apps/api/src/mcp/cli.ts",
    args: ["--help"],
    command: tsx,
    status: 0,
    stream: "stderr",
    contains: "SnapOtter MCP stdio server",
  },
  {
    script: "tests/playwright-docs-preview.mjs",
    args: ["--host"],
    status: 1,
    stream: "stderr",
    contains: "Docs preview --host requires a value",
  },
  {
    script: "tests/playwright-api-lifecycle.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "Usage: node tests/playwright-api-lifecycle.mjs",
  },
  {
    script: "tests/benchmark/lib/job-aware.mjs",
    args: ["--bogus"],
    status: 1,
    stream: "stderr",
    contains: "invalid argument --bogus",
  },
  {
    script: "tests/benchmark/perf-suite.mjs",
    args: [],
    status: 2,
    stream: "stderr",
    contains: "unknown command (none)",
  },
  {
    // The QA scripts import the shared TypeScript sources, so they run under tsx.
    // Each is pointed at a closed port so it fails before writing anything.
    script: "tests/qa/verify-ai-install-complete.mts",
    args: [],
    command: tsx,
    env: { QA_BASE_URL: "http://127.0.0.1:1" },
    status: 1,
    stream: "stderr",
    contains: "FAILED:",
  },
  {
    script: "tests/qa/extract-tool-contract.mts",
    args: [],
    command: tsx,
    env: { DATABASE_URL: "postgres://snapotter:snapotter@127.0.0.1:1/snapotter" },
    status: 2,
    stream: "stderr",
    contains: "FATAL:",
  },
  {
    script: "tests/qa/verify-installed-ai-production.mts",
    args: [],
    command: tsx,
    env: { QA_BASE_URL: "", QA_USERNAME: "", QA_PASSWORD: "" },
    status: 1,
    stream: "stderr",
    contains: "QA_BASE_URL is required",
  },
];

let fixtureRoot: string;
let linkedRoot: string;

beforeAll(() => {
  fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-cli-guard-"));
  linkedRoot = path.join(fixtureRoot, "snapotter link #1");
  symlinkSync(root, linkedRoot, "dir");
});

afterAll(() => {
  rmSync(fixtureRoot, { force: true, recursive: true });
});

describe("script entry guards", () => {
  for (const entry of cases) {
    it.skipIf(entry.fullInstall && inLeanTestImage)(
      `runs ${entry.script} when the path goes through a symlink`,
      () => {
        const result = spawnSync(
          entry.command ?? process.execPath,
          [path.join(linkedRoot, entry.script), ...entry.args],
          {
            cwd: linkedRoot,
            encoding: "utf8",
            env: { ...process.env, ...entry.env },
          },
        );

        // Carry the child's output so a wrong exit status says why it exited.
        const output = `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`;
        expect(result.error).toBeUndefined();
        expect(result.status, output).toBe(entry.status);
        expect(result[entry.stream]).toContain(entry.contains);
      },
      30_000,
    );
  }
});
