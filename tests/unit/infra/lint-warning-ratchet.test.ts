import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collectLintWarnings } from "../../../scripts/lint-warnings.mjs";

/**
 * `pnpm lint` reports warnings without failing, so the count (724 on the day
 * #4194 was filed, 655 when the ratchet landed) grew without anyone noticing.
 * This pins the count per rule over the exact file set the lint gate checks.
 *
 * A rule above its number fails: fix the warning or, when it is intentional,
 * add it to the baseline with a reason in CONTRIBUTING.md. A rule below its
 * number also fails, because a stale allowance lets the next regression hide
 * under it. The file therefore only shrinks. See `node scripts/lint-warnings.mjs`.
 */
const root = path.resolve(import.meta.dirname, "../../..");
const BASELINE = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "lint-warning-baseline.json"), "utf8"),
) as { rules: Record<string, number> };

const report = collectLintWarnings(root) as {
  total: number;
  byRule: Record<string, number>;
  errors: number;
  infos: number;
};

describe("Biome lint warning ratchet", () => {
  it("reports no lint errors in the gate scope", () => {
    expect(report.errors, "a lint error fails pnpm lint on its own; this is a second gate").toBe(0);
  });

  it("keeps every rule at or below its recorded warning count", () => {
    const grown = Object.entries(report.byRule)
      .filter(([rule, count]) => count > (BASELINE.rules[rule] ?? 0))
      .map(([rule, count]) => `${rule}: ${count} warnings, ${BASELINE.rules[rule] ?? 0} allowed`);
    expect(
      grown,
      "fix the warning, or record an intentional one in lint-warning-baseline.json with a reason in CONTRIBUTING.md",
    ).toEqual([]);
  });

  it("lowers the baseline as warnings burn down", () => {
    const stale = Object.entries(BASELINE.rules)
      .filter(([rule, allowed]) => (report.byRule[rule] ?? 0) < allowed)
      .map(
        ([rule, allowed]) => `${rule}: ${report.byRule[rule] ?? 0} warnings, ${allowed} allowed`,
      );
    expect(stale, "lower or delete these entries in lint-warning-baseline.json").toEqual([]);
  });
}, 120_000);
