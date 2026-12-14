import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engineCrashError } from "@snapotter/shared/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mediaEngine = vi.hoisted(() => ({
  probeMedia: vi.fn(),
}));

const fsPromisesSpy = vi.hoisted(() => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  fsPromisesSpy.mkdir.mockImplementation((...args: Parameters<typeof actual.mkdir>) =>
    actual.mkdir(...args),
  );
  fsPromisesSpy.writeFile.mockImplementation((...args: Parameters<typeof actual.writeFile>) =>
    actual.writeFile(...args),
  );
  return {
    ...actual,
    mkdir: fsPromisesSpy.mkdir,
    writeFile: fsPromisesSpy.writeFile,
  };
});

vi.mock("@snapotter/media-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/media-engine")>()),
  probeMedia: mediaEngine.probeMedia,
}));

import { env } from "../../../apps/api/src/config.js";
import {
  acceptsSourceFormat,
  decodeUtf16WithBom,
  detectedMediaExtensions,
  MediaInputHandler,
} from "../../../apps/api/src/modality/media-input.js";

let scratchDir: string;

beforeEach(() => {
  vi.clearAllMocks();
  scratchDir = mkdtempSync(join(tmpdir(), "snapotter-media-input-"));
  mediaEngine.probeMedia.mockResolvedValue({
    container: "mov,mp4,m4a,3gp,3g2,mj2",
    durationS: 1.5,
    bitrateKbps: 128,
    streams: [{ type: "video", codec: "h264", width: 320, height: 240 }],
  });
});

