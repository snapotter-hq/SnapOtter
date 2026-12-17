import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable, probeMedia, runFfmpeg } from "@snapotter/media-engine";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAiToolJob } from "../../../apps/api/src/jobs/ai-handlers.js";
import type { ToolJobData } from "../../../apps/api/src/jobs/types.js";
import {
  STEM_OUTPUT_FORMATS,
  stemEncodeArgs,
  stemFilename,
  stemOutputRate,
  zipStems,
} from "../../../apps/api/src/lib/stem-output.js";
import type { ToolProcessCtx } from "../../../apps/api/src/routes/tool-factory.js";

const aiMocks = vi.hoisted(() => ({
  separateStems: vi.fn(),
  STEM_CHANNELS: 2,
  STEM_SAMPLE_RATE: 44100,
  STEM_COUNTS: { "two-stem": 2, "four-stem": 4 },
  STEM_MODELS: ["htdemucs", "htdemucs_ft"],
  STEM_MODES: ["two-stem", "four-stem"],
}));

vi.mock("@snapotter/ai", () => aiMocks);
vi.mock("@snapotter/media-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/media-engine")>();
  return {
    ...actual,
    runFfmpeg: vi.fn(actual.runFfmpeg),
    probeMedia: vi.fn(actual.probeMedia),
    resolveEncoder: vi.fn(() => "libmp3lame"),
  };
});

import { separateStems } from "@snapotter/ai";
import "../../../apps/api/src/routes/tools/stem-separation.js";

function stems(names: string[]) {
  return names.map((name) => ({ name, path: `/scratch/raw/stems/${name}.f32le` }));
}

function job(filename: string, settings: Record<string, unknown> = {}): ToolJobData {
  return {
    jobId: "job-stems",
    toolId: "stem-separation",
    userId: null,
    pool: "ai",
    inputRefs: [`uploads/job-stems/${filename}`],
    filename,
    settings,
    kind: "ai-tool",
  };
}

