import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSafeMessageError, isToolInputError } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaInfo } from "../src/ffprobe.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

interface FakeChild {
  proc: ChildProcess;
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: ReturnType<typeof vi.fn>;
}

function makeChild(): FakeChild {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const kill = vi.fn(() => true);
  const proc = new EventEmitter() as unknown as ChildProcess;
  Object.assign(proc, { stdout, stderr, kill, pid: 99, killed: false });
  return { proc, stdout, stderr, kill };
}

/** Runs probeMedia against a canned JSON payload emitted on stdout then close(0). */
async function probeWith(json: unknown, path = "/media/clip.mp4"): Promise<MediaInfo> {
  const child = makeChild();
  vi.mocked(spawn).mockReturnValue(child.proc);
  const { probeMedia } = await import("../src/ffprobe.js");
  const p = probeMedia(path);
  child.stdout.emit("data", Buffer.from(JSON.stringify(json)));
  child.proc.emit("close", 0, null);
  return p;
}

beforeEach(() => {
  vi.resetModules();
  vi.mocked(spawn).mockReset();
  process.env.FFPROBE_PATH = "/fake/ffprobe";
  delete process.env.SUBPROCESS_MEMORY_LIMIT_MB;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.FFPROBE_PATH;
  delete process.env.SUBPROCESS_MEMORY_LIMIT_MB;
});