afterEach(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

describe("MediaInputHandler AbortSignal handling (#3709)", () => {
  it("rejects immediately without writing scratch files or spawning ffprobe when signal is already aborted", async () => {
    const validSrt = Buffer.from("1\n00:00:01,000 --> 00:00:04,000\nHello\n");
    const subtitleController = new AbortController();
    const subtitleReason = new DOMException("Pre-aborted subtitle", "AbortError");
    subtitleController.abort(subtitleReason);

    await expect(
      new MediaInputHandler("subtitle").prepare(validSrt, "subs.srt", {
        scratchDir,
        signal: subtitleController.signal,
      }),
    ).rejects.toBe(subtitleReason);

    for (const kind of ["video", "audio", "image"] as const) {
      const controller = new AbortController();
      const reason = new DOMException(`Pre-aborted ${kind}`, "AbortError");
      controller.abort(reason);

      await expect(
        new MediaInputHandler(kind).prepare(Buffer.from("media-bytes"), `clip.${kind}`, {
          scratchDir,
          signal: controller.signal,
        }),
      ).rejects.toBe(reason);
    }

    expect(fsPromisesSpy.mkdir).not.toHaveBeenCalled();
    expect(fsPromisesSpy.writeFile).not.toHaveBeenCalled();
    expect(mediaEngine.probeMedia).not.toHaveBeenCalled();
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  it("forwards signal to writeFile and probeMedia and cleans up scratch dir if writeFile aborts", async () => {
    const controller = new AbortController();
    const input = Buffer.from("fake-mp4");

    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: controller.signal,
      }),
    ).resolves.toEqual({
      buffer: input,
      filename: "clip.mp4",
      durationS: 1.5,
      width: 320,
      height: 240,
    });

    expect(fsPromisesSpy.writeFile).toHaveBeenCalledWith(expect.stringMatching(/input$/), input, {
      signal: controller.signal,
    });
    expect(mediaEngine.probeMedia).toHaveBeenCalledWith(expect.stringMatching(/input$/), {
      signal: controller.signal,
    });
    expect(readdirSync(scratchDir)).toEqual([]);

    vi.clearAllMocks();
    const actualFs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const writeController = new AbortController();
    const writeAbortReason = new DOMException("Aborted during scratch write", "AbortError");
    fsPromisesSpy.writeFile.mockImplementationOnce(
      async (...args: Parameters<typeof actualFs.writeFile>) => {
        const options = args[2] as { signal?: AbortSignal } | undefined;
        expect(options?.signal).toBe(writeController.signal);
        writeController.abort(writeAbortReason);
        return actualFs.writeFile(...args);
      },
    );

    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: writeController.signal,
      }),
    ).rejects.toBe(writeAbortReason);
    expect(mediaEngine.probeMedia).not.toHaveBeenCalled();
    expect(readdirSync(scratchDir)).toEqual([]);

    vi.clearAllMocks();
    const mkdirController = new AbortController();
    const mkdirAbortReason = new DOMException("Aborted during mkdir", "AbortError");
    fsPromisesSpy.mkdir.mockImplementationOnce(
      async (...args: Parameters<typeof actualFs.mkdir>) => {
        const res = await actualFs.mkdir(...args);
        mkdirController.abort(mkdirAbortReason);
        return res;
      },
    );

    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: mkdirController.signal,
      }),
    ).rejects.toBe(mkdirAbortReason);
    expect(fsPromisesSpy.writeFile).not.toHaveBeenCalled();
    expect(mediaEngine.probeMedia).not.toHaveBeenCalled();
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  it("rethrows abort errors from probeMedia instead of mapping them to 400 InputValidationError", async () => {
    const input = Buffer.from("fake-mp4");

    // 1. Aborted mid-probe via AbortController
    const probeController = new AbortController();
    const probeReason = new DOMException("Upload canceled during ffprobe", "AbortError");
    mediaEngine.probeMedia.mockImplementationOnce(
      async (_path: string, opts?: { signal?: AbortSignal }) => {
        expect(opts?.signal).toBe(probeController.signal);
        probeController.abort(probeReason);
        const abortErr = new Error("ffprobe canceled");
        abortErr.name = "AbortError";
        throw abortErr;
      },
    );

    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: probeController.signal,
      }),
    ).rejects.toBe(probeReason);
    expect(readdirSync(scratchDir)).toEqual([]);

    // 2. Direct AbortError from probeMedia even without signal.aborted
    const directAbortErr = Object.assign(new Error("ffprobe canceled"), { name: "AbortError" });
    mediaEngine.probeMedia.mockRejectedValueOnce(directAbortErr);

    await expect(
      new MediaInputHandler("audio").prepare(input, "clip.mp3", {
        scratchDir,
      }),
    ).rejects.toBe(directAbortErr);
    expect(readdirSync(scratchDir)).toEqual([]);

    // 3. Aborted signal takes precedence over ENOENT or parse failures during race
    const raceController = new AbortController();
    const raceReason = new DOMException("Client disconnected during spawn race", "AbortError");
    mediaEngine.probeMedia.mockImplementationOnce(async () => {
      raceController.abort(raceReason);
      throw Object.assign(new Error("spawn ffprobe ENOENT"), { code: "ENOENT", syscall: "spawn" });
    });

    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: raceController.signal,
      }),
    ).rejects.toBe(raceReason);
    expect(readdirSync(scratchDir)).toEqual([]);

    // 4. Aborted signal right as probeMedia resolves rejects with abort reason
    const postProbeController = new AbortController();
    const postProbeReason = new DOMException("Aborted right as probe resolved", "AbortError");
    mediaEngine.probeMedia.mockImplementationOnce(async () => {
      postProbeController.abort(postProbeReason);
      return {
        container: "mov,mp4",
        durationS: 1,
        bitrateKbps: 100,
        streams: [],
      };
    });

    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: postProbeController.signal,
      }),
    ).rejects.toBe(postProbeReason);
    expect(readdirSync(scratchDir)).toEqual([]);

    // 5. Non-abort failures with a live signal still map to 400 and 503 InputValidationError
    const liveController = new AbortController();
    mediaEngine.probeMedia.mockRejectedValueOnce(new Error("ffprobe exited 1: Invalid data"));
    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: liveController.signal,
      }),
    ).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 400,
      message: expect.stringMatching(/Unrecognized video file/i),
    });

    const spawnErr = Object.assign(new Error("spawn ffprobe ENOENT"), {
      code: "ENOENT",
      syscall: "spawn",
    });
    mediaEngine.probeMedia.mockRejectedValueOnce(spawnErr);
    await expect(
      new MediaInputHandler("video").prepare(input, "clip.mp4", {
        scratchDir,
        signal: liveController.signal,
      }),
    ).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 503,
      code: "ENGINE_UNAVAILABLE",
      cause: spawnErr,
    });
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  it("rejects missing video or audio streams with plain-language messages", async () => {
    const input = Buffer.from("fake-media");
    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "mp3",
      durationS: 1,
      bitrateKbps: 128,
      streams: [{ type: "audio", codec: "mp3" }],
    });
    await expect(
      new MediaInputHandler("video").prepare(input, "audio-only.mp4", { scratchDir }),
    ).rejects.toThrow(/no video track \(no video stream\)/i);

    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "mov,mp4",
      durationS: 1,
      bitrateKbps: 128,
      streams: [{ type: "video", codec: "h264", width: 320, height: 240 }],
    });
    await expect(
      new MediaInputHandler("audio").prepare(input, "silent.mp3", { scratchDir }),
    ).rejects.toThrow(/no audio track \(no audio stream\)/i);
  });
});

