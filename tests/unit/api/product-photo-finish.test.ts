/**
 * Product Photo Finish (#1195): the route's process function with background
 * removal mocked to a synthetic cutout, plus the declarations that gate it on
 * the background-removal bundle and run it in the ai pool.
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
import { resolveToolPool } from "../../../apps/api/src/lib/pool.js";
import type { ToolProcessCtx } from "../../../apps/api/src/routes/tool-factory.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerProductPhotoFinish } from "../../../apps/api/src/routes/tools/product-photo-finish.js";

const mocks = vi.hoisted(() => ({ removeBackground: vi.fn() }));
vi.mock("@snapotter/ai", () => ({ removeBackground: mocks.removeBackground }));

const W = 200;
const H = 100;
// Subject block: x 60..109, y 20..49 (50 x 30).
const SUBJECT = { left: 60, top: 20, width: 50, height: 30 };

let config: NonNullable<ReturnType<typeof getToolConfig>>;
const ctx = { scratchDir: "/tmp", signal: new AbortController().signal } as ToolProcessCtx;

beforeAll(() => {
  registerProductPhotoFinish({ post: vi.fn() } as unknown as FastifyInstance);
  const registered = getToolConfig("product-photo-finish");
  if (!registered) throw new Error("product-photo-finish was not registered");
  config = registered;
});

async function photo(backdrop: string, subject: string) {
  const block = await sharp({
    create: { width: SUBJECT.width, height: SUBJECT.height, channels: 3, background: subject },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width: W, height: H, channels: 3, background: backdrop } })
    .composite([{ input: block, left: SUBJECT.left, top: SUBJECT.top }])
    .png()
    .toBuffer();
}

/** What rembg hands back: the photo's RGB with alpha 255 on the subject, a 39 halo around it. */
async function cutoutOf(original: Buffer, box: typeof SUBJECT | null = SUBJECT) {
  const { data } = await sharp(original).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inside =
        box &&
        x >= box.left &&
        x < box.left + box.width &&
        y >= box.top &&
        y < box.top + box.height;
      const halo =
        box &&
        x >= box.left - 8 &&
        x < box.left + box.width + 8 &&
        y >= box.top - 8 &&
        y < box.top + box.height + 8;
      data[(y * W + x) * 4 + 3] = inside ? 255 : halo ? 39 : 0;
    }
  }
  return sharp(data, { raw: { width: W, height: H, channels: 4 } })
    .png()
    .toBuffer();
}

async function run(input: Buffer, settings: Record<string, unknown>) {
  const parsed = (config.settingsSchema as { parse: (v: unknown) => unknown }).parse(settings);
  const out = await config.process(input, parsed, "bear.png", ctx);
  const { data, info } = await sharp(out.buffer).raw().toBuffer({ resolveWithObject: true });
  return { out, data, info };
}

function px(data: Buffer, width: number, channels: number, x: number, y: number) {
  const i = (y * width + x) * channels;
  return [data[i], data[i + 1], data[i + 2]];
}

beforeEach(() => mocks.removeBackground.mockReset());

describe("product-photo-finish settings", () => {
  const parse = (v: unknown) =>
    (
      config.settingsSchema as {
        safeParse: (v: unknown) => { success: boolean; data?: Record<string, unknown> };
      }
    ).safeParse(v);

  it("derives everything but the four user settings", () => {
    expect(parse({}).data).toEqual({
      margin: 6,
      liftStrength: 1,
      backdrop: "keep",
      backgroundColor: "#ffffff",
      outputFormat: "png",
    });
  });

  it("rejects out-of-range and malformed values", () => {
    expect(parse({ margin: 51 }).success).toBe(false);
    expect(parse({ margin: -1 }).success).toBe(false);
    expect(parse({ liftStrength: 2.5 }).success).toBe(false);
    expect(parse({ backdrop: "blur" }).success).toBe(false);
    expect(parse({ backgroundColor: "white" }).success).toBe(false);
    expect(parse({ outputFormat: "gif" }).success).toBe(false);
  });
});