describe("stem-separation job handler", () => {
  let scratchDir: string;
  let ctx: ToolProcessCtx;
  let report: ReturnType<typeof vi.fn<ToolProcessCtx["report"]>>;

  beforeEach(async () => {
    vi.clearAllMocks();
    scratchDir = await mkdtemp(join(tmpdir(), "snapotter-stems-"));
    report = vi.fn<ToolProcessCtx["report"]>();
    ctx = { signal: new AbortController().signal, scratchDir, report };
    // Stand in for ffmpeg: every encode writes its output file so the ZIP has content.
    vi.mocked(runFfmpeg).mockImplementation(async (args) => {
      await writeFile(args.at(-1) as string, Buffer.from(`encoded:${args.join(" ")}`));
      return "";
    });
    vi.mocked(probeMedia).mockResolvedValue({
      container: "mp3",
      durationS: 180,
      bitrateKbps: 320,
      streams: [{ type: "audio", codec: "mp3", sampleRate: 48000, channels: 2 }],
    });
    vi.mocked(separateStems).mockResolvedValue({
      model: "htdemucs",
      mode: "two-stem",
      stems: stems(["vocals", "accompaniment"]),
    });
  });

  afterEach(async () => {
    await rm(scratchDir, { recursive: true, force: true });
  });

  it("decodes the upload to raw 44.1 kHz stereo float before separating", async () => {
    await runAiToolJob(job("song.ogg"), Buffer.from("ogg bytes"), ctx);

    const mixPath = join(scratchDir, "raw", "mix.f32le");
    expect(vi.mocked(runFfmpeg).mock.calls[0]?.[0]).toEqual([
      "-i",
      join(scratchDir, "audio", "song.ogg"),
      "-vn",
      "-ac",
      "2",
      "-ar",
      "44100",
      "-f",
      "f32le",
      mixPath,
    ]);
    expect(separateStems).toHaveBeenCalledWith(
      mixPath,
      join(scratchDir, "raw", "stems"),
      {
        mode: "two-stem",
        model: "htdemucs",
        durationS: 180,
        signal: ctx.signal,
        toolId: "stem-separation",
      },
      expect.any(Function),
    );
  });

  it("passes the selected mode and model through", async () => {
    vi.mocked(separateStems).mockResolvedValue({
      model: "htdemucs_ft",
      mode: "four-stem",
      stems: stems(["drums", "bass", "other", "vocals"]),
    });

    await runAiToolJob(
      job("song.mp3", { mode: "four-stem", model: "htdemucs_ft" }),
      Buffer.from("mp3"),
      ctx,
    );

    expect(separateStems).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ mode: "four-stem", model: "htdemucs_ft" }),
      expect.any(Function),
    );
  });

  it("returns each stem as its own file in a ZIP named after the upload", async () => {
    const result = await runAiToolJob(job("My Song.mp3"), Buffer.from("mp3"), ctx);

    expect(result.filename).toBe("My Song_stems.zip");
    expect(result.contentType).toBe("application/zip");
    const entries = new AdmZip(result.buffer).getEntries().map((e) => e.entryName);
    expect(entries.sort()).toEqual(["My Song_accompaniment.mp3", "My Song_vocals.mp3"]);
    expect(result.resultPayload).toEqual({
      model: "htdemucs",
      mode: "two-stem",
      format: "mp3",
      stems: ["vocals", "accompaniment"],
    });
  });

  it("returns four files for four-stem mode", async () => {
    vi.mocked(separateStems).mockResolvedValue({
      model: "htdemucs",
      mode: "four-stem",
      stems: stems(["drums", "bass", "other", "vocals"]),
    });

    const result = await runAiToolJob(
      job("song.wav", { mode: "four-stem", outputFormat: "wav" }),
      Buffer.from("wav"),
      ctx,
    );

    const entries = new AdmZip(result.buffer).getEntries().map((e) => e.entryName);
    expect(entries.sort()).toEqual([
      "song_bass.wav",
      "song_drums.wav",
      "song_other.wav",
      "song_vocals.wav",
    ]);
  });

  it("encodes every stem with ffmpeg from the raw stem file", async () => {
    await runAiToolJob(job("song.mp3", { outputFormat: "flac" }), Buffer.from("mp3"), ctx);

    // call 0 is the decode; 1 and 2 are the two stems
    const encodes = vi
      .mocked(runFfmpeg)
      .mock.calls.slice(1)
      .map(([args]) => args);
    expect(encodes).toHaveLength(2);
    expect(encodes[0]).toContain("/scratch/raw/stems/vocals.f32le");
    expect(encodes[0]).toContain("flac");
    expect(encodes[1]).toContain("/scratch/raw/stems/accompaniment.f32le");
  });

  it("never reports progress past 100 or backwards", async () => {
    vi.mocked(separateStems).mockImplementation(async (_i, _o, _opts, onProgress) => {
      onProgress?.(0, "Loading model");
      onProgress?.(50, "Separating stems");
      onProgress?.(95, "Done");
      return { model: "htdemucs", mode: "two-stem", stems: stems(["vocals", "accompaniment"]) };
    });

    await runAiToolJob(job("song.mp3"), Buffer.from("mp3"), ctx);

    const percents = report.mock.calls.map(([percent]) => percent as number);
    expect(Math.max(...percents)).toBeLessThanOrEqual(100);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
  });

  it("writes each stem at the source's sample rate, not a fixed 44.1 kHz", async () => {
    await runAiToolJob(job("song.mp3", { outputFormat: "wav" }), Buffer.from("mp3"), ctx);

    const encode = vi.mocked(runFfmpeg).mock.calls[1]?.[0] as string[];
    // The raw input is read at the separation rate, the output written at the source's.
    expect(encode.slice(0, 4)).toEqual(["-f", "f32le", "-ar", "44100"]);
    expect(encode.slice(encode.indexOf("-i") + 2, encode.indexOf("-i") + 4)).toEqual([
      "-ar",
      "48000",
    ]);
  });

  it("falls back to 44.1 kHz and an unknown duration when the probe fails", async () => {
    vi.mocked(probeMedia).mockRejectedValue(new Error("no probe"));

    await runAiToolJob(job("song.mp3", { outputFormat: "wav" }), Buffer.from("mp3"), ctx);

    const encode = vi.mocked(runFfmpeg).mock.calls[1]?.[0] as string[];
    expect(encode).toContain("44100");
    expect(encode).not.toContain("48000");
    expect(separateStems).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ durationS: null }),
      expect.any(Function),
    );
  });

  it("fails the job when a stem comes back missing instead of zipping fewer files", async () => {
    vi.mocked(separateStems).mockResolvedValue({
      model: "htdemucs",
      mode: "four-stem",
      stems: stems(["drums", "bass"]),
    });

    await expect(
      runAiToolJob(job("song.mp3", { mode: "four-stem" }), Buffer.from("mp3"), ctx),
    ).rejects.toThrow(/Expected 4 stems/);
  });

  it("does not separate when the ffmpeg decode fails", async () => {
    const failure = new Error("ffmpeg exited with code 1");
    vi.mocked(runFfmpeg).mockRejectedValueOnce(failure);

    await expect(runAiToolJob(job("song.mp3"), Buffer.from("not audio"), ctx)).rejects.toBe(
      failure,
    );
    expect(separateStems).not.toHaveBeenCalled();
  });

  it("rejects settings outside the enums", async () => {
    await expect(
      runAiToolJob(job("song.mp3", { model: "mdx_extra_q" }), Buffer.from("mp3"), ctx),
    ).rejects.toThrow();
    expect(separateStems).not.toHaveBeenCalled();
  });
});

