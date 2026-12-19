import { MAX_RESIZE_OUTPUT_DIMENSION, ToolInputError } from "@snapotter/shared";
import { env } from "../config.js";

/**
 * Refuse a raster the worker was about to build that is over the host's output
 * ceiling.
 *
 * `MAX_RESIZE_OUTPUT_DIMENSION` caps each side and `MAX_RESIZE_OUTPUT_PIXELS`
 * caps width x height; 0 lifts the pixel cap, matching Resize. Tools that
 * compute their output size from the input (border, lqip) cannot express this
 * in a Zod schema, so they call this before allocating. The message names the
 * setting so a caller can raise it (#4406).
 */
export function assertOutputRasterFits(label: string, width: number, height: number): void {
  if (width > MAX_RESIZE_OUTPUT_DIMENSION || height > MAX_RESIZE_OUTPUT_DIMENSION) {
    throw new ToolInputError(
      `${label} would be ${width} x ${height}, over the ${MAX_RESIZE_OUTPUT_DIMENSION} pixel per-side limit`,
      { code: "INVALID_SETTINGS" },
    );
  }
  const limit = env.MAX_RESIZE_OUTPUT_PIXELS;
  if (limit <= 0) return;
  const pixels = width * height;
  if (pixels <= limit) return;
  throw new ToolInputError(
    `${label} would be ${width} x ${height} (${pixels.toLocaleString("en-US")} pixels), over the ${limit.toLocaleString("en-US")} pixel output limit; set MAX_RESIZE_OUTPUT_PIXELS, 0 for unlimited`,
    { code: "INVALID_SETTINGS" },
  );
}
