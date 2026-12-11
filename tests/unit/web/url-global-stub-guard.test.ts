import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Assigning onto the real `URL` mutates the constructor jsdom shares across the
// whole worker, and `vi.unstubAllGlobals()` cannot undo it because nothing was
// stubbed. `tests/helpers/jsdom-globals.ts` installs a constructable subclass
// with fresh mocks instead, so this turns "no direct assignment" into an
// invariant rather than a review note (#5690).
const HERE = dirname(fileURLToPath(import.meta.url));
const SELF = "url-global-stub-guard.test.ts";

const MUTATES_REAL_URL = [
  /Object\.assign\(\s*URL\s*,/,
  /\bURL\.createObjectURL\s*=/,
  /\bURL\.revokeObjectURL\s*=/,
  /\bURL\.createObjectURL\s*\?\?=/,
  /\bURL\.revokeObjectURL\s*\?\?=/,
];

function testFiles(): string[] {
  return readdirSync(HERE, { recursive: true })
    .map(String)
    .filter((path) => (path.endsWith(".ts") || path.endsWith(".tsx")) && path !== SELF)
    .sort();
}

describe("web unit tests stub blob URLs instead of mutating the real URL global", () => {
  const files = testFiles();

  it("finds the web unit test files", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("install stubBlobUrls() instead of assigning to URL statics", () => {
    const violations: string[] = [];
    for (const file of files) {
      const lines = readFileSync(join(HERE, file), "utf-8").split("\n");
      lines.forEach((line, i) => {
        if (MUTATES_REAL_URL.some((pattern) => pattern.test(line))) {
          violations.push(`${file}:${i + 1}`);
        }
      });
    }
    expect(violations, "use stubBlobUrls() from tests/helpers/jsdom-globals.ts").toEqual([]);
  });
});
