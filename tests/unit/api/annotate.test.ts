// @vitest-environment node
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { getToolConfig, type ToolProcessCtxV2 } from "../../../apps/api/src/routes/tool-factory.js";
import {
  annotateSettingsSchema,
  registerAnnotate,
} from "../../../apps/api/src/routes/tools/annotate.js";

const app = { post: () => undefined, get: () => undefined } as unknown as FastifyInstance;

beforeAll(() => {
  registerAnnotate(app);
});

async function solidPng(
  width: number,
  height: number,
  rgb: { r: number; g: number; b: number; alpha?: number },
): Promise<Buffer> {
  return await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: rgb.r, g: rgb.g, b: rgb.b, alpha: rgb.alpha ?? 1 },
    },
  })
    .png()
    .toBuffer();
}

async function samplePixel(
  buffer: Buffer,
  x: number,
  y: number,
): Promise<[number, number, number, number]> {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const idx = (y * info.width + x) * 4;
  return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
}

async function runAnnotateV2(ctx: ToolProcessCtxV2) {
  const config = getToolConfig("annotate");
  if (!config?.processV2) {
    throw new Error("annotate route processV2 missing");
  }
  const result = await config.processV2(ctx);
  if (!result.buffer) {
    throw new Error("annotate output buffer missing");
  }
  return { ...result, buffer: result.buffer };
}