describe("probeMedia: argv construction", () => {
  it("passes the exact ffprobe argv with the file path last", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/input.mkv");
    const [bin, args, opts] = vi.mocked(spawn).mock.calls[0];
    expect(bin).toBe("/fake/ffprobe");
    expect(args).toEqual([
      "-v",
      "error",
      "-analyzeduration",
      "10M",
      "-probesize",
      "25M",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      "/media/input.mkv",
    ]);
    expect(opts).toMatchObject({ stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.emit("data", Buffer.from("{}"));
    child.proc.emit("close", 0, null);
    await p;
  });

  it("routes argv through the memory-limit wrapper when the cap is set", async () => {
    // The wrapper preflights a path-shaped binary before handing it to sh
    // (#1310), so the override has to be a real executable here.
    const dir = mkdtempSync(join(tmpdir(), "snapotter-ffprobe-stub-"));
    const stub = join(dir, "ffprobe");
    writeFileSync(stub, "#!/bin/sh\n");
    chmodSync(stub, 0o755);
    process.env.FFPROBE_PATH = stub;
    process.env.SUBPROCESS_MEMORY_LIMIT_MB = "64";
    try {
      const child = makeChild();
      vi.mocked(spawn).mockReturnValue(child.proc);
      const { probeMedia } = await import("../src/ffprobe.js");
      const p = probeMedia("/media/input.mkv");
      const [bin, args] = vi.mocked(spawn).mock.calls[0];
      expect(bin).toBe("/bin/sh");
      expect(args).toEqual([
        "-c",
        'ulimit -v "$1" 2>/dev/null || true; shift; exec "$@"',
        "sh",
        "65536", // 64 * 1024
        stub,
        "-v",
        "error",
        "-analyzeduration",
        "10M",
        "-probesize",
        "25M",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        "/media/input.mkv",
      ]);
      child.stdout.emit("data", Buffer.from("{}"));
      child.proc.emit("close", 0, null);
      await p;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("probeMedia: format-level parsing", () => {
  it("maps container, duration and bitrate (bit_rate 1_536_000 -> 1536 kbps)", async () => {
    const info = await probeWith({
      format: { format_name: "mov,mp4,m4a", duration: "12.345", bit_rate: "1536000" },
    });
    expect(info.container).toBe("mov,mp4,m4a");
    expect(info.durationS).toBe(12.345);
    expect(info.bitrateKbps).toBe(1536);
  });

  it("rounds bitrate to the nearest kbps (1_500_999 -> 1501)", async () => {
    const info = await probeWith({ format: { bit_rate: "1500999" } });
    expect(info.bitrateKbps).toBe(1501);
  });

  it("defaults container to 'unknown' and duration/bitrate to null when format is empty", async () => {
    const info = await probeWith({ format: {} });
    expect(info.container).toBe("unknown");
    expect(info.durationS).toBeNull();
    expect(info.bitrateKbps).toBeNull();
  });

  it("defaults everything when there is no format object at all", async () => {
    const info = await probeWith({});
    expect(info.container).toBe("unknown");
    expect(info.durationS).toBeNull();
    expect(info.bitrateKbps).toBeNull();
    expect(info.streams).toEqual([]);
    expect(info.tags).toBeUndefined();
  });

  it("returns null bitrate for a non-numeric bit_rate string", async () => {
    const info = await probeWith({ format: { bit_rate: "N/A" } });
    expect(info.bitrateKbps).toBeNull();
  });

  it("returns null duration for a non-numeric duration string", async () => {
    const info = await probeWith({ format: { duration: "N/A" } });
    expect(info.durationS).toBeNull();
  });
});

describe("probeMedia: tags parsing", () => {
  it("lowercases keys, drops non-string and empty values", async () => {
    const info = await probeWith({
      format: {
        tags: { title: "Hello", COMMENT: "world", empty: "", count: 5, missing: null },
      },
    });
    expect(info.tags).toEqual({ title: "Hello", comment: "world" });
  });

  it("omits tags entirely when none survive filtering", async () => {
    const info = await probeWith({ format: { tags: { empty: "", n: 7 } } });
    expect(info.tags).toBeUndefined();
  });

  it("omits tags when the tags object is absent", async () => {
    const info = await probeWith({ format: { format_name: "wav" } });
    expect(info.tags).toBeUndefined();
  });
});

describe("probeMedia: stream parsing", () => {
  it("maps a video stream with width and height", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080 }],
    });
    expect(info.streams[0]).toEqual({
      type: "video",
      codec: "h264",
      width: 1920,
      height: 1080,
      fps: undefined,
      sampleRate: undefined,
      channels: undefined,
    });
  });

  it("maps an audio stream with sample rate and channels", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2 }],
    });
    expect(info.streams[0]).toEqual({
      type: "audio",
      codec: "aac",
      width: undefined,
      height: undefined,
      fps: undefined,
      sampleRate: 48000,
      channels: 2,
    });
  });

  it("reads avg_frame_rate as a decimal frame rate", async () => {
    const info = await probeWith({
      streams: [
        { codec_type: "video", codec_name: "h264", avg_frame_rate: "30000/1001" },
        { codec_type: "video", codec_name: "h264", avg_frame_rate: "30/1" },
      ],
    });
    expect(info.streams[0].fps).toBeCloseTo(29.97, 2);
    expect(info.streams[1].fps).toBe(30);
  });

  it("falls back to r_frame_rate when avg_frame_rate is missing", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "video", codec_name: "h264", r_frame_rate: "60/1" }],
    });
    expect(info.streams[0].fps).toBe(60);
  });

  it("drops a 0/0 or non-numeric frame rate to undefined", async () => {
    const info = await probeWith({
      streams: [
        { codec_type: "video", codec_name: "h264", avg_frame_rate: "0/0" },
        { codec_type: "video", codec_name: "h264", avg_frame_rate: "abc" },
      ],
    });
    expect(info.streams[0].fps).toBeUndefined();
    expect(info.streams[1].fps).toBeUndefined();
  });

  it("marks cover art as an attached picture", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "video", codec_name: "mjpeg", disposition: { attached_pic: 1 } }],
    });
    expect(info.streams[0].attachedPic).toBe(true);

    const plain = await probeWith({
      streams: [{ codec_type: "video", codec_name: "h264", disposition: { attached_pic: 0 } }],
    });
    expect(plain.streams[0].attachedPic).toBeUndefined();
  });

  it("reads a stream's own duration, which can be shorter than the container's (#6282)", async () => {
    const info = await probeWith({
      format: { duration: "4.000000" },
      streams: [
        { codec_type: "video", codec_name: "h264", duration: "1.000000" },
        { codec_type: "audio", codec_name: "aac", duration: "4.000000" },
      ],
    });
    expect(info.streams.map((s) => s.durationS)).toEqual([1, 4]);
  });

  it("leaves a stream's duration unset when ffprobe gives none or a non-number", async () => {
    const info = await probeWith({
      streams: [
        { codec_type: "video", codec_name: "vp9" },
        { codec_type: "audio", codec_name: "opus", duration: "N/A" },
      ],
    });
    expect(info.streams[0]).not.toHaveProperty("durationS");
    expect(info.streams[1]).not.toHaveProperty("durationS");
  });

  it("classifies a subtitle stream (neither video nor audio) as 'other'", async () => {
    const info = await probeWith({ streams: [{ codec_type: "subtitle", codec_name: "mov_text" }] });
    expect(info.streams[0].type).toBe("other");
    expect(info.streams[0].codec).toBe("mov_text");
  });

  it("defaults codec to 'unknown' and type to 'other' for an empty stream object", async () => {
    const info = await probeWith({ streams: [{}] });
    expect(info.streams[0]).toEqual({
      type: "other",
      codec: "unknown",
      width: undefined,
      height: undefined,
      fps: undefined,
      sampleRate: undefined,
      channels: undefined,
    });
  });

  it("drops a zero sample_rate (> 0 guard) to undefined", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "audio", codec_name: "flac", sample_rate: "0", channels: 2 }],
    });
    expect(info.streams[0].sampleRate).toBeUndefined();
    expect(info.streams[0].channels).toBe(2);
  });

  it("drops a zero channel count (> 0 guard) to undefined", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "audio", codec_name: "flac", sample_rate: "44100", channels: 0 }],
    });
    expect(info.streams[0].channels).toBeUndefined();
    expect(info.streams[0].sampleRate).toBe(44100);
  });

  it("drops a non-numeric channels value to undefined", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "audio", codec_name: "aac", channels: "2" }],
    });
    expect(info.streams[0].channels).toBeUndefined();
  });

  it("drops a non-finite sample_rate to undefined", async () => {
    const info = await probeWith({
      streams: [{ codec_type: "audio", codec_name: "aac", sample_rate: "abc" }],
    });
    expect(info.streams[0].sampleRate).toBeUndefined();
  });

  it("preserves stream order across a mixed set", async () => {
    const info = await probeWith({
      streams: [
        { codec_type: "video", codec_name: "hevc", width: 3840, height: 2160 },
        { codec_type: "audio", codec_name: "opus", sample_rate: "48000", channels: 6 },
        { codec_type: "data", codec_name: "bin_data" },
      ],
    });
    expect(info.streams.map((s) => s.type)).toEqual(["video", "audio", "other"]);
    expect(info.streams.map((s) => s.codec)).toEqual(["hevc", "opus", "bin_data"]);
    expect(info.streams[0].width).toBe(3840);
    expect(info.streams[0].height).toBe(2160);
    expect(info.streams[1].channels).toBe(6);
  });
});

