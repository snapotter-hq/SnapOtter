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
  it("defines at least one oracle case for every tool a feature bundle enables", () => {
    const caseToolIds = new Set(
      [...casesSource.matchAll(/toolId:\s*"([^"]+)"/g)].map((match) => match[1]),
    );
    const enabledTools = new Set(
      Object.values(FEATURE_BUNDLES).flatMap((bundle) => bundle.enablesTools),
    );

    expect(enabledTools.size).toBeGreaterThan(0);
    expect(enabledTools.has("remove-text-watermark")).toBe(true);
    expect([...enabledTools].filter((toolId) => !caseToolIds.has(toolId))).toEqual([]);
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

  it.each([
    {
      toolId: "product-photo-finish",
      fixture: "tests/fixtures/image/valid/portrait-color.jpg",
      oracle: "await expectProductPhotoFinished(input, out)",
    },
    {
      toolId: "upscale-video",
      fixture: "tests/fixtures/video/formats/tiny.mp4",
      oracle: "await expectVideoUpscaled(input, out, 2)",
    },
    {
      toolId: "alt-text",
      fixture: "tests/fixtures/image/valid/portrait-color.jpg",
      oracle: 'expectAltTextCaption(out.toString("utf8"), ALT_TEXT_TERMS)',
    },
    {
      toolId: "stem-separation",
      fixture: "tests/fixtures/audio/valid/speech-10s.wav",
      oracle: "await expectStemSeparationArchive(input, out,",
    },
  ])("$toolId has a fixture, settings, and tool-specific oracle", ({ toolId, fixture, oracle }) => {
    const block = caseBlock(toolId);

    expect(block).toContain("fixture:");
    expect(block).toContain("settings:");
    expect(block).toContain(oracle);
    expect(existsSync(path.join(root, fixture)), `${toolId} fixture must exist`).toBe(true);
  });
});
