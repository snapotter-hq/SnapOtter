import {
  MAX_IMAGE_DPI,
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_OUTPUT_PIXELS,
  ToolInputError,
} from "@snapotter/shared";
import type { Sharp } from "../types.js";

export type ImageDpiMode = "metadataOnly" | "resample";

export interface ImageDpiOptions {
  /** Pixels per inch to write into the output. */
  dpi: number;
  /**
   * `metadataOnly` keeps the pixel grid and changes the tag, so the print size
   * moves. `resample` keeps the physical print size and scales the pixels.
   */
  mode: ImageDpiMode;
  /**
   * Width x height ceiling for a resampled output, in pixels. Undefined uses
   * MAX_RESIZE_OUTPUT_PIXELS; 0 or a negative value lifts the pixel cap (the
   * per-side MAX_RESIZE_OUTPUT_DIMENSION ceiling still applies).
   */
  maxOutputPixels?: number;
}

export interface ImageDpiResult {
  /** DPI the input carried, or null when the file carries none. */
  inputDpi: number | null;
  /** DPI written to the output. */
  dpi: number;
  /** True only when the pixels were actually scaled. */
  resampled: boolean;
  /** Output pixel size. */
  width: number;
  height: number;
  /** Input pixel size, so the panel can say what stayed the same. */
  sourceWidth: number;
  sourceHeight: number;
}

/**
 * Write a print resolution into an image.
 *
 * Sharp's `withMetadata({ density })` keeps EXIF, ICC and XMP while replacing
 * the density, so this changes only the print resolution. `resample` has no
 * physical size to preserve when the input carries no density: the pixels stay
 * put and the new value only sets how large the file prints, which is the same
 * result as `metadataOnly`.
 */
export async function setImageDpi(
  image: Sharp,
  options: ImageDpiOptions,
): Promise<{ image: Sharp; result: ImageDpiResult }> {
  const { dpi, mode } = options;
  if (!Number.isSafeInteger(dpi) || dpi < 1 || dpi > MAX_IMAGE_DPI) {
    throw new ToolInputError(`DPI must be a whole number between 1 and ${MAX_IMAGE_DPI}`, {
      code: "INVALID_SETTINGS",
    });
  }

  const metadata = await image.metadata();
  const sourceWidth = metadata.width ?? 0;
  const sourceHeight = metadata.pageHeight ?? metadata.height ?? 0;
  if (!sourceWidth || !sourceHeight) {
    throw new ToolInputError("Cannot determine image dimensions", {
      code: "IMAGE_UNDECODABLE",
    });
  }
  const inputDpi =
    typeof metadata.density === "number" &&
    Number.isFinite(metadata.density) &&
    metadata.density > 0
      ? metadata.density
      : null;

  let pipeline = image;
  let width = sourceWidth;
  let height = sourceHeight;
  let resampled = false;

  if (mode === "resample" && inputDpi !== null && inputDpi !== dpi) {
    // A stacked page set is resized as one strip by libvips (or as pages, per
    // format), and the density tag is global, so a per-page physical size is
    // not something this tool can promise. Tag-only still works for those.
    if ((metadata.pages ?? 1) > 1) {
      throw new ToolInputError(
        "Resampling DPI is not supported for multi-page images. Change the tag only instead.",
        { code: "INVALID_SETTINGS" },
      );
    }

    const scale = dpi / inputDpi;
    width = Math.max(1, Math.round(sourceWidth * scale));
    height = Math.max(1, Math.round(sourceHeight * scale));

    if (width > MAX_RESIZE_OUTPUT_DIMENSION || height > MAX_RESIZE_OUTPUT_DIMENSION) {
      throw new ToolInputError(
        `Resampling to ${dpi} DPI would make the image ${width} x ${height} pixels, over the ${MAX_RESIZE_OUTPUT_DIMENSION}-pixel side limit.`,
        { code: "RESULT_TOO_LARGE" },
      );
    }
    const maxOutputPixels = options.maxOutputPixels ?? MAX_RESIZE_OUTPUT_PIXELS;
    if (maxOutputPixels > 0 && width * height > maxOutputPixels) {
      throw new ToolInputError(
        `Resampling to ${dpi} DPI would make the image ${width} x ${height} pixels, over the ${maxOutputPixels} pixel limit.`,
        { code: "RESULT_TOO_LARGE" },
      );
    }

    // Fill, not contain: the ratio is unchanged, so this is a straight scale
    // with no letterboxing.
    pipeline = pipeline.resize({ width, height, fit: "fill" });
    resampled = true;
  }

  pipeline = pipeline.withMetadata({ density: dpi });

  return {
    image: pipeline,
    result: { inputDpi, dpi, resampled, width, height, sourceWidth, sourceHeight },
  };
}
