import { join } from "node:path";
import sharp from "sharp";
import {
  type ProgressCallback,
  parseStdoutJson,
  runPythonWithProgress,
  toSidecarError,
} from "./bridge.js";
import { writeScratchInput } from "./scratch-io.js";

export const ALT_TEXT_LENGTHS = ["short", "medium", "detailed"] as const;
export const ALT_TEXT_STYLES = ["neutral", "descriptive"] as const;

export type AltTextLength = (typeof ALT_TEXT_LENGTHS)[number];
export type AltTextStyle = (typeof ALT_TEXT_STYLES)[number];

export interface AltTextOptions {
  length?: AltTextLength;
  style?: AltTextStyle;
  toolId?: string;
  signal?: AbortSignal;
}

export interface AltTextResult {
  /** Final caption, already trimmed and punctuated by the sidecar. */
  caption: string;
  length: AltTextLength;
  style: AltTextStyle;
  /** True when the caption was shortened to fit its length cap. */
  truncated: boolean;
}

/**
 * Caption one image for use as alt text.
 *
 * The image is downscaled to 1024 px before it reaches BLIP: the model
 * preprocesses to 384 px, so a full-resolution photo only costs decode memory.
 * The sidecar owns the model load and the caption post-processing.
 */
export async function altText(
  inputBuffer: Buffer,
  outputDir: string,
  options: AltTextOptions = {},
  onProgress?: ProgressCallback,
): Promise<AltTextResult> {
  const { signal, toolId, ...sidecarOptions } = options;
  const inputPath = join(outputDir, "input_alt_text.png");

  const pngBuffer = await sharp(inputBuffer)
    .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  await writeScratchInput("alt-text", inputPath, pngBuffer);

  const { stdout } = await runPythonWithProgress(
    "alt_text.py",
    [inputPath, JSON.stringify(sidecarOptions)],
    { onProgress, signal, ...(toolId ? { toolId } : {}) },
  );

  const result = parseStdoutJson(stdout);
  if (!result.success) {
    throw toSidecarError(result.error, "Alt text generation failed");
  }

  return {
    caption: String(result.caption ?? ""),
    length: (result.length ?? sidecarOptions.length ?? "short") as AltTextLength,
    style: (result.style ?? sidecarOptions.style ?? "neutral") as AltTextStyle,
    truncated: Boolean(result.truncated),
  };
}