describe("ffprobe spawn failures (#3716)", () => {
  const spawnFailure = (code: string) =>
    Object.assign(new Error(`spawn /bad/ffprobe ${code}`), {
      code,
      syscall: "spawn /bad/ffprobe",
      path: "/bad/ffprobe",
    });

  it.each(["ENOENT", "EACCES", "ENOEXEC", "ENOTDIR", "ENOMEM", "EAGAIN"])(
    "reports an ffprobe that cannot be started (%s) as 503 ENGINE_UNAVAILABLE and preserves cause",
    async (code) => {
      const input = Buffer.from("fake-media");
      for (const kind of ["video", "audio", "image"] as const) {
        const cause = spawnFailure(code);
        mediaEngine.probeMedia.mockRejectedValueOnce(cause);

        const err = await new MediaInputHandler(kind)
          .prepare(input, `clip.${kind}`, { scratchDir })
          .catch((e: unknown) => e);

        expect(err).toMatchObject({
          name: "InputValidationError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause,
        });
        expect((err as Error).message).toMatch(/ffmpeg is not installed/i);
        expect((err as { details?: string }).details).toMatch(/FFMPEG_PATH and FFPROBE_PATH/);
      }
      expect(readdirSync(scratchDir)).toEqual([]);
    },
  );

  it.each(["SIGSEGV", "SIGILL"] as const)(
    "passes an ffprobe crash (%s) through as a 500 instead of calling the file unrecognized (#4684)",
    async (signal) => {
      const crash = engineCrashError(
        "The media engine (ffprobe) crashed while processing this file.",
        "ffprobe",
        signal,
        "",
      );
      mediaEngine.probeMedia.mockRejectedValueOnce(crash);

      await expect(
        new MediaInputHandler("video").prepare(Buffer.from("fake-mp4"), "clip.mp4", { scratchDir }),
      ).rejects.toBe(crash);
      expect(readdirSync(scratchDir)).toEqual([]);
    },
  );

  it("preserves cause when probeMedia rejects because no ffprobe binary was resolved", async () => {
    const cause = new Error("ffprobe binary not found (set FFPROBE_PATH or install ffmpeg)");
    mediaEngine.probeMedia.mockRejectedValueOnce(cause);

    const err = await new MediaInputHandler("video")
      .prepare(Buffer.from("fake-mp4"), "clip.mp4", { scratchDir })
      .catch((e: unknown) => e);

    expect(err).toMatchObject({
      name: "InputValidationError",
      statusCode: 503,
      code: "ENGINE_UNAVAILABLE",
      cause,
    });
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  it("does not treat a non-spawn ENOENT (such as syscall 'open') as an unavailable engine", async () => {
    const openErr = Object.assign(new Error("ENOENT: no such file or directory, open '/tmp/x'"), {
      code: "ENOENT",
      syscall: "open",
    });
    mediaEngine.probeMedia.mockRejectedValueOnce(openErr);

    await expect(
      new MediaInputHandler("video").prepare(Buffer.from("fake-mp4"), "clip.mp4", { scratchDir }),
    ).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 400,
      message: "Unrecognized video file. It may be corrupt or in an unsupported format.",
    });
    expect(readdirSync(scratchDir)).toEqual([]);
  });

  it("reports a probe timeout with a timeout-specific 400 message instead of claiming the file is unrecognized (#3825)", async () => {
    const input = Buffer.from("fake-media");
    for (const kind of ["video", "audio", "image"] as const) {
      const timeoutErr = Object.assign(new Error("ffprobe timed out after 15s"), {
        name: "FfprobeTimeoutError",
      });
      mediaEngine.probeMedia.mockRejectedValueOnce(timeoutErr);

      await expect(
        new MediaInputHandler(kind).prepare(input, `clip.${kind}`, { scratchDir }),
      ).rejects.toMatchObject({
        name: "InputValidationError",
        statusCode: 400,
        message: `Could not inspect this ${kind} file within the time limit. It may be malformed; try a different file.`,
      });

      // Also matches by message shape if an untagged Error("ffprobe timed out after 15s") surfaces
      mediaEngine.probeMedia.mockRejectedValueOnce(new Error("ffprobe timed out after 15s"));
      await expect(
        new MediaInputHandler(kind).prepare(input, `clip.${kind}`, { scratchDir }),
      ).rejects.toMatchObject({
        name: "InputValidationError",
        statusCode: 400,
        message: `Could not inspect this ${kind} file within the time limit. It may be malformed; try a different file.`,
      });
    }
    expect(readdirSync(scratchDir)).toEqual([]);
  });
});

