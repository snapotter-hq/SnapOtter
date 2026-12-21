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

const constantExpressions = new Map<string, string>();
for (const match of matrixSource.matchAll(/^const\s+([A-Z][A-Z0-9_]*)\s*=\s*(.+);\s*$/gmu)) {
  constantExpressions.set(match[1], match[2].trim());
}

function evaluateIdentifier(name: string, seen: ReadonlySet<string>): string {
  if (seen.has(name)) throw new Error(`cyclic fixture constant ${name}`);
  const expression = constantExpressions.get(name);
  if (expression === undefined) throw new Error(`unknown fixture constant ${name}`);
  const next = new Set(seen);
  next.add(name);
  return evaluateFixtureExpression(expression, next);
}

function evaluateFixtureExpression(
  expression: string,
  seen: ReadonlySet<string> = new Set(),
): string {
  const trimmed = expression.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed
      .slice(1, -1)
      .replace(/\$\{([A-Za-z_$][\w$]*)\}/gu, (_, name: string) => evaluateIdentifier(name, seen));
  }
  if (/^[A-Za-z_$][\w$]*$/u.test(trimmed)) return evaluateIdentifier(trimmed, seen);
  throw new Error(`unsupported fixture expression: ${trimmed}`);
}

function caseBlock(toolId: string): string {
  const start = casesSource.indexOf(`toolId: "${toolId}"`);
  if (start < 0) throw new Error(`no oracle case for ${toolId}`);
  const end = casesSource.indexOf("\n  },", start);
  return end < 0 ? casesSource.slice(start) : casesSource.slice(start, end);
}

function resolvedFixture(block: string): string {
  const match = /^\s*fixture:\s*(.+?),\s*$/mu.exec(block);
  if (!match) throw new Error("oracle case has no fixture field");
  return evaluateFixtureExpression(match[1]);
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

    expect(resolvedFixture(block)).toBe("tests/fixtures/image/valid/watermark.jpg");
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
      oracle: "await expectProductPhotoFinished(input, out, {",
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

    expect(resolvedFixture(block)).toBe(fixture);
    expect(block).toContain("settings:");
    expect(block).toContain(oracle);
    expect(existsSync(path.join(root, fixture)), `${toolId} fixture must exist`).toBe(true);
  });
});
