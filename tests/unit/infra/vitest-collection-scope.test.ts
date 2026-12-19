import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import vitestConfig from "../../../vitest.config.js";

/**
 * The root vitest config pins collection to explicit roots (issues #947 and
 * #1154); before that, vitest's whole-checkout default glob collected stray
 * files anywhere in the working tree and failed the run on the first one that
 * was not a vitest suite. The cost of an explicit include is the opposite
 * failure: a test file added outside the pinned roots stops running and
 * nothing complains. These assertions make both directions loud.
 */

const root = path.resolve(import.meta.dirname, "../../..");

/** The include contract in vitest.config.ts; filename pattern is vitest's default. */
const VITEST_INCLUDE = [
  "tests/unit/**/*.{test,spec}.?(c|m)[jt]s?(x)",
  "tests/integration/**/*.{test,spec}.?(c|m)[jt]s?(x)",
  "packages/*/tests/**/*.{test,spec}.?(c|m)[jt]s?(x)",
];

/** Directory prefixes those globs collect from. */
const VITEST_ROOTS = [/^tests\/unit\//, /^tests\/integration\//, /^packages\/[^/]+\/tests\//];

/** Test-named trees that run under a Playwright config on purpose, never vitest. */
const PLAYWRIGHT_ROOTS = [/^tests\/e2e[^/]*\//, /^tests\/qa\//];

/** What vitest's default filename pattern matches. */
const TEST_FILENAME = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** Whether vitest's actual include globs would collect a repo-relative path. */
function isCollected(file: string): boolean {
  const include = vitestConfig.test?.include ?? [];
  return include.some((glob) => path.matchesGlob(file, glob));
}

function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 })
    .split("\n")
    .filter(Boolean);
}

describe("vitest collection scope", () => {
  it("collects from the explicit include and nothing else", () => {
    expect(vitestConfig.test?.include).toEqual(VITEST_INCLUDE);
  });

  it("gives every tracked test-named file a collection owner", () => {
    const orphans = trackedFiles().filter((file) => {
      if (!TEST_FILENAME.test(file)) return false;
      if (VITEST_ROOTS.some((prefix) => prefix.test(file))) return false;
      if (PLAYWRIGHT_ROOTS.some((prefix) => prefix.test(file))) return false;
      return true;
    });
    expect(
      orphans,
      "these test files are outside every collected root, so pnpm test silently skips them; " +
        "move them under tests/unit, tests/integration, or packages/<pkg>/tests, or extend " +
        "the include in vitest.config.ts and VITEST_ROOTS in this guard",
    ).toEqual([]);
  });

  it("does not collect a stray test file outside the allowlisted roots", () => {
    // #1154's repro: a gitignored scratch directory holding files whose names
    // match vitest's default pattern. With a denylist they were collected and
    // failed the run; with the allowlist they are invisible to vitest.
    const strays = [
      "twitter/operations/summarize-metrics.test.mjs",
      "twitter/operations/validate-content-bank.test.mjs",
      "scratch-notes.test.mjs",
      "local/dir/nested.test.mjs",
      ".worktrees/fix-1154/tests/unit/scratch.test.ts",
      ".claude/skills/scratch.test.ts",
      ".stryker-tmp/sandbox-1/tests/unit/scratch.test.ts",
      "tests/e2e/scratch.spec.ts",
      "tests/qa/scratch.spec.ts",
    ];
    for (const file of strays) {
      expect(isCollected(file), `${file} must stay outside vitest collection`).toBe(false);
    }
  });

  it("still collects a test file inside every allowlisted root", () => {
    expect(isCollected("tests/unit/example.test.ts")).toBe(true);
    expect(isCollected("tests/integration/tools/example.spec.mjs")).toBe(true);
    expect(isCollected("packages/image-engine/tests/example.test.ts")).toBe(true);
  });
});