describe("annotate API tool", () => {
  it("registers with createToolRoute allowing 1 or 2 inputs", () => {
    const config = getToolConfig("annotate");
    expect(config).toBeDefined();
    expect(config?.minInputs ?? 1).toBe(1);
    expect(config?.maxInputs).toBe(2);
    expect(config?.processV2).toBeTypeOf("function");
  });

  it("accepts empty settings and rejects out-of-range fields", () => {
    expect(annotateSettingsSchema.safeParse({}).success).toBe(true);
    expect(annotateSettingsSchema.safeParse({ quality: 0 }).success).toBe(false);
    expect(annotateSettingsSchema.safeParse({ quality: 101 }).success).toBe(false);
    expect(annotateSettingsSchema.safeParse({ format: "bmp" }).success).toBe(false);
    expect(
      annotateSettingsSchema.safeParse({
        annotations: [{ type: "arrow", color: "red" }],
      }).success,
    ).toBe(false);
  });

  it("composites a transparent PNG overlay onto the base image", async () => {
    const base = await solidPng(120, 80, { r: 240, g: 240, b: 240 });
    const redSquareOverlay = await sharp({
      create: { width: 120, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([
        {
          input: await solidPng(20, 20, { r: 239, g: 68, b: 68, alpha: 1 }),
          left: 50,
          top: 30,
        },
      ])
      .png()
      .toBuffer();

    const result = await runAnnotateV2({
      inputs: [
        { buffer: base, filename: "screenshot.png", ref: "in-0" },
        { buffer: redSquareOverlay, filename: "annotations.png", ref: "in-1" },
      ],
      settings: annotateSettingsSchema.parse({ format: "png" }),
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => {},
    } as ToolProcessCtxV2);

    const out = result.buffer;
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(120);
    expect(meta.height).toBe(80);
    expect(meta.format).toBe("png");

    // Untouched corner stays light gray
    const [r0, g0, b0] = await samplePixel(out, 5, 5);
    expect(r0).toBeGreaterThan(220);
    expect(g0).toBeGreaterThan(220);
    expect(b0).toBeGreaterThan(220);

    // Overlaid center box turns bright red
    const [r1, g1, b1] = await samplePixel(out, 60, 40);
    expect(r1).toBeGreaterThan(200);
    expect(g1).toBeLessThan(90);
    expect(b1).toBeLessThan(90);
  });

  it("resizes mismatched overlay dimensions cleanly instead of failing composite", async () => {
    const base = await solidPng(160, 120, { r: 255, g: 255, b: 255 });
    const halfOverlay = await solidPng(80, 60, { r: 16, g: 185, b: 129, alpha: 1 });

    const result = await runAnnotateV2({
      inputs: [
        { buffer: base, filename: "photo.png", ref: "in-0" },
        { buffer: halfOverlay, filename: "overlay.png", ref: "in-1" },
      ],
      settings: annotateSettingsSchema.parse({ format: "webp", quality: 90 }),
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => {},
    } as ToolProcessCtxV2);

    expect(result.filename).toBe("photo.webp");
    expect(result.contentType).toBe("image/webp");
    const meta = await sharp(result.buffer).metadata();
    expect(meta.width).toBe(160);
    expect(meta.height).toBe(120);
  });

  it("renders declarative arrow, rect, ellipse, line, text, and blur annotations", async () => {
    // Build a high-contrast checkerboard strip so blur measurably alters variance
    const leftBlock = await solidPng(30, 60, { r: 0, g: 0, b: 0 });
    const rightBlock = await solidPng(30, 60, { r: 255, g: 255, b: 255 });
    const base = await sharp({
      create: {
        width: 200,
        height: 140,
        channels: 4,
        background: { r: 245, g: 245, b: 245, alpha: 1 },
      },
    })
      .composite([
        { input: leftBlock, left: 120, top: 20 },
        { input: rightBlock, left: 150, top: 20 },
      ])
      .png()
      .toBuffer();

    const result = await runAnnotateV2({
      inputs: [{ buffer: base, filename: "ui.png", ref: "in-0" }],
      settings: annotateSettingsSchema.parse({
        format: "png",
        annotations: [
          { type: "blur", x: 120, y: 20, width: 60, height: 60, blurSigma: 12 },
          { type: "arrow", x: 10, y: 20, x2: 90, y2: 20, color: "#008000", strokeWidth: 6 },
          {
            type: "rect",
            x: 15,
            y: 50,
            width: 50,
            height: 40,
            color: "#3B82F6",
            fill: "#3B82F6",
            opacity: 0.5,
            strokeWidth: 3,
          },
          {
            type: "ellipse",
            x: 75,
            y: 55,
            width: 35,
            height: 35,
            color: "#EF4444",
            strokeWidth: 3,
          },
          { type: "line", points: [10, 120, 40, 110, 80, 125], color: "#000000", strokeWidth: 4 },
          { type: "text", x: 10, y: 95, text: "Check <here>", color: "#111111", fontSize: 18 },
        ],
      }),
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => {},
    } as ToolProcessCtxV2);

    const out = result.buffer;
    // Arrow stroke pixels around (40, 20) should be green
    const [ar, ag, ab] = await samplePixel(out, 40, 20);
    expect(ag).toBeGreaterThan(100);
    expect(ar).toBeLessThan(60);
    expect(ab).toBeLessThan(60);

    // Boundary between black and white inside blurred zone (150, 50) should now be intermediate gray
    const [br, bg, bb] = await samplePixel(out, 150, 50);
    expect(br).toBeGreaterThan(40);
    expect(br).toBeLessThan(215);
    expect(bg).toBeGreaterThan(40);
    expect(bb).toBeGreaterThan(40);
  });

  it("annotates every frame of an animated GIF cleanly", async () => {
    const f1 = await solidPng(60, 60, { r: 255, g: 255, b: 255 });
    const f2 = await solidPng(60, 60, { r: 240, g: 240, b: 240 });
    const gif = await sharp([f1, f2], { join: { across: 1, animated: true } })
      .gif({ delay: [100, 100], loop: 0 })
      .toBuffer();

    const result = await runAnnotateV2({
      inputs: [{ buffer: gif, filename: "anim.gif", ref: "in-0" }],
      settings: annotateSettingsSchema.parse({
        annotations: [
          { type: "rect", x: 10, y: 10, width: 40, height: 40, color: "#008000", strokeWidth: 4 },
        ],
      }),
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => {},
    } as ToolProcessCtxV2);

    const meta = await sharp(result.buffer, { animated: true }).metadata();
    expect(meta.format).toBe("gif");
    expect(meta.pages).toBe(2);
    expect(result.filename).toBe("anim.gif");
  });
});
