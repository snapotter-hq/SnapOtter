import type { FastifyInstance } from "fastify";
import sharp, { type Sharp } from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  isAnimated,
  readAnimationFor,
  runPerFrame,
} from "../../../apps/api/src/lib/animated-image.js";
import {
  apngFrameCount,
  decodeApngFrames,
  encodeApng,
  readApng,
} from "../../../apps/api/src/lib/apng.js";
import { DecoderOutOfMemoryError } from "../../../apps/api/src/lib/format-decoders.js";
import { logger } from "../../../apps/api/src/lib/logger.js";
import { outputFormatFor } from "../../../apps/api/src/lib/output-format.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerColorAdjustments } from "../../../apps/api/src/routes/tools/adjust-colors.js";
import { registerBorder } from "../../../apps/api/src/routes/tools/border.js";
import { registerCircleCrop } from "../../../apps/api/src/routes/tools/circle-crop.js";
import { registerColorBlindness } from "../../../apps/api/src/routes/tools/color-blindness.js";
import { registerCompress } from "../../../apps/api/src/routes/tools/compress.js";
import { registerConvert } from "../../../apps/api/src/routes/tools/convert.js";
import { registerCrop } from "../../../apps/api/src/routes/tools/crop.js";
import { registerDuotone } from "../../../apps/api/src/routes/tools/duotone.js";
import { registerGifTools } from "../../../apps/api/src/routes/tools/gif-tools.js";
import { registerImageEnhancement } from "../../../apps/api/src/routes/tools/image-enhancement.js";
import { registerImagePad } from "../../../apps/api/src/routes/tools/image-pad.js";
import { registerOptimizeForWeb } from "../../../apps/api/src/routes/tools/optimize-for-web.js";
import { registerPixelate } from "../../../apps/api/src/routes/tools/pixelate.js";
import { registerReplaceColor } from "../../../apps/api/src/routes/tools/replace-color.js";
import { registerResize } from "../../../apps/api/src/routes/tools/resize.js";
import { registerRotate } from "../../../apps/api/src/routes/tools/rotate.js";
import { registerRoundedCrop } from "../../../apps/api/src/routes/tools/rounded-crop.js";
import { registerSharpening } from "../../../apps/api/src/routes/tools/sharpening.js";
import { registerStripMetadata } from "../../../apps/api/src/routes/tools/strip-metadata.js";
import { registerTextOverlay } from "../../../apps/api/src/routes/tools/text-overlay.js";
import { registerVignette } from "../../../apps/api/src/routes/tools/vignette.js";
import { registerWatermarkText } from "../../../apps/api/src/routes/tools/watermark-text.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import { defaultSettingsFor } from "../../helpers/tool-default-settings.js";

/**
 * Issue #1083: every one of these routes built its pipeline with a bare
 * `sharp(inputBuffer)`, which decodes frame 1 and silently discards the rest.
 * An animated GIF went in and a still came out, at a smaller byte count that
 * looked like a successful compression.
 *
 * The geometry half matters as much as the frame count. Under `animated: true`
 * Sharp lays the frames out as one tall strip, so `height` becomes
 * `pageHeight * pages`. A route that sizes anything off `height` distorts every
 * frame instead of dropping them. Rather than hard-code expected dimensions per
 * tool, each case runs the same tool over a single-frame copy of the same GIF
 * and requires the animated run to produce frames of exactly that shape.
 */

const app = { post: () => undefined } as unknown as FastifyInstance;

beforeAll(() => {
  registerColorAdjustments(app);
  registerBorder(app);
  registerCircleCrop(app);
  registerColorBlindness(app);
  registerCompress(app);
  registerConvert(app);
  registerCrop(app);
  registerDuotone(app);
  registerGifTools(app);
  registerImageEnhancement(app);
  registerImagePad(app);
  registerOptimizeForWeb(app);
  registerPixelate(app);
  registerReplaceColor(app);
  registerResize(app);
  registerRotate(app);
  registerRoundedCrop(app);
  registerSharpening(app);
  registerStripMetadata(app);
  registerTextOverlay(app);
  registerVignette(app);
  registerWatermarkText(app);
});

/** Tools expected to carry animation from input to output. */
const ROUND_TRIP_TOOLS = [
  "adjust-colors",
  "border",
  "circle-crop",
  "color-blindness",
  "compress",
  "crop",
  "duotone",
  "image-enhancement",
  "image-pad",
  "optimize-for-web",
  "pixelate",
  "replace-color",
  "resize",
  "rotate",
  "rounded-crop",
  "sharpening",
  "strip-metadata",
  "text-overlay",
  "vignette",
  "watermark-text",
] as const;

async function runTool(toolId: string, buffer: Buffer, filename: string): Promise<Buffer> {
  const config = getToolConfig(toolId);
  if (!config) throw new Error(`${toolId} must be registered`);
  const settings = config.settingsSchema.parse(defaultSettingsFor(toolId));
  const result = await config.process(buffer, settings, filename);
  return result.buffer;
}

interface FrameShape {
  pages: number;
  width: number;
  pageHeight: number;
}

