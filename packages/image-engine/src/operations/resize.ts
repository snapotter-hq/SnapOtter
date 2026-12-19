import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_OUTPUT_PIXELS,
  MAX_RESIZE_PERCENTAGE,
  ToolInputError,
} from "@snapotter/shared";
import type { ResizeOptions, Sharp } from "../types.js";

// The limits live in @snapotter/shared so the web panels can bound their inputs
// with them; re-exported here because the API imports them from the engine.
export { MAX_RESIZE_OUTPUT_DIMENSION, MAX_RESIZE_OUTPUT_PIXELS, MAX_RESIZE_PERCENTAGE };

function outputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  width: number | undefined,
  height: number | undefined,
  fit: ResizeOptions["fit"],
): { width: number; height: number } {
  if (width !== undefined && height !== undefined) {
    if (fit === "inside" || fit === "outside") {
      const scale =
        fit === "inside"
          ? Math.min(width / sourceWidth, height / sourceHeight)
          : Math.max(width / sourceWidth, height / sourceHeight);
      return {
        width: Math.max(1, Math.round(sourceWidth * scale)),
        height: Math.max(1, Math.round(sourceHeight * scale)),
      };
    }
    return { width, height };
  }

  if (width !== undefined) {
    const scale = width / sourceWidth;
    return {
      width: Math.max(1, Math.round(sourceWidth * scale)),
      height: Math.max(1, Math.round(sourceHeight * scale)),
    };
  }

  const targetHeight = height as number;
  const scale = targetHeight / sourceHeight;
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

export async function resize(image: Sharp, options: ResizeOptions): Promise<Sharp> {
  let { width, height, fit, withoutEnlargement, percentage } = options;

  if (percentage !== undefined) {
    if (!Number.isFinite(percentage)) {
      throw new ToolInputError("Resize percentage must be finite", { code: "INVALID_SETTINGS" });
    }
    if (percentage <= 0) {
      throw new ToolInputError("Resize percentage must be greater than 0", {
        code: "INVALID_SETTINGS",
      });
    }
    if (percentage > MAX_RESIZE_PERCENTAGE) {
      throw new ToolInputError(`Resize percentage must not exceed ${MAX_RESIZE_PERCENTAGE}`, {
        code: "INVALID_SETTINGS",
      });
    }
  }

  if (width !== undefined) {
    if (!Number.isSafeInteger(width)) {
      throw new ToolInputError("Resize width must be a positive integer", {
        code: "INVALID_SETTINGS",
      });
    }
    if (width <= 0) {
      throw new ToolInputError("Resize width must be greater than 0", { code: "INVALID_SETTINGS" });
    }
  }
  if (height !== undefined) {
    if (!Number.isSafeInteger(height)) {
      throw new ToolInputError("Resize height must be a positive integer", {
        code: "INVALID_SETTINGS",
      });
    }
    if (height <= 0) {
      throw new ToolInputError("Resize height must be greater than 0", {
        code: "INVALID_SETTINGS",
      });
    }
  }
  if (width === undefined && height === undefined && percentage === undefined) {
    throw new ToolInputError("Resize requires width, height, or percentage", {
      code: "INVALID_SETTINGS",
    });
  }

  const metadata = await image.metadata();
  if (!metadata.width || !metadata.height) {
    throw new ToolInputError("Cannot determine image dimensions for resize", {
      code: "IMAGE_UNDECODABLE",
    });
  }

  // An animated pipeline reports the stacked strip as its height, while resize
  // sizes each page. Working off the strip stretches every frame by the frame
  // count (issue #1083).
  const sourceHeight = metadata.pageHeight ?? metadata.height;

  if (percentage !== undefined) {
    width = Math.max(1, Math.round(metadata.width * (percentage / 100)));
    height = Math.max(1, Math.round(sourceHeight * (percentage / 100)));
  }

  if (withoutEnlargement) {
    if (width !== undefined && width > metadata.width) width = metadata.width;
    if (height !== undefined && height > sourceHeight) height = sourceHeight;
  }

  // Same default as the resize route: a default that crops silently drops content (#4824).
  const resolvedFit = fit ?? "contain";
  const target = outputDimensions(metadata.width, sourceHeight, width, height, resolvedFit);
  if (target.width > MAX_RESIZE_OUTPUT_DIMENSION || target.height > MAX_RESIZE_OUTPUT_DIMENSION) {
    throw new ToolInputError(
      `Resize output must not exceed ${MAX_RESIZE_OUTPUT_DIMENSION} pixels on either side`,
      { code: "RESULT_TOO_LARGE" },
    );
  }
  // The cap is an operator setting (MAX_RESIZE_OUTPUT_PIXELS); 0 lifts it while
  // the per-side ceiling above still bounds one axis.
  const maxOutputPixels = options.maxOutputPixels ?? MAX_RESIZE_OUTPUT_PIXELS;
  if (maxOutputPixels > 0 && target.width * target.height > maxOutputPixels) {
    throw new ToolInputError(`Resize output must not exceed ${maxOutputPixels} total pixels`, {
      code: "RESULT_TOO_LARGE",
    });
  }

  return image.resize({
    width,
    height,
    fit: resolvedFit,
    withoutEnlargement: withoutEnlargement ?? false,
    // Omit the key unless requested; Sharp defaults to opaque black.
    ...(options.background !== undefined ? { background: options.background } : {}),
  });
}