describe("product-photo-finish process", () => {
  it("crops to the subject box plus the shared margin, ignoring the soft halo", async () => {
    const input = await photo("#e6e6e6", "#606060");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input));
    const { info, out } = await run(input, { margin: 20 });
    // 20% of 50 x 30 is 10 x 6, so 5 and 3 per side, the same as trim mode.
    expect([info.width, info.height]).toEqual([60, 36]);
    expect(out.filename).toBe("bear_finished.png");
    expect(out.contentType).toBe("image/png");
  });

  it("cuts the box from the original, so the margin is the photographer's backdrop", async () => {
    const input = await photo("#e6e6e6", "#606060");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input));
    const { data, info } = await run(input, { margin: 20, liftStrength: 0 });
    expect(px(data, info.width, info.channels, 0, 0)).toEqual([230, 230, 230]);
    expect(px(data, info.width, info.channels, 5, 3)).toEqual([96, 96, 96]);
  });

  it("lifts a dark subject and leaves the exposure alone at strength 0", async () => {
    const input = await photo("#e6e6e6", "#606060");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input));
    const lifted = await run(input, { margin: 20 });
    const flat = await run(input, { margin: 20, liftStrength: 0 });
    expect(px(lifted.data, lifted.info.width, lifted.info.channels, 30, 18)[0]).toBeGreaterThan(
      110,
    );
    expect(px(flat.data, flat.info.width, flat.info.channels, 30, 18)[0]).toBe(96);
  });

  it("does not brighten a black backdrop", async () => {
    const input = await photo("#0e0e0e", "#202020");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input));
    const { data, info } = await run(input, { margin: 20 });
    const [v] = px(data, info.width, info.channels, 0, 0);
    expect(v).toBeLessThanOrEqual(14);
    expect(v).toBeGreaterThanOrEqual(9);
  });

  it("flattens onto a colour when asked, and keeps the subject", async () => {
    const input = await photo("#e6e6e6", "#606060");
    const cutout = await sharp(await cutoutOf(input)).toBuffer();
    // A hard-edged cutout whose own RGB is wrong (black): rembg hands back colour
    // that went through a 2048 px round trip, so the subject must come from the
    // original and only the mask from the cutout.
    const { data: raw } = await sharp(cutout).raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < raw.length; i += 4) {
      raw[i + 3] = raw[i + 3] < 255 ? 0 : 255;
      raw[i] = 0;
      raw[i + 1] = 0;
      raw[i + 2] = 0;
    }
    mocks.removeBackground.mockResolvedValue(
      await sharp(raw, { raw: { width: W, height: H, channels: 4 } })
        .png()
        .toBuffer(),
    );
    const { data, info } = await run(input, {
      margin: 20,
      backdrop: "color",
      backgroundColor: "#ff0000",
      liftStrength: 0,
    });
    expect(px(data, info.width, info.channels, 0, 0)).toEqual([255, 0, 0]);
    expect(px(data, info.width, info.channels, 30, 18)).toEqual([96, 96, 96]);
  });

  it("writes the requested format, flattening for jpeg", async () => {
    const input = await photo("#e6e6e6", "#606060");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input));
    const { out } = await run(input, { outputFormat: "jpeg" });
    expect(out.filename).toBe("bear_finished.jpg");
    expect(out.contentType).toBe("image/jpeg");
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("answers with a input error when no subject is found", async () => {
    const input = await photo("#e6e6e6", "#e6e6e6");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input, null));
    const parsed = (config.settingsSchema as { parse: (v: unknown) => unknown }).parse({});
    await expect(config.process(input, parsed, "empty.png", ctx)).rejects.toMatchObject({
      isToolInputError: true,
      message: expect.stringContaining("No subject"),
    });
  });

  it("calls background removal once, for the whole image", async () => {
    const input = await photo("#e6e6e6", "#606060");
    mocks.removeBackground.mockResolvedValue(await cutoutOf(input));
    await run(input, {});
    expect(mocks.removeBackground).toHaveBeenCalledTimes(1);
    expect(mocks.removeBackground.mock.calls[0][2]).toMatchObject({
      toolId: "product-photo-finish",
    });
  });
});