async function frameShape(buffer: Buffer): Promise<FrameShape> {
  const meta = await sharp(buffer, { animated: true }).metadata();
  // Sharp reports no pages for an APNG, so the chunk table answers instead.
  const apngFrames = apngFrameCount(buffer);
  if (apngFrames !== null && apngFrames > 1) {
    return {
      pages: apngFrames,
      width: meta.width ?? 0,
      pageHeight: meta.height ?? 0,
    };
  }
  const pages = meta.pages ?? 1;
  return {
    pages,
    width: meta.width ?? 0,
    // Sharp only reports pageHeight for multi-page images; a still's frame
    // height is just its height.
    pageHeight: meta.pageHeight ?? meta.height ?? 0,
  };
}

async function frameTiming(buffer: Buffer): Promise<{ delay?: number[]; loop?: number }> {
  const apng = readApng(buffer);
  if (apng) return { delay: apng.frames.map((frame) => frame.delayMs), loop: apng.loop };
  const meta = await sharp(buffer, { animated: true }).metadata();
  return { delay: meta.delay, loop: meta.loop };
}

/** Collapse an animation to its first frame, keeping the container format. */
async function firstFrameOnly(buffer: Buffer, format: "gif" | "webp" | "apng"): Promise<Buffer> {
  const still = sharp(buffer, { pages: 1 });
  if (format === "gif") return await still.gif().toBuffer();
  if (format === "webp") return await still.webp().toBuffer();
  // Sharp decodes APNG frame 1 already, so a PNG is the whole conversion.
  return await still.png().toBuffer();
}

/** Timing deliberately unlike Sharp's defaults, so a dropped delay shows up. */
const FRAME_DELAYS = [80, 120, 200];
const FRAME_LOOP = 5;
const FRAME_SIZE = 80;

/**
 * A 3-frame GIF whose frames differ in brightness, built rather than read.
 *
 * `animated.gif` is three flat colour fields, which is the wrong input for a
 * frame-count assertion: several tools map two of those fields onto the same
 * colour, and the GIF encoder then merges the duplicate frames and adds their
 * delays together, which is correct behaviour rather than a lost frame.
 * Photographic frames avoid that but make the assertion depend on a 190KB
 * binary staying distinct through every tool's transform.
 *
 * Luminance is the property that survives this whole catalogue: duotone goes
 * through greyscale, pixelate averages blocks, and everything downscales, all
 * of which collapse a hue difference and keep a brightness one.
 */
const gifSource = (() => {
  let cached: Promise<Buffer> | undefined;
  const build = async (): Promise<Buffer> => {
    const frames = await Promise.all(
      [60, 130, 210].map((base) =>
        sharp({
          create: {
            width: FRAME_SIZE,
            height: FRAME_SIZE,
            channels: 3,
            background: { r: base, g: base, b: base },
          },
        })
          // A gradient rather than a flat field, so block-averaging tools have
          // something to average.
          .composite([
            {
              input: Buffer.from(
                `<svg width="${FRAME_SIZE}" height="${FRAME_SIZE}"><defs><linearGradient id="g"><stop offset="0%" stop-color="#000" stop-opacity="0.5"/><stop offset="100%" stop-color="#fff" stop-opacity="0.5"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`,
              ),
            },
          ])
          .png()
          .toBuffer(),
      ),
    );
    return await sharp(frames, { join: { across: 1, animated: true } })
      .gif({ delay: FRAME_DELAYS, loop: FRAME_LOOP })
      .toBuffer();
  };
  return (): Promise<Buffer> => {
    cached ??= build();
    return cached;
  };
})();

/**
 * The APNG fixture is 48x48, smaller than the default crop region the matrix
 * runs with, so its frames are grown onto the same 80x80 canvas as
 * `gifSource`. Delays and loop differ from Sharp's defaults so a dropped one
 * shows up.
 */
const APNG_DELAYS = [80, 120, 200, 140];
const APNG_LOOP = 5;

const apngSource = (() => {
  let cached: Promise<Buffer> | undefined;
  const build = async (): Promise<Buffer> => {
    const frames = await decodeApngFrames(readFixture(fixtures.image.animated.apng));
    const resized = await Promise.all(
      frames.map((frame) => sharp(frame).resize(FRAME_SIZE, FRAME_SIZE).png().toBuffer()),
    );
    return await encodeApng(resized, APNG_DELAYS, APNG_LOOP);
  };
  return (): Promise<Buffer> => {
    cached ??= build();
    return cached;
  };
})();

