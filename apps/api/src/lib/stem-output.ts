import archiver from "archiver";

export const STEM_OUTPUT_FORMATS = ["mp3", "wav", "flac"] as const;
export type StemOutputFormat = (typeof STEM_OUTPUT_FORMATS)[number];

/** MP3 bitrate for stems: the stems get remixed and resampled, so they skip the lossy low tiers. */
const MP3_BITRATE = "320k";

const MP3_MAX_SAMPLE_RATE = 48000;

/** MP3 tops out at 48 kHz; a higher source rate is encoded at that ceiling. */
export function mp3SampleRate(rate: number): number {
  return Math.min(rate, MP3_MAX_SAMPLE_RATE);
}

/**
 * The rate a stem is written at: the source's own when the probe reports a
 * usable one, otherwise the rate the separation ran at.
 */
export function stemOutputRate(probed: number | undefined, fallback: number): number {
  return typeof probed === "number" && Number.isFinite(probed) && probed >= 8000
    ? probed
    : fallback;
}

/**
 * ffmpeg arguments that encode one raw float32le stem to `format`.
 *
 * Stems come out of the sidecar as raw audio so that no Python codec library
 * (lameenc, torchaudio) is involved; ffmpeg does all encoding. WAV and FLAC are
 * 16-bit, which is what every DAW and player accepts.
 */
export function stemEncodeArgs(opts: {
  format: StemOutputFormat;
  rawPath: string;
  outPath: string;
  sampleRate: number;
  channels: number;
  mp3Encoder: string;
  /** Rate to write the stem at. Defaults to the raw input's `sampleRate`. */
  outputSampleRate?: number;
}): string[] {
  const outRate = opts.outputSampleRate ?? opts.sampleRate;
  const input = [
    "-f",
    "f32le",
    "-ar",
    String(opts.sampleRate),
    "-ac",
    String(opts.channels),
    "-i",
    opts.rawPath,
  ];
  switch (opts.format) {
    case "wav":
      return [...input, "-ar", String(outRate), "-c:a", "pcm_s16le", opts.outPath];
    case "flac":
      return [...input, "-ar", String(outRate), "-c:a", "flac", "-sample_fmt", "s16", opts.outPath];
    case "mp3":
      return [
        ...input,
        "-ar",
        String(mp3SampleRate(outRate)),
        "-c:a",
        opts.mp3Encoder,
        "-b:a",
        MP3_BITRATE,
        opts.outPath,
      ];
  }
}

/** `song.mp3` + `vocals` + `wav` -> `song_vocals.wav`. */
export function stemFilename(base: string, stem: string, format: StemOutputFormat): string {
  return `${base}_${stem}.${format}`;
}

/**
 * Packs the encoded stems into one ZIP. Stored, not deflated: MP3 and FLAC do
 * not shrink and a 16-bit WAV gains little against the time it costs.
 *
 * archiver reports a file it cannot read as a warning and carries on, which
 * would ship a short ZIP as a success. Any warning or error rejects, and the
 * entry count must equal `expectedCount` (the stems the mode promises).
 */
export function zipStems(
  entries: Array<{ name: string; path: string }>,
  expectedCount: number,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    if (entries.length !== expectedCount) {
      reject(new Error(`Expected ${expectedCount} stems for this mode but got ${entries.length}`));
      return;
    }
    const archive = archiver("zip", { store: true });
    const chunks: Buffer[] = [];
    archive.on("data", (chunk: Buffer) => chunks.push(chunk));
    archive.on("warning", reject);
    archive.on("error", reject);
    archive.on("end", () => {
      if (archive.pointer() === 0) reject(new Error("The stem archive is empty"));
      else resolve(Buffer.concat(chunks));
    });
    for (const entry of entries) archive.file(entry.path, { name: entry.name });
    void archive.finalize();
  });
}