describe("product-photo-finish gating", () => {
  it("needs the background-removal bundle, declared directly", () => {
    expect(TOOL_BUNDLE_MAP["product-photo-finish"]).toBe("background-removal");
    expect(getRequiredBundlesForTool("product-photo-finish")).toEqual(["background-removal"]);
    expect(FEATURE_BUNDLES["background-removal"].enablesTools).toContain("product-photo-finish");
    expect(FEATURE_BUNDLES["face-detection"].enablesTools).not.toContain("product-photo-finish");
  });

  it("runs in the ai pool and is a sidecar tool", () => {
    expect(resolveToolPool("product-photo-finish")).toBe("ai");
    expect(PYTHON_SIDECAR_TOOLS).toContain("product-photo-finish");
  });

  it("leaves smart-crop's own bundle mapping alone", () => {
    expect(getRequiredBundlesForTool("smart-crop")).toEqual([]);
    expect(getOptionalBundleForTool("smart-crop")?.id).toBe("face-detection");
  });
});

describe("product-photo-finish multi-frame input", () => {
  async function twoFrameGif() {
    const frames = await Promise.all(
      [0, 200].map((r) =>
        sharp({
          create: { width: W, height: H, channels: 4, background: { r, g: 50, b: 0, alpha: 1 } },
        })
          .png()
          .toBuffer(),
      ),
    );
    return sharp(frames, { join: { across: 1, animated: true } })
      .gif({ delay: [100, 100], loop: 0 })
      .toBuffer();
  }

  it("refuses an animated GIF instead of finishing frame 1 alone", async () => {
    await expect(run(await twoFrameGif(), {})).rejects.toMatchObject({
      code: "MULTI_FRAME_UNSUPPORTED",
    });
    expect(mocks.removeBackground).not.toHaveBeenCalled();
  });
});

describe("product-photo-finish 16-bit input", () => {
  async function photo16() {
    const pixels = new Uint16Array(W * H * 3).fill(60000);
    for (let y = SUBJECT.top; y < SUBJECT.top + SUBJECT.height; y++) {
      for (let x = SUBJECT.left; x < SUBJECT.left + SUBJECT.width; x++) {
        pixels.fill(9000, (y * W + x) * 3, (y * W + x) * 3 + 3);
      }
    }
    return sharp(pixels, { raw: { width: W, height: H, channels: 3 } })
      .toColourspace("rgb16")
      .png()
      .toBuffer();
  }

  it("writes a 16-bit PNG when the source is 16-bit and the backdrop is kept", async () => {
    const input = await photo16();
    mocks.removeBackground.mockResolvedValue(await cutoutOf(await photo("#ffffff", "#303030")));
    const { out } = await run(input, { backdrop: "keep", outputFormat: "png" });
    expect((await sharp(out.buffer).metadata()).depth).toBe("ushort");
    // Real 16-bit values, not 8-bit ones scaled up: those are all multiples of 257.
    const { data } = await sharp(out.buffer)
      .toColourspace("rgb16")
      .raw({ depth: "ushort" })
      .toBuffer({ resolveWithObject: true });
    const lifted = new Uint16Array(data.buffer, data.byteOffset, data.byteLength / 2);
    expect(lifted.some((v) => v % 257 !== 0)).toBe(true);
  });

  it("still produces an 8-bit PNG for a colour backdrop, which is composited in 8 bits", async () => {
    const input = await photo16();
    mocks.removeBackground.mockResolvedValue(await cutoutOf(await photo("#ffffff", "#303030")));
    const { out } = await run(input, { backdrop: "color", outputFormat: "png" });
    expect((await sharp(out.buffer).metadata()).depth).toBe("uchar");
  });
});
