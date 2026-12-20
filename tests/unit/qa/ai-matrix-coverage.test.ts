import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FEATURE_BUNDLES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const matrixPath = path.join(root, "tests/qa/verify-ai-tool-matrix.mts");
const matrixSource = readFileSync(matrixPath, "utf8");
const casesStart = matrixSource.indexOf("const CASES: ToolCase[] = [");
const extraCasesStart = matrixSource.indexOf("const OCR_EXTRA_CASES: ToolCase[] = [");
if (casesStart < 0 || extraCasesStart < 0) {
  throw new Error("verify-ai-tool-matrix.mts no longer exposes the CASES table");
}
const casesSource = matrixSource.slice(casesStart, extraCasesStart);

function caseBlock(toolId: string): string {
  const start = casesSource.indexOf(`toolId: "${toolId}"`);
  if (start < 0) throw new Error(`no oracle case for ${toolId}`);
  const end = casesSource.indexOf("\n  },", start);
  return end < 0 ? casesSource.slice(start) : casesSource.slice(start, end);
}

describe("desktop ai-matrix oracle coverage", () => {
  it("defines at least one oracle case for every tool object-eraser-colorize enables", () => {
    const caseToolIds = new Set(
      [...casesSource.matchAll(/toolId:\s*"([^"]+)"/g)].map((match) => match[1]),
    );
    const enabledTools = FEATURE_BUNDLES["object-eraser-colorize"].enablesTools;

    expect(enabledTools).toContain("remove-text-watermark");
    expect(enabledTools.filter((toolId) => !caseToolIds.has(toolId))).toEqual([]);
  });

  it("covers object-eraser-colorize's remove-text-watermark with a fixed-region watermark case", () => {
    const block = caseBlock("remove-text-watermark");

    expect(block).toContain("fixture: WATERMARK");
    expect(block).toContain("detect: false");
    expect(block).toContain("regions: [WATERMARK_REGION]");
    expect(block).toContain("await expectTextWatermarkRemoved(input, out, WATERMARK_REGION)");
    expect(
      existsSync(path.join(root, "tests/fixtures/image/valid/watermark.jpg")),
      "remove-text-watermark fixture must exist",
    ).toBe(true);
  });
});
