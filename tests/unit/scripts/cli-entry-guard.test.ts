// Every entry script decides whether to run main() by comparing process.argv[1]
// with import.meta.url. Node realpaths the entry module, so a path routed through
// a symlink used to make the comparison false and the script exited 0 silently.
// The fixture path also carries a space and a "#" so the old `file://${argv[1]}`
// form cannot match either.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = process.cwd();
const tsx = path.resolve(root, "apps/api/node_modules/.bin/tsx");

type EntryCase = {
  script: string;
  args: string[];
  command?: string;
  status: number;
  stream: "stdout" | "stderr";
  contains: string;
};

const cases: EntryCase[] = [
  {
    script: "scripts/check-production-licenses.mjs",
    args: [],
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
    script: "scripts/sync-published-docs-version.mjs",
    args: [],
    status: 1,
    stream: "stderr",
    contains: "Usage: sync-published-docs-version.mjs",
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
    it(`runs ${entry.script} when the path goes through a symlink`, () => {
      const result = spawnSync(
        entry.command ?? process.execPath,
        [path.join(linkedRoot, entry.script), ...entry.args],
        {
          cwd: linkedRoot,
          encoding: "utf8",
        },
      );

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(entry.status);
      expect(result[entry.stream]).toContain(entry.contains);
    });
  }
});