describe.each([
  {
    label: "a 3-frame GIF",
    load: gifSource,
    filename: "frames.gif",
    format: "gif" as const,
    pages: 3,
  },
  {
    label: "animated.webp",
    load: async () => readFixture(fixtures.image.animated.webp),
    filename: "animated.webp",
    format: "webp" as const,
    pages: 3,
  },
  {
    label: "animated.apng",
    load: apngSource,
    filename: "animated.apng",
    format: "apng" as const,
    pages: 4,
  },
])("$label round-trips through image tools (#1083)", ({ load, filename, format, pages }) => {
  it.each(ROUND_TRIP_TOOLS)("%s keeps every frame, at frame size", async (toolId) => {
    const source = await load();
    const stillIn = await firstFrameOnly(source, format);

    const animated = await frameShape(await runTool(toolId, source, filename));
    // The same tool over one still frame says what shape a frame should be,
    // which beats hard-coding a number per tool. Asserting it together with the
    // page count matters: on its own the shape check passes for a flattened
    // result, because then both runs are the same single frame.
    const still = await frameShape(await runTool(toolId, stillIn, filename));

    expect(animated).toEqual({
      pages,
      width: still.width,
      pageHeight: still.pageHeight,
    });
  });

  it("adjust-colors with effect=invert preserves all frames and opaque alpha (#3132)", async () => {
    const config = getToolConfig("adjust-colors");
    if (!config) throw new Error("adjust-colors must be registered");
    const source = await load();
    const stillIn = await firstFrameOnly(source, format);
    const settings = config.settingsSchema.parse({ effect: "invert" });

    const animatedOut = (await config.process(source, settings, filename)).buffer;
    const stillOut = (await config.process(stillIn, settings, filename)).buffer;
    const animated = await frameShape(animatedOut);
    const still = await frameShape(stillOut);

    expect(animated).toEqual({
      pages,
      width: still.width,
      pageHeight: still.pageHeight,
    });

    const { data, info } = await sharp(animatedOut, { animated: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // The fixture's corner is transparent, so the alpha check reads the middle
    // of frame 1, which every format's first frame renders opaque.
    const centre = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
    expect(data[centre + 3]).toBe(255);
    // Sharp only stacks GIF and WebP frames; the APNG frame count is asserted
    // above and its first frame decodes on its own.
    if (format !== "apng") expect(info.height).toBe(still.pageHeight * pages);
  });
});

describe("APNG round-trip keeps timing (#1181)", () => {
  // A rebuild that drops the delay array still keeps every frame, so the frame
  // count alone would not catch it.
  it.each(["compress", "pixelate", "rotate"])(
    "%s keeps frame delays and loop count",
    async (toolId) => {
      const out = await runTool(toolId, await apngSource(), "animated.apng");
      expect(await frameTiming(out)).toEqual({ delay: APNG_DELAYS, loop: APNG_LOOP });
    },
  );
});

describe("adjust-colors invert preserves animated.gif frames and inverted RGB (#3132)", () => {
  it("inverts all 3 frames of animated.gif without negating alpha into a 1-frame transparent GIF", async () => {
    const config = getToolConfig("adjust-colors");
    if (!config) throw new Error("adjust-colors must be registered");
    const source = readFixture(fixtures.image.animated.gif);
    const settings = config.settingsSchema.parse({ effect: "invert" });

    const { buffer } = await config.process(source, settings, "animated.gif");
    expect(await frameShape(buffer)).toEqual({ pages: 3, width: 100, pageHeight: 100 });

    const { data, info } = await sharp(buffer, { animated: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const stride = 100 * 100 * info.channels;
    expect([...data.slice(0, 4)]).toEqual([0, 255, 255, 255]);
    expect([...data.slice(stride, stride + 4)]).toEqual([255, 0, 255, 255]);
    expect([...data.slice(stride * 2, stride * 2 + 4)]).toEqual([255, 255, 0, 255]);

    const recombInverted = (
      await config.process(
        source,
        config.settingsSchema.parse({ red: 50, effect: "invert" }),
        "animated.gif",
      )
    ).buffer;
    expect(await frameShape(recombInverted)).toEqual({ pages: 3, width: 100, pageHeight: 100 });
    const recombRaw = await sharp(recombInverted, { animated: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([...recombRaw.data.slice(0, 4)]).toEqual([128, 255, 255, 255]);
    expect([...recombRaw.data.slice(stride, stride + 4)]).toEqual([255, 0, 255, 255]);
    expect([...recombRaw.data.slice(stride * 2, stride * 2 + 4)]).toEqual([255, 255, 0, 255]);
  });
});

describe("neighbourhood operators do not read across the frame seam (#1083)", () => {
  /**
   * Two flat frames, one dark and one bright, stacked.
   *
   * Sharp's `sharpen`, `blur`, `median` and `convolve` are not page-aware: run
   * over the stacked strip they sample rows belonging to the next frame, so
   * each frame picks up a halo along the edge where it meets its neighbour.
   * A flat frame makes that unmissable, because any variation within a frame
   * can only have come from outside it.
   */
  async function twoFlatFrames(): Promise<Buffer> {
    const frames = await Promise.all(
      [60, 220].map((v) =>
        sharp({
          create: { width: 40, height: 40, channels: 3, background: { r: v, g: v, b: v } },
        })
          .png()
          .toBuffer(),
      ),
    );
    return await sharp(frames, { join: { across: 1, animated: true } })
      .gif()
      .toBuffer();
  }

  /** Every distinct luminance found in one frame of the result. */
  async function frameTones(buffer: Buffer, page: number): Promise<number[]> {
    const { data, info } = await sharp(buffer, { animated: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const meta = await sharp(buffer, { animated: true }).metadata();
    const pageHeight = meta.pageHeight ?? info.height;
    const tones = new Set<number>();
    for (let y = 0; y < pageHeight; y++) {
      for (let x = 0; x < info.width; x++) {
        tones.add(data[((page * pageHeight + y) * info.width + x) * info.channels]);
      }
    }
    return [...tones].sort((a, b) => a - b);
  }

  it.each([
    { toolId: "sharpening", settings: {} },
    { toolId: "adjust-colors", settings: { sharpness: 80 } },
  ])("$toolId leaves a flat frame flat", async ({ toolId, settings }) => {
    const config = getToolConfig(toolId);
    if (!config) throw new Error(`${toolId} must be registered`);

    const result = await config.process(
      await twoFlatFrames(),
      config.settingsSchema.parse(settings),
      "flat.gif",
    );

    // GIF quantisation can shift a tone, so this asks for one tone per frame
    // rather than an exact value.
    expect(await frameTones(result.buffer, 0)).toHaveLength(1);
    expect(await frameTones(result.buffer, 1)).toHaveLength(1);
  });
});

describe("rebuilding an animation keeps its timing (#1083)", () => {
  // Every per-frame tool rebuilds the animation from scratch. Drop the delay
  // and loop arguments on that rebuild and the frame count still checks out,
  // while the result plays at full speed and stops after one pass.
  it.each(ROUND_TRIP_TOOLS)("%s keeps frame delays and loop count", async (toolId) => {
    const out = await runTool(toolId, await gifSource(), "frames.gif");

    expect(await frameTiming(out)).toEqual({ delay: FRAME_DELAYS, loop: FRAME_LOOP });
  });
});

describe("compress keeps animation across both modes (#1083)", () => {
  it("preserves all 30 frames of a longer GIF", async () => {
    const source = readFixture(fixtures.image.animated.real);
    const out = await runTool("compress", source, "animated-simpsons.gif");

    expect((await frameShape(out)).pages).toBe(30);
  });

  it("preserves frames when the target size forces the engine to downscale", async () => {
    // The binary search gives up on quality alone and falls into the resize
    // fallback, the one place the engine's new animated flag meets .resize().
    // Sized off the strip, that would stretch every frame by the frame count.
    // processV2 is the path the worker runs (#1272), so this guards production.
    const source = readFixture(fixtures.image.animated.real);
    const config = getToolConfig("compress");
    if (!config?.processV2) throw new Error("compress must be registered with processV2");

    const result = await config.processV2({
      inputs: [{ buffer: source, filename: "animated-simpsons.gif", ref: "in" }],
      settings: { mode: "targetSize", targetSizeKb: 40 },
      scratchDir: "/nonexistent",
      signal: new AbortController().signal,
      report: () => {},
    });
    if (!result.buffer) throw new Error("compress must return a buffer");
    const shape = await frameShape(result.buffer);

    expect(shape.pages).toBe(30);
    // The source frames are square, so a strip-sized downscale shows up here.
    expect(shape.pageHeight).toBe(shape.width);
    // resizedTo reports one frame, not the stacked strip.
    expect(result.resultPayload).toEqual({
      targetKb: 40,
      resizedTo: { width: shape.width, height: shape.pageHeight },
    });
  });

  it("preserves frames in targetSize mode, which re-encodes through the engine", async () => {
    const source = readFixture(fixtures.image.animated.gif);
    const config = getToolConfig("compress");
    if (!config) throw new Error("compress must be registered");
    const settings = config.settingsSchema.parse({
      mode: "targetSize",
      targetSizeKb: Math.ceil(source.length / 1024),
    });

    const result = await config.process(source, settings, "animated.gif");

    expect((await frameShape(result.buffer)).pages).toBe(3);
  });
});

describe("geometry read off the frame, not the strip (#1083)", () => {
  // Under `animated: true` Sharp stacks the frames, so `metadata.height` is
  // pages x frame height. Sizing anything off that and handing it back to a
  // page-aware operation stretches every frame by the frame count.
  // `defaultSettingsFor` happens to pick the two settings that dodge this, so
  // these cases name the dangerous ones explicitly.
  async function runWith(toolId: string, settings: Record<string, unknown>): Promise<Buffer> {
    const config = getToolConfig(toolId);
    if (!config) throw new Error(`${toolId} must be registered`);
    const result = await config.process(
      await gifSource(),
      config.settingsSchema.parse(settings),
      "frames.gif",
    );
    return result.buffer;
  }

  it.each([
    { label: "percentage", settings: { percentage: 50 }, width: 40, pageHeight: 40 },
    {
      label: "withoutEnlargement past the frame size",
      settings: { width: 500, height: 500, withoutEnlargement: true },
      width: 80,
      pageHeight: 80,
    },
  ])(
    "resize by $label sizes each frame, not the strip",
    async ({ settings, width, pageHeight }) => {
      const shape = await frameShape(await runWith("resize", settings));

      expect(shape).toEqual({ pages: 3, width, pageHeight });
    },
  );

  it("crops by percent against the frame", async () => {
    const shape = await frameShape(
      await runWith("crop", { left: 0, top: 0, width: 50, height: 50, unit: "percent" }),
    );

    expect(shape).toEqual({ pages: 3, width: 40, pageHeight: 40 });
  });

  it("rejects a crop taller than one frame with a readable error", async () => {
    // Measured against the strip this fits, so the bounds guard waves it
    // through and libvips dies with "extract_area: bad extract area".
    await expect(runWith("crop", { left: 0, top: 0, width: 80, height: 200 })).rejects.toThrow(
      /exceeds image height/,
    );
  });
});

describe("a setting that needs alpha does not cost the animation (#1083)", () => {
  // GIF carries one bit of alpha, so these settings have to change container.
  // PNG is the natural choice and cannot hold frames, which flattens the
  // animation as silently as the original bug did. WebP has both.
  it.each([
    {
      toolId: "replace-color",
      settings: { makeTransparent: true },
      expectedFilename: "frames.webp",
    },
    {
      toolId: "image-pad",
      settings: { background: "transparent" },
      expectedFilename: "frames_padded.webp",
    },
    {
      toolId: "border",
      settings: { cornerRadius: 10 },
      expectedFilename: "frames.webp",
    },
    {
      toolId: "border",
      settings: { shadow: true },
      expectedFilename: "frames.webp",
    },
  ])(
    "$toolId falls back to WebP rather than PNG",
    async ({ toolId, settings, expectedFilename }) => {
      const config = getToolConfig(toolId);
      if (!config) throw new Error(`${toolId} must be registered`);

      const result = await config.process(
        await gifSource(),
        config.settingsSchema.parse(settings),
        "frames.gif",
      );

      expect(result.contentType).toBe("image/webp");
      expect(result.filename).toBe(expectedFilename);
      expect((await frameShape(result.buffer)).pages).toBe(3);
    },
  );

  it.each([
    {
      toolId: "replace-color",
      settings: { makeTransparent: true },
      expectedFilename: "test-200x150.png",
    },
    {
      toolId: "image-pad",
      settings: { background: "transparent" },
      expectedFilename: "test-200x150_padded.png",
    },
    {
      toolId: "border",
      settings: { cornerRadius: 10 },
      expectedFilename: "test-200x150.png",
    },
    {
      toolId: "border",
      settings: { shadow: true },
      expectedFilename: "test-200x150.png",
    },
  ])("$toolId still returns PNG for a still", async ({ toolId, settings, expectedFilename }) => {
    const config = getToolConfig(toolId);
    if (!config) throw new Error(`${toolId} must be registered`);

    const result = await config.process(
      readFixture(fixtures.image.base.png200),
      config.settingsSchema.parse(settings),
      "test-200x150.png",
    );

    expect(result.contentType).toBe("image/png");
    expect(result.filename).toBe(expectedFilename);
  });

  it.each([
    {
      label: "still JPEG with .jpg extension",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: "test-100x100.jpg",
      settings: { makeTransparent: true },
      expectedContentType: "image/png",
      expectedFilename: "test-100x100.png",
    },
    {
      label: "still JPEG without extension",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: "image",
      settings: { makeTransparent: true },
      expectedContentType: "image/png",
      expectedFilename: "image.png",
    },
    {
      label: "animated GIF without extension",
      load: gifSource,
      filename: "frames",
      settings: { makeTransparent: true },
      expectedContentType: "image/webp",
      expectedFilename: "frames.webp",
    },
    {
      label: "single-frame GIF",
      load: async () => firstFrameOnly(await gifSource(), "gif"),
      filename: "still.gif",
      settings: { makeTransparent: true },
      expectedContentType: "image/png",
      expectedFilename: "still.png",
    },
    {
      label: "still JPEG when makeTransparent is false",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: "test-100x100.jpg",
      settings: { makeTransparent: false },
      expectedContentType: "image/jpeg",
      expectedFilename: "test-100x100.jpg",
    },
  ])(
    "replace-color updates filename extension only when container changes ($label) (#3048)",
    async ({ load, filename, settings, expectedContentType, expectedFilename }) => {
      const config = getToolConfig("replace-color");
      if (!config) throw new Error("replace-color must be registered");

      const result = await config.process(
        await load(),
        config.settingsSchema.parse(settings),
        filename,
      );

      expect(result.contentType).toBe(expectedContentType);
      expect(result.filename).toBe(expectedFilename);
    },
  );

  it.each([
    {
      label: "still JPEG with .jpg extension and cornerRadius",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: "test-100x100.jpg",
      settings: { cornerRadius: 10 },
      expectedContentType: "image/png",
      expectedFilename: "test-100x100.png",
    },
    {
      label: "still JPEG without extension and cornerRadius",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: "image",
      settings: { cornerRadius: 10 },
      expectedContentType: "image/png",
      expectedFilename: "image.png",
    },
    {
      label: "still JPEG with dotfile filename and shadow",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: ".hidden",
      settings: { shadow: true },
      expectedContentType: "image/png",
      expectedFilename: ".hidden.png",
    },
    {
      label: "animated GIF without extension and cornerRadius",
      load: gifSource,
      filename: "frames",
      settings: { cornerRadius: 10 },
      expectedContentType: "image/webp",
      expectedFilename: "frames.webp",
    },
    {
      label: "animated GIF with dotfile filename and shadow",
      load: gifSource,
      filename: ".frames",
      settings: { shadow: true },
      expectedContentType: "image/webp",
      expectedFilename: ".frames.webp",
    },
    {
      label: "single-frame GIF with cornerRadius",
      load: async () => firstFrameOnly(await gifSource(), "gif"),
      filename: "still.gif",
      settings: { cornerRadius: 10 },
      expectedContentType: "image/png",
      expectedFilename: "still.png",
    },
    {
      label: "still JPEG when neither cornerRadius nor shadow is enabled",
      load: async () => readFixture(fixtures.image.base.jpg100),
      filename: "test-100x100.jpg",
      settings: { borderWidth: 10 },
      expectedContentType: "image/jpeg",
      expectedFilename: "test-100x100.jpg",
    },
  ])(
    "border updates filename extension only when container changes ($label) (#3067)",
    async ({ load, filename, settings, expectedContentType, expectedFilename }) => {
      const config = getToolConfig("border");
      if (!config) throw new Error("border must be registered");

      const result = await config.process(
        await load(),
        config.settingsSchema.parse(settings),
        filename,
      );

      expect(result.contentType).toBe(expectedContentType);
      expect(result.filename).toBe(expectedFilename);
    },
  );
});

describe("converting an animation to a still format does not stack frames (#1083)", () => {
  // Encoding a multi-frame pipeline as JPEG, PNG or AVIF does not drop the
  // extra frames, it writes them as one image `pages` times taller. Opening the
  // input as an animation has to be gated on the output format, not the input.
  it.each(["jpeg", "png", "avif"] as const)(
    "optimize-for-web to %s returns one frame at frame size",
    async (format) => {
      const config = getToolConfig("optimize-for-web");
      if (!config) throw new Error("optimize-for-web must be registered");
      const source = await gifSource();
      const frameHeight = (await frameShape(source)).pageHeight;

      const result = await config.process(
        source,
        config.settingsSchema.parse({ format }),
        "frames.gif",
      );
      const shape = await frameShape(result.buffer);

      expect(shape.pages).toBe(1);
      expect(shape.pageHeight).toBe(frameHeight);
    },
  );
});

describe("circle-crop and rounded-crop keep animation by emitting WebP (#1182)", () => {
  // Both tools punch transparent corners, so PNG is the right container for a
  // still. PNG cannot hold frames, and Sharp cannot write APNG (#1181), so an
  // animation switches to WebP, which carries 8-bit alpha. GIF is not an
  // option: its 1-bit alpha would jag the circle edge.
  it.each([
    { toolId: "circle-crop", suffix: "_circle" },
    { toolId: "rounded-crop", suffix: "_rounded" },
  ])("$toolId returns an animated WebP for a multi-frame GIF", async ({ toolId, suffix }) => {
    const config = getToolConfig(toolId);
    if (!config) throw new Error(`${toolId} must be registered`);

    const result = await config.process(
      await gifSource(),
      config.settingsSchema.parse(defaultSettingsFor(toolId)),
      "frames.gif",
    );

    expect(result.contentType).toBe("image/webp");
    expect(result.filename).toBe(`frames${suffix}.webp`);
    expect(await frameShape(result.buffer)).toEqual({
      pages: 3,
      width: FRAME_SIZE,
      pageHeight: FRAME_SIZE,
    });
    expect(await frameTiming(result.buffer)).toEqual({ delay: FRAME_DELAYS, loop: FRAME_LOOP });
  });

  it.each([
    { toolId: "circle-crop", expectedFilename: "test-200x150_circle.png" },
    { toolId: "rounded-crop", expectedFilename: "test-200x150_rounded.png" },
  ])("$toolId keeps PNG for a still", async ({ toolId, expectedFilename }) => {
    const config = getToolConfig(toolId);
    if (!config) throw new Error(`${toolId} must be registered`);

    const result = await config.process(
      readFixture(fixtures.image.base.png200),
      config.settingsSchema.parse(defaultSettingsFor(toolId)),
      "test-200x150.png",
    );

    expect(result.contentType).toBe("image/png");
    expect(result.filename).toBe(expectedFilename);
    expect((await frameShape(result.buffer)).pages).toBe(1);
  });
});

describe("rotate handles animation Sharp cannot rotate in one pass (#1083)", () => {
  /** Centre pixel of each frame, as "r,g,b". */
  async function frameCentres(buffer: Buffer): Promise<string[]> {
    const { data, info } = await sharp(buffer, { animated: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const meta = await sharp(buffer, { animated: true }).metadata();
    const pages = meta.pages ?? 1;
    const pageHeight = meta.pageHeight ?? info.height;
    const width = info.width;

    return Array.from({ length: pages }, (_, page) => {
      const y = page * pageHeight + Math.floor(pageHeight / 2);
      const offset = (y * width + Math.floor(width / 2)) * info.channels;
      return `${data[offset]},${data[offset + 1]},${data[offset + 2]}`;
    });
  }

  async function runRotate(settings: Record<string, unknown>): Promise<Buffer> {
    const config = getToolConfig("rotate");
    if (!config) throw new Error("rotate must be registered");
    const source = readFixture(fixtures.image.animated.gif);
    const result = await config.process(
      source,
      config.settingsSchema.parse(settings),
      "animated.gif",
    );
    return result.buffer;
  }

  it("rotates a non-square animation without flattening it", async () => {
    // A 100x50 frame makes a 90 degree turn visible in the dimensions.
    const source = readFixture(fixtures.image.animated.gif);
    const oblong = await sharp(source, { animated: true }).resize(100, 50).gif().toBuffer();

    const config = getToolConfig("rotate");
    if (!config) throw new Error("rotate must be registered");
    const result = await config.process(
      oblong,
      config.settingsSchema.parse({ angle: 90 }),
      "oblong.gif",
    );

    const shape = await frameShape(result.buffer);
    expect(shape).toEqual({ pages: 3, width: 50, pageHeight: 100 });
  });

  it("keeps frame order when flipping vertically", async () => {
    // Flipping the strip in one pass mirrors it end to end, which plays the
    // animation backwards on top of flipping each frame.
    const before = await frameCentres(readFixture(fixtures.image.animated.gif));
    const after = await frameCentres(await runRotate({ vertical: true }));

    expect(after).toEqual(before);
  });
});

describe("still images are untouched by the animated path (#1083)", () => {
  it("leaves a single-frame PNG as a single frame", async () => {
    const source = readFixture(fixtures.image.base.png200);
    const out = await runTool("compress", source, "test-200x150.png");
    const shape = await frameShape(out);

    expect(shape).toEqual({ pages: 1, width: 200, pageHeight: 150 });
  });
});

describe("gif-tools reverse and rotate preserve each frame's colours (#1221)", () => {
  const FRAME_COLOURS = ["220,30,30", "30,200,60", "40,60,220"] as const;

  async function rgbThreeFrameGif(): Promise<Buffer> {
    const frames = await Promise.all(
      [
        { r: 220, g: 30, b: 30 },
        { r: 30, g: 200, b: 60 },
        { r: 40, g: 60, b: 220 },
      ].map((background) =>
        sharp({
          create: { width: 40, height: 24, channels: 3, background },
        })
          .png()
          .toBuffer(),
      ),
    );
    return await sharp(frames, { join: { across: 1, animated: true } })
      .gif({ delay: FRAME_DELAYS, loop: FRAME_LOOP })
      .toBuffer();
  }

  async function frameCentres(buffer: Buffer): Promise<string[]> {
    const { data, info } = await sharp(buffer, { animated: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const meta = await sharp(buffer, { animated: true }).metadata();
    const pages = meta.pages ?? 1;
    const pageHeight = meta.pageHeight ?? info.height;
    const width = info.width;

    return Array.from({ length: pages }, (_, page) => {
      const y = page * pageHeight + Math.floor(pageHeight / 2);
      const offset = (y * width + Math.floor(width / 2)) * info.channels;
      return `${data[offset]},${data[offset + 1]},${data[offset + 2]}`;
    });
  }

  async function runGifTools(settings: Record<string, unknown>, input?: Buffer): Promise<Buffer> {
    const config = getToolConfig("gif-tools");
    if (!config) throw new Error("gif-tools must be registered");
    const result = await config.process(
      input ?? (await rgbThreeFrameGif()),
      config.settingsSchema.parse(settings),
      "rgb.gif",
    );
    return result.buffer;
  }

  it("reverse flips frame colours and delays without painting every frame in the last frame's palette", async () => {
    const out = await runGifTools({ mode: "reverse", speedFactor: 2, loop: 4 });

    expect(await frameCentres(out)).toEqual([...FRAME_COLOURS].reverse());
    expect(await frameTiming(out)).toEqual({
      delay: [100, 60, 40],
      loop: 4,
    });
  });

  it("rotate 90 degrees keeps every frame's colour and swaps frame dimensions", async () => {
    const out = await runGifTools({ mode: "rotate", angle: 90, loop: 3 });

    expect(await frameCentres(out)).toEqual([...FRAME_COLOURS]);
    expect(await frameShape(out)).toEqual({ pages: 3, width: 24, pageHeight: 40 });
    expect(await frameTiming(out)).toEqual({ delay: FRAME_DELAYS, loop: 3 });
  });

  it("rotate with horizontal and vertical flips keeps every frame's colour and order", async () => {
    const out = await runGifTools({ mode: "rotate", flipH: true, flipV: true, loop: 2 });

    expect(await frameCentres(out)).toEqual([...FRAME_COLOURS]);
    expect(await frameTiming(out)).toEqual({ delay: FRAME_DELAYS, loop: 2 });
  });

  it("rotate 90 degrees on a single-frame GIF keeps its colour and swaps dimensions", async () => {
    const singleGif = await sharp({
      create: { width: 40, height: 24, channels: 3, background: { r: 30, g: 200, b: 60 } },
    })
      .gif()
      .toBuffer();

    const out = await runGifTools({ mode: "rotate", angle: 90 }, singleGif);

    expect(await frameCentres(out)).toEqual(["30,200,60"]);
    expect(await frameShape(out)).toEqual({ pages: 1, width: 24, pageHeight: 40 });
  });
});

describe("animation detection inspects buffer format, not filename extension or document pages (#2549)", () => {
  it.each([
    {
      label: "animated GIF named frames.png -> webp",
      load: gifSource,
      filename: "frames.png",
      format: "webp" as const,
      expectedContentType: "image/webp",
      expectedFilename: "frames.webp",
    },
    {
      label: "animated WebP with extensionless filename -> gif",
      load: async () => readFixture(fixtures.image.animated.webp),
      filename: "animation",
      format: "gif" as const,
      expectedContentType: "image/gif",
      expectedFilename: "animation.gif",
    },
    {
      label: "animated APNG -> webp keeps every frame (#1181)",
      load: async () => readFixture(fixtures.image.animated.apng),
      filename: "animated.apng",
      format: "webp" as const,
      expectedContentType: "image/webp",
      expectedFilename: "animated.webp",
    },
    {
      label: "animated APNG -> png keeps every frame (#1181)",
      load: async () => readFixture(fixtures.image.animated.apng),
      filename: "animated.apng",
      format: "png" as const,
      expectedContentType: "image/png",
      expectedFilename: "animated.png",
    },
  ])(
    "convert preserves animation frames for $label",
    async ({ load, filename, format, expectedContentType, expectedFilename }) => {
      const convertTool = getToolConfig("convert");
      if (!convertTool) throw new Error("convert must be registered");
      const source = await load();
      const sourceShape = await frameShape(source);

      const result = await convertTool.process(
        source,
        convertTool.settingsSchema.parse({ format }),
        filename,
      );

      expect(result.contentType).toBe(expectedContentType);
      expect(result.filename).toBe(expectedFilename);
      expect(await frameShape(result.buffer)).toEqual(sourceShape);
    },
  );

  it("treats multipage.tiff as a still in readAnimationFor and isAnimated", async () => {
    const tiff = readFixture(fixtures.image.multipageTiff);

    expect(await readAnimationFor(tiff, "webp")).toEqual({
      animated: false,
      pages: 1,
      pageHeight: 0,
      width: 0,
    });
    expect(await readAnimationFor(tiff, "gif")).toEqual({
      animated: false,
      pages: 1,
      pageHeight: 0,
      width: 0,
    });
    expect(await isAnimated(tiff)).toBe(false);
  });

  it.each([
    {
      toolId: "optimize-for-web",
      settings: { format: "webp" },
      expectedContentType: "image/webp",
      expectedFilename: "multipage.webp",
      expectedShape: { pages: 1, width: 800, pageHeight: 600 },
    },
    {
      toolId: "convert",
      settings: { format: "webp" },
      expectedContentType: "image/webp",
      expectedFilename: "multipage.webp",
      expectedShape: { pages: 1, width: 800, pageHeight: 600 },
    },
    {
      toolId: "convert",
      settings: { format: "gif" },
      expectedContentType: "image/gif",
      expectedFilename: "multipage.gif",
      expectedShape: { pages: 1, width: 800, pageHeight: 600 },
    },
  ])(
    "$toolId converts multipage.tiff page 1 as a single-frame still instead of an animation",
    async ({ toolId, settings, expectedContentType, expectedFilename, expectedShape }) => {
      const config = getToolConfig(toolId);
      if (!config) throw new Error(`${toolId} must be registered`);

      const result = await config.process(
        readFixture(fixtures.image.multipageTiff),
        config.settingsSchema.parse(settings),
        "multipage.tiff",
      );

      expect(result.contentType).toBe(expectedContentType);
      expect(result.filename).toBe(expectedFilename);
      expect(await frameShape(result.buffer)).toEqual(expectedShape);
    },
  );
});

describe("readAnimation rethrows DecoderOutOfMemoryError on metadata() OOM (#3836)", () => {
  it("rethrows DecoderOutOfMemoryError without logging warn when sharp.metadata() hits V8 OOM or libheif allocation failure", async () => {
    const source = await gifSource();
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      for (const buildErr of [
        () => new RangeError("Array buffer allocation failed"),
        () =>
          new Error(
            "heif: Memory allocation error: Unspecified: Allocating 4147215 bytes failed (4.1000)",
          ),
      ]) {
        const metaSpy = vi.spyOn(sharp.prototype, "metadata");
        try {
          for (const call of [
            () => readAnimationFor(source, "gif"),
            () => readAnimationFor(source, "webp"),
            () => isAnimated(source),
            () => runPerFrame(source, outputFormatFor("gif"), async (frame) => frame),
          ]) {
            const oomErr = buildErr();
            metaSpy.mockRejectedValueOnce(oomErr);
            const thrown = await call().catch((e: unknown) => e);
            expect(thrown).toBeInstanceOf(DecoderOutOfMemoryError);
            expect(thrown).toMatchObject({
              name: "DecoderOutOfMemoryError",
              statusCode: 503,
              code: "ENGINE_UNAVAILABLE",
              cause: oomErr,
            });
          }
          expect(warnSpy).not.toHaveBeenCalled();
        } finally {
          metaSpy.mockRestore();
        }
      }
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("propagates DecoderOutOfMemoryError from strip-metadata instead of silently dropping frames past frame 1 when readAnimationFor hits OOM", async () => {
    const source = await gifSource();
    const stripConfig = getToolConfig("strip-metadata");
    if (!stripConfig) throw new Error("strip-metadata must be registered");
    const settings = stripConfig.settingsSchema.parse({});

    const origMetadata = sharp.prototype.metadata;
    const v8Oom = new RangeError("Array buffer allocation failed");
    let callCount = 0;
    const metaSpy = vi.spyOn(sharp.prototype, "metadata").mockImplementation(function (
      this: Sharp,
    ) {
      callCount++;
      // Call 1 is strip-metadata reading the input format; call 2 is readAnimationFor.
      if (callCount === 2) {
        return Promise.reject(v8Oom);
      }
      return origMetadata.call(this);
    });
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      const thrown = await stripConfig
        .process(source, settings, "frames.gif")
        .catch((e: unknown) => e);
      expect(thrown).toBeInstanceOf(DecoderOutOfMemoryError);
      expect(thrown).toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        cause: v8Oom,
      });
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      metaSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("still logs a warning and returns STILL when sharp.metadata() rejects with a non-OOM error", async () => {
    const source = await gifSource();
    const secLimitErr = new Error(
      "heif: Memory allocation error: Security limit exceeded: Allocating 2147483648 bytes exceeds the security limit of 536870912 bytes",
    );
    const metaSpy = vi.spyOn(sharp.prototype, "metadata").mockRejectedValueOnce(secLimitErr);
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      expect(await readAnimationFor(source, "gif")).toEqual({
        animated: false,
        pages: 1,
        pageHeight: 0,
        width: 0,
      });
      expect(warnSpy).toHaveBeenCalledOnce();
    } finally {
      metaSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
