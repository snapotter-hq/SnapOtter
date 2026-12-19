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

/**
 * Stems each mode returns, which the caller checks the sidecar against so a
 * short result fails instead of shipping fewer files than promised.
 */
export const STEM_COUNTS: Record<StemMode, number> = { "two-stem": 2, "four-stem": 4 };

const MIN_TIMEOUT_MS = 10 * 60_000;
const UNKNOWN_DURATION_TIMEOUT_MS = 60 * 60_000;
/** Wall-clock budget per second of audio, as a CPU worst case. htdemucs_ft runs four models. */
const TIMEOUT_FACTOR: Record<StemModel, number> = { htdemucs: 3, htdemucs_ft: 12 };

/**
 * Deadline for one separation: scales with the track length and the model
 * instead of a constant, with a floor for model load. A track with no known
 * duration gets the old one-hour budget.
 */
export function stemSeparationTimeoutMs(durationS: number | null | undefined, model: StemModel) {
  if (typeof durationS !== "number" || !Number.isFinite(durationS) || durationS <= 0) {
    return UNKNOWN_DURATION_TIMEOUT_MS;
  }
  return Math.max(
    MIN_TIMEOUT_MS,
    MIN_TIMEOUT_MS / 2 + Math.ceil(durationS * 1000 * TIMEOUT_FACTOR[model]),
  );
}

export interface StemSeparationOptions {
  model: StemModel;
  mode: StemMode;
  /** Probed length of the input, used to size the deadline. */
  durationS?: number | null;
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
    timeout: stemSeparationTimeoutMs(opts.durationS, opts.model),
    onProgress,
    signal: opts.signal,
    ...(opts.toolId ? { toolId: opts.toolId } : {}),
  });

  const result = parseStdoutJson(stdout);
  if (!result.success) {
    throw toSidecarError(result.error, "Stem separation failed");
  }

  const rawStems: unknown[] = Array.isArray(result.stems) ? result.stems : [];
  const stems: SeparatedStem[] = rawStems.map((stem) => {
    const row = stem as { name?: unknown; path?: unknown } | null;
    if (typeof row?.name !== "string" || typeof row.path !== "string") {
      throw toSidecarError(undefined, "Stem separation returned a malformed stem");
    }
    return { name: row.name, path: row.path };
  });
  if (stems.length !== STEM_COUNTS[opts.mode]) {
    throw toSidecarError(
      undefined,
      `Stem separation returned ${stems.length} stems, expected ${STEM_COUNTS[opts.mode]}`,
    );
  }

  return { model: opts.model, mode: opts.mode, stems };
}
