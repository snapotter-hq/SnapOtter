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

// #5835 and #5896: the first scan matched only `UPPER_CASE` literals, so every
// lowercase, dashed code (the storage faults, `batch-output-missing`,
// `install-lock-perms`) stayed invisible. Match any literal code instead.
const CODE_LITERAL = /code:\s*"([A-Za-z][A-Za-z0-9_-]*)"/g;

/**
 * Codes that never reach a client, so the catalog has no row for them. Zod
 * labels its validation issues `custom`; `duotone` only groups an internal
 * encode fault; the rest fail startup, a migration, or a role bootstrap.
 * The allowlist test below keeps this set honest.
 */
const INTERNAL_ONLY_CODES = new Set([
  "custom",
  "duotone",
  "database-url-unparseable",
  "migration-role-cannot-manage-runtime-role",
  "migration-role-not-owner",
  "runtime-role-superuser",
]);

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

/** The row's status, meaning, and fix cells, or undefined when absent. */
function row(relative: string, code: string): string[] | undefined {
  const line = readFileSync(path.join(ROOT, relative), "utf8")
    .split("\n")
    .find((entry) => entry.startsWith(`| \`${code}\` |`));
  if (line === undefined) return undefined;
  return line
    .split("|")
    .slice(2, 6)
    .map((cell) => cell.trim());
}

function localeCodes(): string[] {
  return SUPPORTED_LOCALES.filter((entry) => entry.code !== "en").map((entry) => entry.code);
}

describe("API error code catalog", () => {
  it("lists every code literal raised under apps/api/src", () => {
    const catalog = readFileSync(CATALOG, "utf8");
    const missing = [...collectCodes()]
      .sort()
      .filter((code) => !INTERNAL_ONLY_CODES.has(code))
      .filter((code) => !catalog.includes(`\`${code}\``));
    expect(missing).toEqual([]);
  });

  it("sees the lowercase, dashed codes the old uppercase scan skipped (#5896)", () => {
    const codes = collectCodes();
    expect(codes.has("batch-output-missing")).toBe(true);
    expect(codes.has("install-lock-perms")).toBe(true);
  });

  it("keeps the internal-only allowlist honest", () => {
    const catalog = readFileSync(CATALOG, "utf8");
    const codes = collectCodes();
    for (const code of INTERNAL_ONLY_CODES) {
      expect(codes.has(code), `${code} is allowlisted but no longer raised`).toBe(true);
      expect(
        catalog.split("\n").some((line) => line.startsWith(`| \`${code}\` |`)),
        `${code} now has a catalog row, so remove it from INTERNAL_ONLY_CODES`,
      ).toBe(false);
    }
  });
});

/**
 * #5896: `batch-output-missing` is a 500 a batch finalize raises, and
 * `install-lock-perms` is a 503 from an AI install whose lock file the server
 * cannot secure. Both carry a status, so the error handler forwards the code to
 * the client unchanged. Document each with a meaning and a next step in English
 * and in all 20 locale copies.
 */
describe("lowercase client-visible codes stay in the catalog (#5896)", () => {
  const codes: Array<{ code: string; status: string }> = [
    { code: "batch-output-missing", status: "500" },
    { code: "install-lock-perms", status: "503" },
  ];

  it("gives each code a row in the English catalog", () => {
    for (const { code, status } of codes) {
      const cells = row("apps/docs/api/errors.md", code);
      expect(cells, `English catalog has no row for ${code}`).toBeDefined();
      expect(cells?.[0], `${code} row status`).toBe(status);
      expect(cells?.[1]?.length, `${code} row meaning`).toBeGreaterThan(0);
      expect(cells?.[2]?.length, `${code} row fix`).toBeGreaterThan(0);
    }
  });

  it("gives each code a row in all 20 locale copies", () => {
    for (const locale of localeCodes()) {
      for (const { code, status } of codes) {
        const relative = `apps/docs/${locale}/api/errors.md`;
        const cells = row(relative, code);
        expect(cells, `${relative} has no row for ${code}`).toBeDefined();
        expect(cells?.[0], `${relative} ${code} row status`).toBe(status);
        expect(cells?.[1]?.length, `${relative} ${code} row meaning`).toBeGreaterThan(0);
        expect(cells?.[2]?.length, `${relative} ${code} row fix`).toBeGreaterThan(0);
      }
    }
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
    for (const locale of localeCodes()) {
      for (const code of storageFaultCodes()) {
        const relative = `apps/docs/${locale}/api/errors.md`;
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
    for (const locale of localeCodes()) {
      for (const cell of chartCells(`apps/docs/${locale}/api/errors.md`)) {
        expect(
          cell,
          `locale "${locale}" names a numeric row limit, which MAX_CHART_DATA_POINTS can change`,
        ).not.toMatch(/\p{Nd}{2,}/u);
      }
    }
  });
});