describe("probeMedia: error paths", () => {
  it("rejects when stdout is not valid JSON", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.stdout.emit("data", Buffer.from("{ this is not json"));
    child.proc.emit("close", 0, null);
    await expect(p).rejects.toBeInstanceOf(Error);
  });

  it("rejects with 'ffprobe exited <code>: <tail>' on non-zero exit", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.stderr.emit("data", Buffer.from("some probe failure"));
    child.proc.emit("close", 2, null);
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("ffprobe exited 2: some probe failure");
    expect((err as NodeJS.ErrnoException).syscall).toBeUndefined();
  });

  it("tags a signal kill (code === null) as an errno-coded spawn failure (#3825)", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.stderr.emit("data", Buffer.from("killed\n"));
    child.proc.emit("close", null, "SIGKILL");
    await expect(p).rejects.toMatchObject({
      message: "ffprobe exited SIGKILL: killed",
      code: "ENOMEM",
      syscall: "spawn",
      path: "/fake/ffprobe",
      signal: "SIGKILL",
    });
  });

  it.each(["SIGSEGV", "SIGILL"] as const)(
    "reports a crash signal (%s) as an ENGINE_CRASHED SafeError, not a spawn failure (#4684)",
    async (signal) => {
      const child = makeChild();
      vi.mocked(spawn).mockReturnValue(child.proc);
      const { probeMedia } = await import("../src/ffprobe.js");
      const p = probeMedia("/media/clip.mp4");
      child.stderr.emit("data", Buffer.from("faulted\n"));
      child.proc.emit("close", null, signal);
      const err = await p.catch((e: unknown) => e);
      expect(isSafeMessageError(err)).toBe(true);
      expect(err).toMatchObject({
        message: "The media engine (ffprobe) crashed while processing this file.",
        kind: signal === "SIGILL" ? "operational" : "bug",
        code: "ENGINE_CRASHED",
        statusCode: 500,
      });
      expect((err as NodeJS.ErrnoException).syscall).toBeUndefined();
      expect((err as Error).cause).toMatchObject({
        message: `ffprobe exited ${signal}: faulted`,
        signal,
      });
      expect(isToolInputError(err)).toBe(false);
    },
  );

  it("falls back to a spawn ENOMEM message when a signal kill produces no output (#3825)", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.proc.emit("close", null, "SIGTERM");
    await expect(p).rejects.toMatchObject({
      message: "spawn /fake/ffprobe ENOMEM",
      code: "ENOMEM",
      syscall: "spawn",
      path: "/fake/ffprobe",
      signal: "SIGTERM",
    });
  });

  it("tags exit codes 126 and 127 as errno-coded spawn failures (#3825)", async () => {
    const child126 = makeChild();
    vi.mocked(spawn).mockReturnValueOnce(child126.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p126 = probeMedia("/media/clip.mp4");
    child126.stderr.emit("data", Buffer.from("sh: exec format error\n"));
    child126.proc.emit("close", 126, null);
    await expect(p126).rejects.toMatchObject({
      message: "ffprobe exited 126: sh: exec format error",
      code: "ENOEXEC",
      syscall: "spawn",
      path: "/fake/ffprobe",
    });

    const child127 = makeChild();
    vi.mocked(spawn).mockReturnValueOnce(child127.proc);
    const p127 = probeMedia("/media/clip.mp4");
    child127.stderr.emit("data", Buffer.from("sh: ffprobe: not found\n"));
    child127.proc.emit("close", 127, null);
    await expect(p127).rejects.toMatchObject({
      message: "ffprobe exited 127: sh: ffprobe: not found",
      code: "ENOENT",
      syscall: "spawn",
      path: "/fake/ffprobe",
    });
  });

  it("falls back to stdout in the spawn failure message when stderr is empty or whitespace-only (#3825)", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.stderr.emit("data", Buffer.from("  \n"));
    child.stdout.emit("data", Buffer.from("stdout-only diagnostic\n"));
    child.proc.emit("close", 126, null);
    await expect(p).rejects.toMatchObject({
      message: "ffprobe exited 126: stdout-only diagnostic",
      code: "ENOEXEC",
      syscall: "spawn",
      path: "/fake/ffprobe",
    });
  });

  it("marks the rejection as a tool input error when stderr matches an input pattern", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.stderr.emit("data", Buffer.from("Invalid data found when processing input"));
    child.proc.emit("close", 1, null);
    let caught: unknown;
    try {
      await p;
    } catch (e) {
      caught = e;
    }
    expect(isToolInputError(caught)).toBe(true);
  });

  it("does NOT mark the rejection for a generic probe failure", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.stderr.emit("data", Buffer.from("some unrelated failure"));
    child.proc.emit("close", 1, null);
    let caught: unknown;
    try {
      await p;
    } catch (e) {
      caught = e;
    }
    expect(isToolInputError(caught)).toBe(false);
  });

  it("keeps only the last 4096 bytes of stderr for the error tail", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    // Emit >4096 of stderr; the tail slice(-1000) in the message proves capture worked.
    child.stderr.emit("data", Buffer.from("Q".repeat(5000)));
    child.proc.emit("close", 1, null);
    let caught: unknown;
    try {
      await p;
    } catch (e) {
      caught = e;
    }
    const msg = (caught as Error).message;
    // Message embeds err.slice(-1000): exactly 1000 Q's after the prefix.
    expect(msg).toBe(`ffprobe exited 1: ${"Q".repeat(1000)}`);
  });

  it("rejects on the spawn 'error' event", async () => {
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4");
    child.proc.emit("error", new Error("spawn EACCES"));
    await expect(p).rejects.toThrow("spawn EACCES");
  });
});

