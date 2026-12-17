import archiver from "archiver";

export const STEM_OUTPUT_FORMATS = ["mp3", "wav", "flac"] as const;
export type StemOutputFormat = (typeof STEM_OUTPUT_FORMATS)[number];

/** MP3 bitrate for stems: the stems get remixed and resampled, so they skip the lossy low tiers. */
const MP3_BITRATE = "320k";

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
}): string[] {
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
      return [...input, "-c:a", "pcm_s16le", opts.outPath];
    case "flac":
      return [...input, "-c:a", "flac", "-sample_fmt", "s16", opts.outPath];
    case "mp3":
      return [...input, "-c:a", opts.mp3Encoder, "-b:a", MP3_BITRATE, opts.outPath];
  }
}

/** `song.mp3` + `vocals` + `wav` -> `song_vocals.wav`. */
export function stemFilename(base: string, stem: string, format: StemOutputFormat): string {
  return `${base}_${stem}.${format}`;
}

/**
 * Packs the encoded stems into one ZIP. Stored, not deflated: MP3 and FLAC do
 * not shrink and a 16-bit WAV gains little against the time it costs.
 */
export function zipStems(entries: Array<{ name: string; path: string }>): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const archive = archiver("zip", { store: true });
    const chunks: Buffer[] = [];
    archive.on("data", (chunk: Buffer) => chunks.push(chunk));
    archive.on("error", reject);
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    for (const entry of entries) archive.file(entry.path, { name: entry.name });
    void archive.finalize();
  });
}