describe("subtitle size cap (MAX_SUBTITLE_SIZE_MB, #4434)", () => {
  const originalLimit = env.MAX_SUBTITLE_SIZE_MB;
  const cue = "1\n00:00:01,000 --> 00:00:04,000\nHello\n\n";

  function srtOfSize(bytes: number): Buffer {
    return Buffer.from(cue.repeat(Math.ceil(bytes / cue.length)).slice(0, bytes));
  }

  afterEach(() => {
    env.MAX_SUBTITLE_SIZE_MB = originalLimit;
  });

  it("defaults to 1 MB", () => {
    expect(originalLimit).toBe(1);
  });

  it("accepts a subtitle exactly at the limit", async () => {
    env.MAX_SUBTITLE_SIZE_MB = 1;
    const raw = srtOfSize(1024 * 1024);
    await expect(
      new MediaInputHandler("subtitle").prepare(raw, "subs.srt", { scratchDir }),
    ).resolves.toMatchObject({ filename: "subs.srt" });
  });

  it("refuses an oversized subtitle with a size message, not an invalid-file message", async () => {
    env.MAX_SUBTITLE_SIZE_MB = 1;
    const raw = srtOfSize(5 * 1024 * 1024);
    await expect(
      new MediaInputHandler("subtitle").prepare(raw, "big.srt", { scratchDir }),
    ).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 400,
      message: "Subtitle file is 5.0 MB, over the 1 MB limit (MAX_SUBTITLE_SIZE_MB)",
    });
  });

  it("refuses one byte over the limit", async () => {
    env.MAX_SUBTITLE_SIZE_MB = 1;
    const raw = srtOfSize(1024 * 1024 + 1);
    await expect(
      new MediaInputHandler("subtitle").prepare(raw, "big.srt", { scratchDir }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/over the 1 MB limit/) });
  });

  it("honors a raised limit", async () => {
    env.MAX_SUBTITLE_SIZE_MB = 10;
    const raw = srtOfSize(5 * 1024 * 1024);
    await expect(
      new MediaInputHandler("subtitle").prepare(raw, "big.srt", { scratchDir }),
    ).resolves.toMatchObject({ filename: "big.srt" });
  });

  it("disables the cap when set to 0", async () => {
    env.MAX_SUBTITLE_SIZE_MB = 0;
    const raw = srtOfSize(5 * 1024 * 1024);
    await expect(
      new MediaInputHandler("subtitle").prepare(raw, "big.srt", { scratchDir }),
    ).resolves.toMatchObject({ filename: "big.srt" });
  });

  it("still reports a wrong extension as an invalid subtitle file", async () => {
    await expect(
      new MediaInputHandler("subtitle").prepare(srtOfSize(100), "subs.txt", { scratchDir }),
    ).rejects.toMatchObject({ message: "Not a valid subtitle file (.srt, .vtt, .ass)" });
  });
});

