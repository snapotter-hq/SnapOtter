import {
  type ProgressCallback,
  parseStdoutJson,
  runPythonWithProgress,
  toSidecarError,
} from "./bridge.js";

export const STEM_MODELS = ["htdemucs", "htdemucs_ft"] as const;
export const STEM_MODES = ["two-stem", "four-stem"] as const;

export type StemModel = (typeof STEM_MODELS)[number];
export type StemMode = (typeof STEM_MODES)[number];

/** Layout of the raw audio the sidecar reads and writes: interleaved float32 little-endian. */
export const STEM_SAMPLE_RATE = 44100;
export const STEM_CHANNELS = 2;

export interface StemSeparationOptions {
  model: StemModel;
  mode: StemMode;
  signal?: AbortSignal;
  toolId?: string;
}

export interface SeparatedStem {
  name: string;
  /** Raw float32le file, STEM_SAMPLE_RATE Hz, STEM_CHANNELS interleaved. */
  path: string;
}

export interface StemSeparationResult {
  model: StemModel;
  mode: StemMode;
  stems: SeparatedStem[];
}

/**
 * Split a mix into stems with Demucs.
 *
 * `inputPath` must be raw float32le at STEM_SAMPLE_RATE with STEM_CHANNELS
 * channels, which the caller produces with ffmpeg; the sidecar writes one raw
 * file per stem into `outputDir` and the caller encodes them. Keeping the codecs
 * on the ffmpeg side is why the sidecar needs neither torchaudio nor lameenc.
 */
export async function separateStems(
  inputPath: string,
  outputDir: string,
  opts: StemSeparationOptions,
  onProgress?: ProgressCallback,
): Promise<StemSeparationResult> {
  const optionsJson = JSON.stringify({ model: opts.model, mode: opts.mode, outputDir });

  const { stdout } = await runPythonWithProgress("stem_separation.py", [inputPath, optionsJson], {
    timeout: 60 * 60_000,
    onProgress,
    signal: opts.signal,
    ...(opts.toolId ? { toolId: opts.toolId } : {}),
  });

  const result = parseStdoutJson(stdout);
  if (!result.success) {
    throw toSidecarError(result.error, "Stem separation failed");
  }

  const rawStems: Array<{ name?: unknown; path?: unknown } | null> = Array.isArray(result.stems)
    ? result.stems
    : [];
  const stems: SeparatedStem[] = rawStems.flatMap((stem) =>
    typeof stem?.name === "string" && typeof stem.path === "string"
      ? [{ name: stem.name, path: stem.path }]
      : [],
  );
  if (stems.length === 0) {
    throw toSidecarError(undefined, "Stem separation produced no stems");
  }

  return { model: opts.model, mode: opts.mode, stems };
}
