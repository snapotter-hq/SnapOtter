// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

/**
 * Every stable `code` the API raises must have a row in the error catalog.
 * A code added to apps/api/src without a docs entry fails here, so the page
 * cannot fall behind the source.
 */

const ROOT = path.resolve(__dirname, "../../..");
const API_SRC = path.join(ROOT, "apps/api/src");
const CATALOG = path.join(ROOT, "apps/docs/api/errors.md");
const CODE_LITERAL = /code:\s*"([A-Z][A-Z_]+)"/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(full);
      return entry.name.endsWith(".ts") ? [full] : [];
    });
}

function collectCodes(): Set<string> {
  const codes = new Set<string>();
  for (const file of sourceFiles(API_SRC)) {
    for (const match of readFileSync(file, "utf8").matchAll(CODE_LITERAL)) {
      codes.add(match[1]);
    }
  }
  return codes;
}

describe("API error code catalog", () => {
  it("lists every code literal raised under apps/api/src", () => {
    const catalog = readFileSync(CATALOG, "utf8");
    const missing = [...collectCodes()].sort().filter((code) => !catalog.includes(`\`${code}\``));
    expect(missing).toEqual([]);
  });
});

/**
 * #5835: the storage fault codes are lowercase with dashes, so the uppercase
 * literal scan above never saw them and the catalog could drop all six without
 * a failure. The set lives in object-storage.ts; read it from there so a code
 * added to the source, or removed from the page, fails here.
 */
describe("storage fault codes stay in the catalog (#5835)", () => {
  const STORAGE_SOURCE = path.join(API_SRC, "lib/object-storage.ts");
  const STORAGE_SET = /STORAGE_FAULT_CODES[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/;

  const storageFaultCodes = (): string[] => {
    const match = readFileSync(STORAGE_SOURCE, "utf8").match(STORAGE_SET);
    expect(match, "object-storage.ts no longer defines STORAGE_FAULT_CODES").not.toBeNull();
    return [...(match?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((entry) => entry[1]);
  };

  /** The row's code, status, meaning, and fix cells, or undefined when absent. */
  const row = (relative: string, code: string): string[] | undefined => {
    const line = readFileSync(path.join(ROOT, relative), "utf8")
      .split("\n")
      .find((entry) => entry.startsWith(`| \`${code}\` |`));
    if (line === undefined) return undefined;
    return line
      .split("|")
      .slice(2, 6)
      .map((cell) => cell.trim());
  };

  it("reads the six storage codes from the source of truth", () => {
    expect(storageFaultCodes().sort()).toEqual([
      "disk-free-floor",
      "storage-full",
      "storage-not-writable",
      "storage-unavailable",
      "storage-write-failed",
      "workspace-cap",
    ]);
  });

  it("gives every storage code a 503 row in the English catalog", () => {
    for (const code of storageFaultCodes()) {
      const cells = row("apps/docs/api/errors.md", code);
      expect(cells, `English catalog has no row for ${code}`).toBeDefined();
      expect(cells?.[0], `${code} row status`).toBe("503");
      expect(cells?.[1]?.length, `${code} row meaning`).toBeGreaterThan(0);
      expect(cells?.[2]?.length, `${code} row fix`).toBeGreaterThan(0);
    }
  });

  it("gives every storage code a 503 row in all 20 locale copies", () => {
    const codes = storageFaultCodes();
    for (const locale of SUPPORTED_LOCALES.filter((entry) => entry.code !== "en")) {
      for (const code of codes) {
        const relative = `apps/docs/${locale.code}/api/errors.md`;
        const cells = row(relative, code);
        expect(cells, `${relative} has no row for ${code}`).toBeDefined();
        expect(cells?.[0], `${relative} ${code} row status`).toBe("503");
        expect(cells?.[1]?.length, `${relative} ${code} row meaning`).toBeGreaterThan(0);
        expect(cells?.[2]?.length, `${relative} ${code} row fix`).toBeGreaterThan(0);
      }
    }
  });
});

/**
 * #5764: MAX_CHART_DATA_POINTS is a runtime limit (#4383), so the API
 * reference row must not name a fixed row count. A server with a raised or
 * unlimited cap would otherwise contradict its own docs. The English row names
 * "the server's data point cap" instead, and every locale copy follows.
 */
describe("CHART_DATA_INVALID row under a configurable cap (#5764)", () => {
  const chartCells = (relative: string): string[] => {
    const line = readFileSync(path.join(ROOT, relative), "utf8")
      .split("\n")
      .find((entry) => entry.startsWith("| `CHART_DATA_INVALID` |"));
    expect(line, `${relative} has no CHART_DATA_INVALID row`).toBeDefined();
    // Cells are "", code, status, meaning, fix, "". Skip the status code so a
    // "400" cannot trip the digit check.
    return (line ?? "").split("|").slice(3, 5);
  };

  it("states no fixed row count in the English meaning or fix cell", () => {
    for (const cell of chartCells("apps/docs/api/errors.md")) {
      expect(
        cell,
        "the CHART_DATA_INVALID row names a numeric row limit, which MAX_CHART_DATA_POINTS can change",
      ).not.toMatch(/\p{Nd}{2,}/u);
    }
  });

  it("still points the reader at the configured cap", () => {
    const [meaning] = chartCells("apps/docs/api/errors.md");
    expect(meaning).toMatch(/cap/i);
  });

  it("states no fixed row count in any of the 20 locale copies", () => {
    for (const locale of SUPPORTED_LOCALES.filter((entry) => entry.code !== "en")) {
      for (const cell of chartCells(`apps/docs/${locale.code}/api/errors.md`)) {
        expect(
          cell,
          `locale "${locale.code}" names a numeric row limit, which MAX_CHART_DATA_POINTS can change`,
        ).not.toMatch(/\p{Nd}{2,}/u);
      }
    }
  });
});