describe("conversion preset source formats (#4412)", () => {
  const info = (overrides: Partial<Parameters<typeof detectedMediaExtensions>[0]>) => ({
    container: "unknown",
    durationS: 1,
    bitrateKbps: 128,
    streams: [],
    ...overrides,
  });

  it("reads an ISO BMFF file with only audio as m4a, even with cover art", () => {
    const detected = detectedMediaExtensions(
      info({
        container: "mov,mp4,m4a,3gp,3g2,mj2",
        streams: [
          { type: "audio", codec: "aac" },
          { type: "video", codec: "mjpeg", attachedPic: true },
        ],
      }),
    );
    expect(detected.has(".m4a")).toBe(true);
    expect(detected.has(".mp4")).toBe(false);
  });

  it("keeps WebM only for the codecs WebM permits", () => {
    const webm = detectedMediaExtensions(
      info({
        container: "matroska,webm",
        streams: [
          { type: "video", codec: "vp9" },
          { type: "audio", codec: "opus" },
        ],
      }),
    );
    expect(webm.has(".webm")).toBe(true);
    expect(webm.has(".mkv")).toBe(true);

    const matroska = detectedMediaExtensions(
      info({
        container: "matroska,webm",
        streams: [
          { type: "video", codec: "h264" },
          { type: "audio", codec: "aac" },
        ],
      }),
    );
    expect(matroska.has(".mkv")).toBe(true);
    expect(matroska.has(".webm")).toBe(false);
  });

  it("separates Ogg Vorbis from Ogg Opus by codec", () => {
    const vorbis = detectedMediaExtensions(
      info({ container: "ogg", streams: [{ type: "audio", codec: "vorbis" }] }),
    );
    expect([...vorbis]).toEqual([".ogg"]);

    const opus = detectedMediaExtensions(
      info({ container: "ogg", streams: [{ type: "audio", codec: "opus" }] }),
    );
    expect(opus.has(".ogg")).toBe(true);
    expect(opus.has(".opus")).toBe(true);
  });

  it("maps single-container formats to their extension", () => {
    const cases: Array<[string, string, string[]]> = [
      ["mp3", ".mp3", [".mp3"]],
      ["flac", ".flac", [".flac"]],
      ["wav", ".wav", [".wav"]],
      ["aac", ".aac", [".aac"]],
      ["aiff", ".aiff", [".aif", ".aiff"]],
      ["asf", ".wma", [".wma"]],
      ["avi", ".avi", [".avi"]],
    ];
    for (const [container, codec, expected] of cases) {
      const detected = detectedMediaExtensions(
        info({ container, streams: [{ type: "audio", codec }] }),
      );
      expect([...detected].sort(), container).toEqual(expected);
    }
  });

  it("falls back to the declared extension when the container is unmapped", () => {
    const unmapped = info({ container: "exotic", streams: [{ type: "audio", codec: "pcm" }] });
    expect(acceptsSourceFormat(unmapped, [".m4a"], "song.m4a")).toBe(true);
    expect(acceptsSourceFormat(unmapped, [".m4a"], "song.mp3")).toBe(false);
  });

  it("refuses an MP3 sent to m4a-to-mp3 with a 415 naming the accepted inputs", async () => {
    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "mp3",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [{ type: "audio", codec: "mp3" }],
    });

    await expect(
      new MediaInputHandler("audio").prepare(Buffer.from("fake-mp3"), "tiny.mp3", {
        scratchDir,
        acceptedSourceInputs: [".m4a"],
      }),
    ).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 415,
      code: "UNSUPPORTED_SOURCE_FORMAT",
      message: "This preset accepts .m4a inputs; this file is detected as .mp3.",
    });
  });

  it("refuses a FLAC sent to wav-to-mp3", async () => {
    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "flac",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [{ type: "audio", codec: "flac" }],
    });

    await expect(
      new MediaInputHandler("audio").prepare(Buffer.from("fake-flac"), "tiny.flac", {
        scratchDir,
        acceptedSourceInputs: [".wav"],
      }),
    ).rejects.toMatchObject({ statusCode: 415, code: "UNSUPPORTED_SOURCE_FORMAT" });
  });

  it("refuses a WebM video sent to mp4-to-mp3", async () => {
    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "matroska,webm",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [
        { type: "video", codec: "vp9" },
        { type: "audio", codec: "opus" },
      ],
    });

    await expect(
      new MediaInputHandler("video").prepare(Buffer.from("fake-webm"), "hero.webm", {
        scratchDir,
        acceptedSourceInputs: [".mp4"],
      }),
    ).rejects.toMatchObject({ statusCode: 415, code: "UNSUPPORTED_SOURCE_FORMAT" });
  });

  it("accepts each preset's own source format", async () => {
    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "mov,mp4,m4a,3gp,3g2,mj2",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [{ type: "audio", codec: "aac" }],
    });
    await expect(
      new MediaInputHandler("audio").prepare(Buffer.from("fake-m4a"), "tiny.m4a", {
        scratchDir,
        acceptedSourceInputs: [".m4a"],
      }),
    ).resolves.toMatchObject({ filename: "tiny.m4a" });

    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "wav",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [{ type: "audio", codec: "pcm_s16le" }],
    });
    await expect(
      new MediaInputHandler("audio").prepare(Buffer.from("fake-wav"), "tiny.wav", {
        scratchDir,
        acceptedSourceInputs: [".wav"],
      }),
    ).resolves.toMatchObject({ filename: "tiny.wav" });

    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "mov,mp4,m4a,3gp,3g2,mj2",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [
        { type: "video", codec: "h264" },
        { type: "audio", codec: "aac" },
      ],
    });
    await expect(
      new MediaInputHandler("video").prepare(Buffer.from("fake-mp4"), "tiny.mp4", {
        scratchDir,
        acceptedSourceInputs: [".mp4"],
      }),
    ).resolves.toMatchObject({ filename: "tiny.mp4" });
  });

  it("keeps generic conversion accepting any decodable audio", async () => {
    mediaEngine.probeMedia.mockResolvedValueOnce({
      container: "mp3",
      durationS: 1.5,
      bitrateKbps: 128,
      streams: [{ type: "audio", codec: "mp3" }],
    });
    await expect(
      new MediaInputHandler("audio").prepare(Buffer.from("fake-mp3"), "tiny.mp3", { scratchDir }),
    ).resolves.toMatchObject({ filename: "tiny.mp3" });
  });
});

