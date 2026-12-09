import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  TOOL_SETTING_LIMITS,
  ToolInputError,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import { assertOutputRasterFits } from "../../../apps/api/src/lib/output-budget.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import {
  normalizeHue,
  registerColorAdjustments,
} from "../../../apps/api/src/routes/tools/adjust-colors.js";
import { settingsSchema as barcodeSettingsSchema } from "../../../apps/api/src/routes/tools/barcode-generate.js";
import { registerBorder } from "../../../apps/api/src/routes/tools/border.js";
import { registerCircleCrop } from "../../../apps/api/src/routes/tools/circle-crop.js";
import { settingsSchema as htmlSettingsSchema } from "../../../apps/api/src/routes/tools/html-to-image.js";
import { registerLqipPlaceholder } from "../../../apps/api/src/routes/tools/lqip-placeholder.js";
import { settingsSchema as qrSettingsSchema } from "../../../apps/api/src/routes/tools/qr-generate.js";
import { registerSharpening } from "../../../apps/api/src/routes/tools/sharpening.js";
import { registerTextOverlay } from "../../../apps/api/src/routes/tools/text-overlay.js";
import { registerWatermarkText } from "../../../apps/api/src/routes/tools/watermark-text.js";

const app = { post: () => undefined } as unknown as FastifyInstance;

beforeAll(() => {
  registerCircleCrop(app);
  registerBorder(app);
  registerColorAdjustments(app);
  registerSharpening(app);
  registerWatermarkText(app);
  registerTextOverlay(app);
  registerLqipPlaceholder(app);
});

function parses(toolId: string, settings: Record<string, unknown>): boolean {
  const config = getToolConfig(toolId);
  if (!config) throw new Error(`${toolId} must be registered`);
  return config.settingsSchema.safeParse(settings).success;
}

/**
 * #4406: each row was refused at the old ceiling even though the engine or the
 * host handled it, with a bare 400. These pin the value one above every old
 * cap, and the new ceiling where one remains.
 */
describe("per-tool settings caps accept values the engine handles (#4406)", () => {
  it.each([
    ["circle-crop", { outputSize: 4097 }],
    ["border", { borderWidth: 2001 }],
    ["text-overlay", { text: "x".repeat(501) }],
    ["watermark-text", { text: "x", fontSize: 1001 }],
    ["lqip-placeholder", { width: 65 }],
    ["sharpening", { method: "unsharp-mask", amount: 1001 }],
    ["adjust-colors", { hue: 181 }],
    ["adjust-colors", { hue: -181 }],
    ["adjust-colors", { hue: 36000 }],
  ])("%s accepts %j", (toolId, settings) => {
    expect(parses(toolId, settings)).toBe(true);
  });

  it("barcode-generate accepts text past the old 256-character cap", () => {
    expect(barcodeSettingsSchema.safeParse({ text: "x".repeat(257) }).success).toBe(true);
  });

  it("qr-generate accepts text past the old 2000-character cap", () => {
    expect(qrSettingsSchema.safeParse({ text: "A".repeat(2001) }).success).toBe(true);
  });

  it("keeps a real ceiling on each setting and rejects one above it", () => {
    expect(parses("circle-crop", { outputSize: MAX_RESIZE_OUTPUT_DIMENSION })).toBe(true);
    expect(parses("circle-crop", { outputSize: MAX_RESIZE_OUTPUT_DIMENSION + 1 })).toBe(false);
    expect(parses("border", { borderWidth: MAX_RESIZE_OUTPUT_DIMENSION })).toBe(true);
    expect(parses("border", { borderWidth: MAX_RESIZE_OUTPUT_DIMENSION + 1 })).toBe(false);
    expect(parses("watermark-text", { text: "x", fontSize: MAX_RESIZE_OUTPUT_DIMENSION })).toBe(
      true,
    );
    expect(parses("watermark-text", { text: "x", fontSize: MAX_RESIZE_OUTPUT_DIMENSION + 1 })).toBe(
      false,
    );
    expect(parses("lqip-placeholder", { width: MAX_RESIZE_OUTPUT_DIMENSION })).toBe(true);
    expect(parses("lqip-placeholder", { width: MAX_RESIZE_OUTPUT_DIMENSION + 1 })).toBe(false);
    expect(parses("sharpening", { amount: 100_000_000 })).toBe(true);
    expect(parses("sharpening", { amount: 100_000_001 })).toBe(false);
    expect(qrSettingsSchema.safeParse({ text: "1".repeat(7089) }).success).toBe(true);
    expect(qrSettingsSchema.safeParse({ text: "1".repeat(7090) }).success).toBe(false);
    expect(
      qrSettingsSchema.safeParse({ text: "1", size: TOOL_SETTING_LIMITS["qr-generate"].size })
        .success,
    ).toBe(true);
    expect(
      qrSettingsSchema.safeParse({ text: "1", size: TOOL_SETTING_LIMITS["qr-generate"].size + 1 })
        .success,
    ).toBe(false);
  });

  it("leaves settings with no engine limit uncapped", () => {
    expect(parses("text-overlay", { text: "x".repeat(50_000) })).toBe(true);
    expect(
      barcodeSettingsSchema.safeParse({ text: "x".repeat(50_000), type: "datamatrix" }).success,
    ).toBe(true);
  });
});

describe("hue is periodic, so the route wraps it instead of refusing it", () => {
  it.each([
    [181, -179],
    [-181, 179],
    [360, 0],
    [540, 180],
    [-540, 180],
    [36_000, 0],
  ])("%i wraps to %i", (input, expected) => {
    expect(normalizeHue(input)).toBe(expected);
  });
});

describe("html-to-image keeps a shared-browser ceiling and says why", () => {
  it("accepts a 4K viewport and refuses one above it with the reason", () => {
    expect(
      htmlSettingsSchema.safeParse({ url: "https://example.com/", viewportWidth: 3840 }).success,
    ).toBe(true);
    expect(
      htmlSettingsSchema.safeParse({ url: "https://example.com/", viewportHeight: 2160 }).success,
    ).toBe(true);

    const tooWide = htmlSettingsSchema.safeParse({
      url: "https://example.com/",
      viewportWidth: 3841,
    });
    expect(tooWide.success).toBe(false);
    if (!tooWide.success) {
      expect(tooWide.error.issues[0]?.message).toContain("shared browser");
    }

    const tooTall = htmlSettingsSchema.safeParse({
      url: "https://example.com/",
      viewportHeight: 2161,
    });
    expect(tooTall.success).toBe(false);
    if (!tooTall.success) {
      expect(tooTall.error.issues[0]?.message).toContain("shared browser");
    }
  });
});

describe("assertOutputRasterFits", () => {
  it("allows the full per-side square at the default pixel limit", () => {
    expect(() => assertOutputRasterFits("output", 8192, 8192)).not.toThrow();
  });

  it("refuses one pixel above the pixel limit and names the setting", () => {
    expect(() => assertOutputRasterFits("output", 8193, 8192)).toThrowError(
      /MAX_RESIZE_OUTPUT_PIXELS/,
    );
  });

  it("refuses a side over the shared dimension ceiling", () => {
    let error: unknown;
    try {
      assertOutputRasterFits("output", MAX_RESIZE_OUTPUT_DIMENSION + 1, 1);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ToolInputError);
    expect((error as Error).message).toContain(String(MAX_RESIZE_OUTPUT_DIMENSION));
  });
});
