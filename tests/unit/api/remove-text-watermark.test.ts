/**
 * Remove Text Watermark (#779): the route's process function with text
 * detection and inpainting mocked, plus the declarations that gate it on the
 * eraser bundle and run it in the ai pool.
 */

import {
  FEATURE_BUNDLES,
  getOptionalBundleForTool,
  getRequiredBundlesForTool,
  PYTHON_SIDECAR_TOOLS,
  TOOL_BUNDLE_MAP,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { pickBatchFileNotes } from "../../../apps/api/src/lib/batch-file-notes.js";
import { resolveToolPool } from "../../../apps/api/src/lib/pool.js";
import type { ToolProcessCtx } from "../../../apps/api/src/routes/tool-factory.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerRemoveTextWatermark } from "../../../apps/api/src/routes/tools/remove-text-watermark.js";

const mocks = vi.hoisted(() => ({
  detectTextBoxes: vi.fn(),
  inpaint: vi.fn(),
  capability: vi.fn(),
  fastUnsupported: vi.fn(),
}));
vi.mock("@snapotter/ai", () => ({
  detectTextBoxes: mocks.detectTextBoxes,
  getOcrRuntimeCapability: mocks.capability,
  fastLanguageUnsupportedReason: mocks.fastUnsupported,
  inpaint: mocks.inpaint,
}));

const W = 200;
const H = 100;

let config: NonNullable<ReturnType<typeof getToolConfig>>;
const ctx = { scratchDir: "/tmp", signal: new AbortController().signal } as ToolProcessCtx;

beforeAll(() => {
  registerRemoveTextWatermark({ post: vi.fn() } as unknown as FastifyInstance);
  const registered = getToolConfig("remove-text-watermark");
  if (!registered) throw new Error("remove-text-watermark was not registered");
  config = registered;
});

beforeEach(() => {
  mocks.detectTextBoxes.mockReset();
  mocks.inpaint.mockReset();
  mocks.capability.mockReset();
  mocks.fastUnsupported.mockReset();
  mocks.capability.mockReturnValue({ available: true, qualities: ["balanced", "best"] });
  // The sidecar hands back the image it was given, which is all these tests need.
  mocks.inpaint.mockImplementation(async (input: Buffer) => input);
});

const photo = (w = W, h = H) =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#808080" } })
    .png()
    .toBuffer();

function parse(settings: Record<string, unknown>) {
  return (config.settingsSchema as { parse: (v: unknown) => unknown }).parse(settings);
}

async function run(input: Buffer, settings: Record<string, unknown>, filename = "shoe.png") {
  return config.process(input, parse(settings), filename, ctx);
}

async function maskPassedToInpaint() {
  const mask = mocks.inpaint.mock.calls[0][1] as Buffer;
  const { data, info } = await sharp(mask).raw().toBuffer({ resolveWithObject: true });
  return { data, info, at: (x: number, y: number) => data[(y * info.width + x) * info.channels] };
}

describe("remove-text-watermark settings", () => {
  it("needs a region or detection", async () => {
    await expect(run(await photo(), {})).rejects.toMatchObject({
      isToolInputError: true,
      message: expect.stringContaining("region"),
    });
    expect(mocks.inpaint).not.toHaveBeenCalled();
  });

  it("rejects regions outside the image or past the limit", () => {
    expect(() => parse({ regions: [{ x: 0.8, y: 0, width: 0.5, height: 0.1 }] })).toThrow();
    expect(() => parse({ regions: [{ x: 0, y: 0, width: 0, height: 0.1 }] })).toThrow();
    const nine = Array.from({ length: 9 }, () => ({ x: 0, y: 0, width: 0.1, height: 0.1 }));
    expect(() => parse({ regions: nine })).toThrow();
  });

  it("defaults sensitivity to the middle and detection off", () => {
    expect(parse({ regions: [{ x: 0, y: 0, width: 1, height: 1 }] })).toMatchObject({
      detect: false,
      sensitivity: 50,
    });
  });
});

describe("remove-text-watermark with fixed regions", () => {
  it("erases the region scaled to this image, without running detection", async () => {
    const input = await photo(400, 200);
    const out = await run(input, { regions: [{ x: 0.5, y: 0.8, width: 0.4, height: 0.1 }] });
    expect(mocks.detectTextBoxes).not.toHaveBeenCalled();
    const { info, at } = await maskPassedToInpaint();
    expect(info.width).toBe(400);
    expect(info.height).toBe(200);
    expect(at(200, 160)).toBe(255);
    expect(at(359, 179)).toBe(255);
    expect(at(360, 160)).toBe(0);
    expect(at(199, 160)).toBe(0);
    expect(out.filename).toBe("shoe_erased.png");
  });

  it("builds the same mask for the same preset on a smaller image", async () => {
    await run(await photo(100, 50), { regions: [{ x: 0.5, y: 0.8, width: 0.4, height: 0.1 }] });
    const { at } = await maskPassedToInpaint();
    expect(at(50, 40)).toBe(255);
    expect(at(49, 40)).toBe(0);
  });
});

describe("remove-text-watermark with detection", () => {
  const word = (left: number, top: number, confidence: number) => ({
    left,
    top,
    width: 40,
    height: 10,
    confidence,
  });

  it("masks detected text, padded, and honors sensitivity", async () => {
    mocks.detectTextBoxes.mockResolvedValue({
      boxes: [word(20, 20, 95), word(20, 70, 20)],
      width: W,
      height: H,
    });
    await run(await photo(), { detect: true, sensitivity: 50, padding: 0 });
    const { at } = await maskPassedToInpaint();
    expect(at(30, 25)).toBe(255);
    expect(at(30, 75)).toBe(0);
  });

  it("grows each detected box by the padding", async () => {
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [word(20, 40, 95)], width: W, height: H });
    await run(await photo(), { detect: true, padding: 50 });
    const { at } = await maskPassedToInpaint();
    // The word is 40 x 10 at (20, 40); 50% of its height adds 5px on every side.
    expect(at(16, 36)).toBe(255);
    expect(at(64, 54)).toBe(255);
    expect(at(14, 45)).toBe(0);
    expect(at(66, 45)).toBe(0);
  });

  it("limits detection to the regions", async () => {
    mocks.detectTextBoxes.mockResolvedValue({
      boxes: [word(20, 20, 95), word(20, 70, 95)],
      width: W,
      height: H,
    });
    await run(await photo(), {
      detect: true,
      padding: 0,
      regions: [{ x: 0, y: 0.5, width: 1, height: 0.5 }],
    });
    const { at } = await maskPassedToInpaint();
    expect(at(30, 25)).toBe(0);
    expect(at(30, 75)).toBe(255);
  });

  it("passes the detector tier and language through", async () => {
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    await run(await photo(), { detect: true, detector: "best", language: "de" });
    expect(mocks.detectTextBoxes.mock.calls[0][2]).toMatchObject({
      quality: "best",
      language: "de",
    });
  });

  it("answers 503 for an accurate tier the OCR pack doesn't provide", async () => {
    mocks.capability.mockReturnValue({ available: false, reason: "not-installed" });
    await expect(run(await photo(), { detect: true, detector: "best" })).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(mocks.detectTextBoxes).not.toHaveBeenCalled();
  });

  it("refuses a language the Fast detector can't read", async () => {
    mocks.fastUnsupported.mockReturnValue("Fast OCR does not support Korean.");
    await expect(run(await photo(), { detect: true, language: "ko" })).rejects.toMatchObject({
      isToolInputError: true,
      code: "FEATURE_INCOMPATIBLE",
    });
    expect(mocks.detectTextBoxes).not.toHaveBeenCalled();
    // Balanced and Best read Korean, so the same language passes there.
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    await run(await photo(), { detect: true, language: "ko", detector: "balanced" });
    expect(mocks.detectTextBoxes).toHaveBeenCalledTimes(1);
  });

  it("honors the OCR pixel limit setting", async () => {
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    await run(await photo(), { detect: true });
    expect(mocks.detectTextBoxes.mock.calls[0][2]).toHaveProperty("maxPixels");
  });

  it("does not ask for the OCR pack on the fast tier", async () => {
    mocks.capability.mockReturnValue({ available: false, reason: "not-installed" });
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    await run(await photo(), { detect: true, detector: "fast" });
    expect(mocks.detectTextBoxes).toHaveBeenCalledTimes(1);
  });

  it("returns the image untouched with a warning when no text is found", async () => {
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    const out = await run(await photo(), { detect: true });
    expect(mocks.inpaint).not.toHaveBeenCalled();
    expect(out.resultPayload).toMatchObject({ warning: expect.stringContaining("No text") });
    const meta = await sharp(out.buffer).metadata();
    expect(meta.width).toBe(W);
  });

  it("returns an unchanged JPEG as a JPEG, not an inflated PNG", async () => {
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    const jpeg = await sharp({
      create: { width: W, height: H, channels: 3, background: "#808080" },
    })
      .jpeg()
      .toBuffer();
    const out = await run(jpeg, { detect: true }, "shoe.jpg");
    expect((await sharp(out.buffer).metadata()).format).toBe("jpeg");
    expect(out.filename).toBe("shoe_erased.jpg");
    expect(out.contentType).toBe("image/jpeg");
  });

  it("puts the warning where batch and pipeline notes read it", async () => {
    mocks.detectTextBoxes.mockResolvedValue({ boxes: [], width: W, height: H });
    const out = await run(await photo(), { detect: true });
    // worker-shared merges resultPayload into the stored result the notes are picked from.
    const notes = pickBatchFileNotes(out.resultPayload);
    expect(notes?.warnings).toEqual([expect.stringContaining("No text")]);
  });
});