describe("zipStems", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "snapotter-zip-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("zips every entry when all files exist", async () => {
    const a = join(dir, "a.wav");
    const b = join(dir, "b.wav");
    await writeFile(a, "a");
    await writeFile(b, "b");
    const zip = await zipStems(
      [
        { name: "a.wav", path: a },
        { name: "b.wav", path: b },
      ],
      2,
    );
    expect(
      new AdmZip(zip)
        .getEntries()
        .map((e) => e.entryName)
        .sort(),
    ).toEqual(["a.wav", "b.wav"]);
  });

  it("rejects when a stem file is missing instead of shipping a short ZIP", async () => {
    const a = join(dir, "a.wav");
    await writeFile(a, "a");
    await expect(
      zipStems(
        [
          { name: "a.wav", path: a },
          { name: "gone.wav", path: join(dir, "gone.wav") },
        ],
        2,
      ),
    ).rejects.toThrow();
  });

  it("rejects when the stem count does not match the mode", async () => {
    const a = join(dir, "a.wav");
    await writeFile(a, "a");
    await expect(zipStems([{ name: "a.wav", path: a }], 2)).rejects.toThrow(/Expected 2 stems/);
  });
});

describe("stemOutputRate", () => {
  it("keeps a usable probed rate and falls back otherwise", () => {
    expect(stemOutputRate(48000, 44100)).toBe(48000);
    expect(stemOutputRate(undefined, 44100)).toBe(44100);
    expect(stemOutputRate(0, 44100)).toBe(44100);
  });
});

describe("stem encoding", () => {
  const base = {
    rawPath: "/r/vocals.f32le",
    outPath: "/o/vocals.x",
    sampleRate: 44100,
    channels: 2,
  };

  it("reads raw float32 stereo at 44.1 kHz", () => {
    const args = stemEncodeArgs({ ...base, format: "wav", mp3Encoder: "libmp3lame" });
    expect(args.slice(0, 8)).toEqual([
      "-f",
      "f32le",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-i",
      "/r/vocals.f32le",
    ]);
  });

  it("writes 16-bit WAV and FLAC and 320 kbps MP3 through ffmpeg's own encoders", () => {
    expect(stemEncodeArgs({ ...base, format: "wav", mp3Encoder: "libmp3lame" })).toContain(
      "pcm_s16le",
    );
    const flac = stemEncodeArgs({ ...base, format: "flac", mp3Encoder: "libmp3lame" });
    expect(flac).toEqual(expect.arrayContaining(["flac", "-sample_fmt", "s16"]));
    const mp3 = stemEncodeArgs({ ...base, format: "mp3", mp3Encoder: "libmp3lame" });
    expect(mp3).toEqual(expect.arrayContaining(["libmp3lame", "-b:a", "320k"]));
  });

  it("caps MP3 at 48 kHz and writes other formats at the requested rate", () => {
    const mp3 = stemEncodeArgs({
      ...base,
      format: "mp3",
      mp3Encoder: "libmp3lame",
      outputSampleRate: 96000,
    });
    expect(mp3.slice(mp3.indexOf("-i") + 2, mp3.indexOf("-i") + 4)).toEqual(["-ar", "48000"]);
    const flac = stemEncodeArgs({
      ...base,
      format: "flac",
      mp3Encoder: "libmp3lame",
      outputSampleRate: 96000,
    });
    expect(flac.slice(flac.indexOf("-i") + 2, flac.indexOf("-i") + 4)).toEqual(["-ar", "96000"]);
  });

  it("names stems after the source file", () => {
    expect(stemFilename("song", "vocals", "flac")).toBe("song_vocals.flac");
  });

  describe.skipIf(!ffmpegAvailable())("with the real ffmpeg", () => {
    let dir: string;
    beforeEach(async () => {
      vi.mocked(runFfmpeg).mockImplementation(
        (await vi.importActual<typeof import("@snapotter/media-engine")>("@snapotter/media-engine"))
          .runFfmpeg,
      );
      dir = await mkdtemp(join(tmpdir(), "snapotter-stem-encode-"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it.each(STEM_OUTPUT_FORMATS)("produces a playable 44.1 kHz stereo %s file", async (format) => {
      const samples = 44100;
      const raw = Buffer.alloc(samples * 2 * 4);
      for (let i = 0; i < samples; i++) {
        const v = Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.5;
        raw.writeFloatLE(v, i * 8);
        raw.writeFloatLE(v, i * 8 + 4);
      }
      const rawPath = join(dir, "stem.f32le");
      await writeFile(rawPath, raw);
      const outPath = join(dir, `stem.${format}`);

      vi.mocked(probeMedia).mockImplementation(
        (await vi.importActual<typeof import("@snapotter/media-engine")>("@snapotter/media-engine"))
          .probeMedia,
      );
      await runFfmpeg(
        stemEncodeArgs({
          format,
          rawPath,
          outPath,
          sampleRate: 44100,
          channels: 2,
          mp3Encoder: "libmp3lame",
        }),
      );

      const info = await probeMedia(outPath);
      const audio = info.streams.find((s) => s.type === "audio");
      expect(audio?.channels).toBe(2);
      expect(audio?.sampleRate).toBe(44100);
      expect(info.durationS).toBeGreaterThan(0.9);
      expect(info.durationS).toBeLessThan(1.2);
    });
  });
});