describe("UTF-16 subtitles (#5051)", () => {
  const srt = "1\n00:00:01,000 --> 00:00:04,000\nHéllo ✓\n\n";

  function utf16le(text: string): Buffer {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
  }

  function utf16be(text: string): Buffer {
    const body = Buffer.from(text, "utf16le").swap16();
    return Buffer.concat([Buffer.from([0xfe, 0xff]), body]);
  }

  it.each([
    ["little-endian", utf16le(srt)],
    ["big-endian", utf16be(srt)],
  ])("accepts a %s UTF-16 SRT and passes it on as UTF-8", async (_label, raw) => {
    const prepared = await new MediaInputHandler("subtitle").prepare(raw, "subs.srt", {
      scratchDir,
    });
    expect(prepared.filename).toBe("subs.srt");
    expect(prepared.buffer.toString("utf8")).toBe(srt);
  });

  it("accepts a UTF-16 ASS file", async () => {
    const ass = "[Script Info]\nTitle: test\n";
    const prepared = await new MediaInputHandler("subtitle").prepare(utf16le(ass), "subs.ass", {
      scratchDir,
    });
    expect(prepared.buffer.toString("utf8")).toBe(ass);
  });

  it("passes a UTF-8 subtitle on unchanged", async () => {
    const raw = Buffer.from(srt, "utf8");
    const prepared = await new MediaInputHandler("subtitle").prepare(raw, "subs.srt", {
      scratchDir,
    });
    expect(prepared.buffer).toBe(raw);
  });

  it("still refuses UTF-16 text that is not a subtitle", async () => {
    await expect(
      new MediaInputHandler("subtitle").prepare(utf16le("just some notes\n"), "notes.srt", {
        scratchDir,
      }),
    ).rejects.toMatchObject({ message: "Not a valid subtitle file (.srt, .vtt, .ass)" });
  });

  it("decodes only buffers that start with a UTF-16 byte order mark", () => {
    expect(decodeUtf16WithBom(Buffer.from("plain"))).toBeNull();
    expect(decodeUtf16WithBom(Buffer.from([0xff]))).toBeNull();
    expect(decodeUtf16WithBom(Buffer.concat([utf16le("ab"), Buffer.from([0x63])]))).toBe("ab");
  });
});