describe("remove-text-watermark pixel cap", () => {
  it("refuses a region-only run on an image over the pixel cap before allocating a mask", async () => {
    const original = env.MAX_OCR_INPUT_PIXELS;
    env.MAX_OCR_INPUT_PIXELS = W * H - 1;
    try {
      await expect(
        run(await photo(), { regions: [{ x: 0, y: 0, width: 0.5, height: 0.5 }] }),
      ).rejects.toMatchObject({ isToolInputError: true, code: "IMAGE_TOO_LARGE" });
      expect(mocks.inpaint).not.toHaveBeenCalled();
    } finally {
      env.MAX_OCR_INPUT_PIXELS = original;
    }
  });

  it("allows an image at the cap", async () => {
    const original = env.MAX_OCR_INPUT_PIXELS;
    env.MAX_OCR_INPUT_PIXELS = W * H;
    try {
      await run(await photo(), { regions: [{ x: 0, y: 0, width: 0.5, height: 0.5 }] });
      expect(mocks.inpaint).toHaveBeenCalledTimes(1);
    } finally {
      env.MAX_OCR_INPUT_PIXELS = original;
    }
  });
});

describe("remove-text-watermark output", () => {
  it("writes the requested format", async () => {
    const out = await run(await photo(), {
      regions: [{ x: 0, y: 0, width: 0.5, height: 0.5 }],
      outputFormat: "jpeg",
    });
    expect(out.filename).toBe("shoe_erased.jpg");
    expect(out.contentType).toBe("image/jpeg");
    expect((await sharp(out.buffer).metadata()).format).toBe("jpeg");
  });

  it("keeps the transparency of the source", async () => {
    const rgba = await sharp({
      create: {
        width: W,
        height: H,
        channels: 4,
        background: { r: 128, g: 128, b: 128, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    // The sidecar returns opaque RGB.
    mocks.inpaint.mockImplementation(async (input: Buffer) =>
      sharp(input).removeAlpha().png().toBuffer(),
    );
    const out = await run(rgba, { regions: [{ x: 0, y: 0, width: 0.5, height: 0.5 }] });
    const meta = await sharp(out.buffer).metadata();
    expect(meta.hasAlpha).toBe(true);
    const { data } = await sharp(out.buffer).raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });

  it("refuses an animated input instead of erasing its first frame", async () => {
    const frames = await sharp(
      Buffer.concat([
        await sharp({ create: { width: 8, height: 8, channels: 3, background: "#f00" } })
          .raw()
          .toBuffer(),
        await sharp({ create: { width: 8, height: 8, channels: 3, background: "#00f" } })
          .raw()
          .toBuffer(),
      ]),
      { raw: { width: 8, height: 16, channels: 3, pageHeight: 8 } },
    )
      .gif()
      .toBuffer();
    await expect(
      run(frames, { regions: [{ x: 0, y: 0, width: 1, height: 1 }] }, "a.gif"),
    ).rejects.toMatchObject({ isToolInputError: true });
    expect(mocks.inpaint).not.toHaveBeenCalled();
  });
});

describe("remove-text-watermark pre-enqueue validation", () => {
  it("refuses an empty request before any job is enqueued", () => {
    const parsed = parse({});
    expect(() => config.preValidate?.({ inputs: [], settings: parsed })).toThrow(/region/);
  });

  it("refuses an unavailable detector before any job is enqueued", () => {
    mocks.capability.mockReturnValue({ available: false, reason: "not-installed" });
    const parsed = parse({ detect: true, detector: "best" });
    expect(() => config.preValidate?.({ inputs: [], settings: parsed })).toThrow(
      expect.objectContaining({ statusCode: 503 }),
    );
  });
});

describe("remove-text-watermark gating", () => {
  it("needs the eraser bundle and treats the OCR pack as optional", () => {
    expect(TOOL_BUNDLE_MAP["remove-text-watermark"]).toBe("object-eraser-colorize");
    expect(getRequiredBundlesForTool("remove-text-watermark")).toEqual(["object-eraser-colorize"]);
    expect(FEATURE_BUNDLES["object-eraser-colorize"].enablesTools).toContain(
      "remove-text-watermark",
    );
    expect(getOptionalBundleForTool("remove-text-watermark")?.id).toBe("ocr");
  });

  it("runs in the ai pool and is a sidecar tool", () => {
    expect(resolveToolPool("remove-text-watermark")).toBe("ai");
    expect(PYTHON_SIDECAR_TOOLS).toContain("remove-text-watermark");
  });

  it("leaves erase-object's own mapping alone", () => {
    expect(getOptionalBundleForTool("erase-object")?.id).toBe("inpaint-hq");
  });
});
