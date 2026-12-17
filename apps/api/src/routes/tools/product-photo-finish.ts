import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeBackground } from "@snapotter/ai";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { assertSingleFrameFor } from "../../lib/animated-image.js";
import { autoOrient } from "../../lib/auto-orient.js";
import { applyEffects } from "../../lib/bg-effects.js";
import { growBoxByPercent } from "../../lib/crop-box.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { outputFormatFor } from "../../lib/output-format.js";
import {
  alphaBoundingBox,
  chooseFinish,
  finishPixels,
  measureLuminance,
  withAlpha,
} from "../../lib/product-photo.js";
import { createToolRoute } from "../tool-factory.js";

const DEFAULT_QUALITY = 95;

const settingsSchema = z.object({
  // Percent of the subject box, half on each side: the same meaning as the
  // padding in Smart Crop's trim mode. 6 is the 3% per side the recipe was
  // calibrated with.
  margin: z.number().int().min(0).max(50).default(6),
  // Multiplier on the gamma lift. 0 leaves the exposure alone.
  liftStrength: z.number().min(0).max(2).default(1),
  backdrop: z.enum(["keep", "color"]).default("keep"),
  backgroundColor: hexColor.default("#ffffff"),
  outputFormat: z.enum(["png", "jpeg", "webp", "avif"]).default("png"),
  quality: z.number().int().min(1).max(100).optional(),
});

type Settings = z.output<typeof settingsSchema>;

async function readAlpha(rgba: Buffer): Promise<{ alpha: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(rgba)
    .ensureAlpha()
    .extractChannel(3)
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { alpha: data, width: info.width, height: info.height };
}

export async function finishProductPhoto(
  inputBuffer: Buffer,
  settings: Settings,
  filename: string,
  ctx?: { scratchDir?: string; signal?: AbortSignal; report?: (p: number, s?: string) => void },
) {
  // One background-removal call covers the whole file, so a GIF, animated
  // WebP, APNG or multi-page TIFF would be finished from its first frame and
  // the rest silently dropped. Refuse it instead (#6381). assertSingleFrameFor
  // only fires for the output container that keeps frames, hence one call each.
  for (const container of ["webp", "png", "tiff"])
    await assertSingleFrameFor(inputBuffer, container);
  const oriented = await autoOrient(inputBuffer);
  const scratchDir = ctx?.scratchDir ?? join(tmpdir(), "snapotter-scratch", randomUUID());
  const needsCleanup = !ctx?.scratchDir;
  if (needsCleanup) await mkdir(scratchDir, { recursive: true });

  let cutout: Buffer;
  try {
    ctx?.report?.(10, "Finding the subject");
    cutout = await removeBackground(oriented, scratchDir, {
      signal: ctx?.signal,
      toolId: "product-photo-finish",
    });
  } catch (err) {
    throw await asInputErrorIfUndecodable(oriented, err);
  } finally {
    if (needsCleanup) await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }

  const { alpha, width, height } = await readAlpha(cutout);
  const original = await sharp(oriented).metadata();
  if (original.width !== width || original.height !== height) {
    throw new Error(
      `Background removal returned ${width} x ${height} for a ${original.width} x ${original.height} image`,
    );
  }
  const box = alphaBoundingBox(alpha, width, height);
  if (!box) {
    throw new ToolInputError(
      "No subject was found in this image, so there is nothing to crop around. Try a photo where the object stands out from the backdrop.",
      { code: "INVALID_SETTINGS" },
    );
  }
  const region = growBoxByPercent(box, settings.margin, width, height);

  ctx?.report?.(70, "Finishing");
  // Cut from the original, not the cutout, so the backdrop pixels are the
  // photographer's and the margin is real image content.
  // extract().png() alone writes 8-bit, so a 16-bit source is carried through in rgb16.
  const sixteenBit = original.depth === "ushort";
  let cropper = sharp(oriented).extract(region);
  if (sixteenBit) cropper = cropper.toColourspace("rgb16");
  const crop = await cropper.png().toBuffer();
  const finish = chooseFinish(await measureLuminance(crop), settings.liftStrength);

  let finished: Buffer;
  if (settings.backdrop === "color") {
    const mask = await readAlpha(await sharp(cutout).extract(region).png().toBuffer());
    const subject = await withAlpha(crop, mask.alpha);
    finished = await applyEffects(await finishPixels(subject, finish), crop, {
      backgroundType: "color",
      backgroundColor: settings.backgroundColor,
      outputFormat: "png",
    });
  } else {
    finished = await finishPixels(crop, finish);
  }

  const format = outputFormatFor(settings.outputFormat, settings.quality ?? DEFAULT_QUALITY);
  let encoder = sharp(finished);
  if (format.format === "jpeg") encoder = encoder.flatten({ background: "#ffffff" });
  // A colour backdrop is composited in 8 bits, so only the kept-backdrop path has 16-bit data to write.
  if (sixteenBit && settings.backdrop === "keep" && format.format === "png") {
    encoder = encoder.toColourspace("rgb16");
  }
  const buffer = await encoder.toFormat(format.format, format.encoderOptions).toBuffer();

  const stem = filename.replace(/\.[^.]+$/, "");
  return {
    buffer,
    filename: `${stem}_finished.${format.extension}`,
    contentType: format.contentType,
  };
}

export function registerProductPhotoFinish(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "product-photo-finish",
    settingsSchema,
    process: withImageEncodeContext<Settings>(
      "Product photo finish failed",
      (s) => s?.outputFormat ?? "png",
      finishProductPhoto,
    ),
  });
}