describe("probeMedia: timeout", () => {
  it("rejects with FfprobeTimeoutError('ffprobe timed out after 15s') at the default timeout and SIGKILLs", async () => {
    vi.useFakeTimers();
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const mod = await import("../src/ffprobe.js");
    const p = mod.probeMedia("/media/clip.mp4");
    const assertion = expect(p).rejects.toMatchObject({
      name: "FfprobeTimeoutError",
      message: "ffprobe timed out after 15s",
    });
    vi.advanceTimersByTime(15_000);
    await assertion;
    await expect(p).rejects.toBeInstanceOf(mod.FfprobeTimeoutError);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("honors a custom timeoutMs and reports it in seconds (3000ms -> 3s)", async () => {
    vi.useFakeTimers();
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4", { timeoutMs: 3000 });
    const assertion = expect(p).rejects.toThrow("ffprobe timed out after 3s");
    vi.advanceTimersByTime(3000);
    await assertion;
  });

  it("does not fire the timeout when the probe completes in time", async () => {
    vi.useFakeTimers();
    const child = makeChild();
    vi.mocked(spawn).mockReturnValue(child.proc);
    const { probeMedia } = await import("../src/ffprobe.js");
    const p = probeMedia("/media/clip.mp4", { timeoutMs: 3000 });
    vi.advanceTimersByTime(2999);
    child.stdout.emit("data", Buffer.from('{"format":{"format_name":"wav"}}'));
    child.proc.emit("close", 0, null);
    const info = await p;
    expect(info.container).toBe("wav");
    expect(child.kill).not.toHaveBeenCalled();
  });
});

describe("probeMedia: missing binary", () => {
  it("rejects with a clear message and never spawns when ffprobe is unavailable", async () => {
    vi.doMock("../src/binaries.js", () => ({
      resolveFfmpeg: () => null,
      resolveFfprobe: () => null,
    }));
    const { probeMedia } = await import("../src/ffprobe.js");
    await expect(probeMedia("/media/clip.mp4")).rejects.toThrow(
      "ffprobe binary not found (set FFPROBE_PATH or install ffmpeg)",
    );
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    vi.doUnmock("../src/binaries.js");
  });
});
