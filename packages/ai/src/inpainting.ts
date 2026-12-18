import { join } from "node:path";
import { ToolInputError } from "@snapotter/shared";
import sharp from "sharp";
import {
  type ProgressCallback,
  parseStdoutJson,
  runPythonWithProgress,
  toSidecarError,
} from "./bridge.js";
import { readScratchOutput, writeScratchInput } from "./scratch-io.js";

/**
 * Inpainting backend. "fast" is the always-available LaMa ONNX path
 * (`inpaint.py`); "hq" is the optional diffusion path (`inpaint_hq.py`), gated
 * behind the `inpaint-hq` feature bundle. The route decides which mode to pass;
 * the sidecar/per-request feature gate independently rejects "hq" when the
 * bundle is absent.
 */
export type InpaintQuality = "fast" | "hq";

/** Largest image or mask, in pixels, inpainting accepts by default (#6431). */
export const MAX_INPAINT_INPUT_PIXELS = 40_000_000;

export interface InpaintOptions {
  /** Kills the sidecar call when the job is canceled. */
  signal?: AbortSignal;
  /**
   * Largest image or mask, in pixels. Omitted keeps MAX_INPAINT_INPUT_PIXELS;
   * 0 lifts the cap, though the decoder's own ceiling still applies.
   */
  maxPixels?: number;
}

async function readImageDimensions(
  buffer: Buffer,
): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(buffer, { limitInputPixels: false }).metadata();
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null;
  } catch {
    // Let the decoder classify an unreadable header, as inpaint() does.
    return null;
  }
}

/**
 * Refuse an image or mask over the configured pixel cap with IMAGE_TOO_LARGE.
 * Runs before sharp re-encodes either buffer for the sidecar, so a huge upload
 * is never decoded at full size (#6431).
 */
export async function assertInpaintInputWithinPixelLimit(
  inputBuffer: Buffer,
  maskBuffer: Buffer,
  maxPixels: number = MAX_INPAINT_INPUT_PIXELS,
): Promise<void> {
  if (!(maxPixels > 0)) return;
  const inputs: ReadonlyArray<readonly [string, Buffer]> = [
    ["Image", inputBuffer],
    ["Mask", maskBuffer],
  ];
  for (const [label, buffer] of inputs) {
    const size = await readImageDimensions(buffer);
    if (!size) continue;
    if (size.width * size.height > maxPixels) {
      throw new ToolInputError(
        `${label} exceeds the ${maxPixels.toLocaleString("en-US")} pixel safety limit (${size.width}x${size.height})`,
        { code: "IMAGE_TOO_LARGE" },
      );
    }
  }
}

export async function inpaint(
  inputBuffer: Buffer,
  maskBuffer: Buffer,
  outputDir: string,
  onProgress?: ProgressCallback,
  quality: InpaintQuality = "fast",
  options: InpaintOptions = {},
): Promise<Buffer> {
  await assertInpaintInputWithinPixelLimit(inputBuffer, maskBuffer, options.maxPixels);

  const inputPath = join(outputDir, "input_inpaint.png");
  const maskPath = join(outputDir, "mask_inpaint.png");
  const outputPath = join(outputDir, "output_inpaint.png");

  const pngInput = await sharp(inputBuffer).png().toBuffer();
  const pngMask = await sharp(maskBuffer).png().toBuffer();
  await writeScratchInput("inpaint", inputPath, pngInput);
  await writeScratchInput("inpaint", maskPath, pngMask);

  const script = quality === "hq" ? "inpaint_hq.py" : "inpaint.py";
  const { stdout } = await runPythonWithProgress(script, [inputPath, maskPath, outputPath], {
    onProgress,
    signal: options.signal,
  });

  const result = parseStdoutJson(stdout);
  if (!result.success) {
    throw toSidecarError(result.error, "Inpainting failed");
  }

  return readScratchOutput("inpaint", outputPath);
}
