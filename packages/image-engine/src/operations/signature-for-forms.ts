import { MAX_RESIZE_OUTPUT_PIXELS, ToolInputError } from "@snapotter/shared";
import sharp from "sharp";
import type { Sharp } from "../types.js";

export type SignatureBackground = "white" | "transparent";

export interface SignatureForFormsOptions {
  /** Exact output width in pixels. */
  width: number;
  /** Exact output height in pixels. */
  height: number;
  /** Paper replacement: solid white or an alpha channel. */
  background?: SignatureBackground;
  /**
   * Ink cutoff on the 0-255 grayscale scale. Pixels darker than this stay ink
   * and the rest become paper, so a value near 255 keeps faint strokes and a
   * value near 0 keeps only the darkest. Default 180.
   */
  threshold?: number;
}

export interface SignatureForFormsResult {
  /** Trimmed ink scaled into the exact output box, ready to encode. */
  image: Sharp;
  /** Ink bounding box found before the box resize. */
  trimmedTo: { width: number; height: number };
}

const PAPER = { r: 255, g: 255, b: 255 } as const;
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 } as const;

function invalid(message: string): ToolInputError {
  return new ToolInputError(message, { code: "INVALID_SETTINGS" });
}

/**
 * Turn a photo or scan of a signature into form-ready artwork: flatten the
 * paper to white, threshold it to ink, trim to the ink bounding box, then fit
 * that box inside an exact width x height canvas.
 *
 * `fit: "contain"` keeps the strokes proportional and pads the remainder with
 * the requested background, so the output is exactly the portal's box without
 * stretching the signature.
 */
export async function signatureForForms(
  image: Sharp,
  options: SignatureForFormsOptions,
): Promise<SignatureForFormsResult> {
  const { width, height, background = "white", threshold = 180 } = options;

  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw invalid("Signature width and height must be positive whole pixels");
  }
  if (width * height > MAX_RESIZE_OUTPUT_PIXELS) {
    throw invalid("Signature box exceeds the maximum output pixel count");
  }
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 254) {
    throw invalid("Signature threshold must be a whole number from 1 to 254");
  }

  // Flatten before thresholding: a transparent scan's empty pixels would
  // otherwise decode as black and register as ink. The intermediate is forced
  // to PNG: an unnamed toBuffer() keeps the input's container, so a JPEG scan
  // would threshold, trim, and resize through lossy generations (#1190).
  const binary = await image
    .clone()
    .flatten({ background: "#ffffff" })
    .grayscale()
    .threshold(threshold)
    .toColourspace("b-w")
    .png()
    .toBuffer();

  const stats = await sharp(binary).stats();
  if (stats.channels[0]?.min === 255) {
    throw new ToolInputError(
      `No signature ink found at threshold ${threshold}. Raise the threshold or upload a darker scan.`,
      { code: "NO_SIGNATURE_INK" },
    );
  }

  // The paper is exactly white after thresholding, so trim can find the ink
  // box even when the source paper was off-white or gray.
  const trimmed = await sharp(binary)
    .trim({ background: "#ffffff", threshold: 10 })
    .png()
    .toBuffer({ resolveWithObject: true });
  const trimmedTo = { width: trimmed.info.width, height: trimmed.info.height };

  if (background === "transparent") {
    // The thresholded ink is black on white. Invert it into an alpha mask,
    // then append that mask to a black canvas: ink stays black and opaque,
    // paper becomes fully transparent.
    const mask = await sharp(trimmed.data).negate().toColourspace("b-w").png().toBuffer();
    const black = await sharp({
      create: {
        width: trimmedTo.width,
        height: trimmedTo.height,
        channels: 3,
        background: { r: 0, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();
    const cutout = await sharp(black).joinChannel(mask).png().toBuffer();
    return {
      image: sharp(cutout).resize(width, height, { fit: "contain", background: TRANSPARENT }),
      trimmedTo,
    };
  }

  return {
    image: sharp(trimmed.data)
      .resize(width, height, { fit: "contain", background: PAPER })
      .flatten({ background: "#ffffff" }),
    trimmedTo,
  };
}
