// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURE_BUNDLES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

/**
 * The Feature Bundles table shipped seven rows while FEATURE_BUNDLES had eight:
 * `inpaint-hq`, the largest bundle at 5-7 GB, was missing from the docs until
 * #1046 added it (#1045). Nothing tied the table to the source of truth, so the
 * next bundle could drift the same way.
 *
 * English source only. Translated copies keep the backticked bundle id but
 * translate the prose, so the id set is the part every locale can share.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const source = readFileSync(join(root, "apps/docs/api/ai.md"), "utf8");

/** Rows of the first table after the Feature Bundles heading, keyed by bundle id. */
function bundleRows(doc: string): Map<string, string[]> {
  const start = doc.indexOf("## Feature Bundles");
  expect(start, "no Feature Bundles section").toBeGreaterThan(-1);
  const rows = new Map<string, string[]>();
  let inTable = false;
  for (const line of doc.slice(start).split("\n")) {
    if (line.startsWith("| Bundle |")) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    // A blank line or prose ends the table; later tables in the section
    // (cross-bundle dependencies) are keyed by tool, not bundle.
    if (!line.startsWith("|")) break;
    const cells = line.split("|").map((cell) => cell.trim());
    const id = /^`([^`]+)`$/.exec(cells[1])?.[1];
    if (id) rows.set(id, cells);
  }
  return rows;
}

const ROWS = bundleRows(source);

describe("AI feature bundle docs table", () => {
  it("found the bundle rows", () => {
    expect(ROWS.size).toBeGreaterThan(0);
  });

  it("lists exactly the bundles FEATURE_BUNDLES defines", () => {
    expect([...ROWS.keys()].sort()).toEqual(Object.keys(FEATURE_BUNDLES).sort());
  });

  // OCR is the one row that quotes its real per-architecture download and
  // installed sizes from the bundle manifest (#5528) rather than the estimate.
  it.each(Object.keys(FEATURE_BUNDLES).filter((id) => id !== "ocr"))(
    "quotes the %s estimatedSize",
    (id) => {
      expect(ROWS.get(id)?.[2]).toBe(FEATURE_BUNDLES[id].estimatedSize);
    },
  );

  // inpaint-hq upgrades erase-object without gating it: the tool runs on the
  // LaMa model in object-eraser-colorize and only Quality: High uses the pack.
  // A row that lists erase-object unconditionally would read as a requirement.
  it("marks inpaint-hq as the high-quality-only upgrade for erase-object", () => {
    const tools = ROWS.get("inpaint-hq")?.[5];
    expect(tools).toContain("erase-object");
    expect(tools).toContain('`qualityMode: "hq"`');
  });

  // The row alone still reads as a second required pack, so the paragraph under
  // the cross-bundle table has to say it is optional (#5656).
  it("says the inpaint-hq pack is optional rather than required", () => {
    const start = source.indexOf("## Feature Bundles");
    const section = source.slice(start);
    expect(section).toContain("Two bundles are optional rather than required");
    expect(section).toContain("whether or not `inpaint-hq` is installed");
  });
});
