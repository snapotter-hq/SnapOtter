import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable, resolveFfmpeg } from "@snapotter/media-engine";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputValidationError } from "../../../../apps/api/src/modality/contract.js";
import { getToolConfig } from "../../../../apps/api/src/routes/tool-factory.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP4 = readFixture(fixtures.video.tiny("mp4"));

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function pollJob(jobId: string) {
  const { db, schema } = await import("../../../../apps/api/src/db/index.js");
  const { eq } = await import("drizzle-orm");
  let row: { status: string; outputRefs: unknown } | undefined;
  for (let i = 0; i < 120; i++) {
    [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    if (row && ["completed", "failed", "canceled"].includes(row.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return row;
}

describe.skipIf(!ffmpegAvailable())("video-to-gif (requires ffmpeg)", () => {
  it("normalizes sub-microsecond offsets instead of emitting exponential ffmpeg syntax", async () => {
    const config = getToolConfig("video-to-gif");
    if (!config?.processV2) throw new Error("video-to-gif processV2 must be registered");
    const scratchDir = await mkdtemp(join(tmpdir(), "snapotter-video-to-gif-test-"));

    try {
      const result = await config.processV2({
        inputs: [{ buffer: MP4, filename: "tiny.mp4", ref: "test/tiny.mp4" }],
        settings: { fps: 1, width: 120, startS: Number.MIN_VALUE, durationS: 1 },
        scratchDir,
        signal: new AbortController().signal,
        report: () => undefined,
      });
      if (!result.scratchPath) throw new Error("video-to-gif must return a scratch path");
      const output = await readFile(result.scratchPath);
      expect(output.subarray(0, 4).toString("ascii")).toBe("GIF8");
    } finally {
      await rm(scratchDir, { recursive: true, force: true });
    }
  });

  async function gifFrames(
    input: { buffer: Buffer; filename: string },
    settings: Record<string, number>,
  ): Promise<number> {
    const config = getToolConfig("video-to-gif");
    if (!config?.processV2) throw new Error("video-to-gif processV2 must be registered");
    const scratchDir = await mkdtemp(join(tmpdir(), "snapotter-video-to-gif-test-"));
    try {
      const result = await config.processV2({
        inputs: [{ ...input, ref: `test/${input.filename}` }],
        settings,
        scratchDir,
        signal: new AbortController().signal,
        report: () => undefined,
      });
      if (!result.scratchPath) throw new Error("video-to-gif must return a scratch path");
      const meta = await sharp(await readFile(result.scratchPath), { animated: true }).metadata();
      expect(meta.format).toBe("gif");
      return meta.pages ?? 1;
    } finally {
      await rm(scratchDir, { recursive: true, force: true });
    }
  }

  // tiny-subs.mkv's first video frame sits at 0.023s, so a time-bounded
  // 0.001s window closed before any frame arrived and ffmpeg wrote an empty
  // GIF (exit 234). The fuzz lane found it (#6010).
  it("gives a one-frame GIF when the window is shorter than the first frame offset", async () => {
    const pages = await gifFrames(
      { buffer: readFixture(fixtures.video.subs.mkv), filename: "tiny-subs.mkv" },
      { fps: 22, width: 64, startS: 0, durationS: 0.001 },
    );
    expect(pages).toBe(1);
  });

  it("keeps the frame count at duration times fps", async () => {
    const pages = await gifFrames(
      { buffer: MP4, filename: "tiny.mp4" },
      { fps: 8, width: 64, startS: 0, durationS: 0.5 },
    );
    expect(pages).toBe(4);
  });

  // tiny.mp4 is 1s at 8 fps, last frame at 0.875s. At fps=1 the output grid
  // used to start at 0, so nothing landed at or after 0.5s, and 0.95s sits
  // past the last decoded frame: both wrote an empty GIF (exit 234, #6275).
  it("gives a one-frame GIF for a start between output frames", async () => {
    const pages = await gifFrames(
      { buffer: MP4, filename: "tiny.mp4" },
      { fps: 1, width: 64, startS: 0.5, durationS: 5 },
    );
    expect(pages).toBe(1);
  });

  it("gives a one-frame GIF for a start after the last frame", async () => {
    const pages = await gifFrames(
      { buffer: MP4, filename: "tiny.mp4" },
      { fps: 1, width: 64, startS: 0.95, durationS: 5 },
    );
    expect(pages).toBe(1);
  });

  it("stops at the end of the clip when the duration runs past it", async () => {
    const pages = await gifFrames(
      { buffer: MP4, filename: "tiny.mp4" },
      { fps: 8, width: 64, startS: 0, durationS: 5 },
    );
    expect(pages).toBe(8);
  });

  // 1s of 8 fps video under 4s of audio: the container reports 4s, so a start
  // well past the last video frame passed the start check and used to write
  // an empty GIF (#6282).
  async function audioTailClip(): Promise<Buffer> {
    const dir = await mkdtemp(join(tmpdir(), "snapotter-video-to-gif-tail-"));
    try {
      const out = join(dir, "tail.mp4");
      execFileSync(resolveFfmpeg() ?? "ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=64x64:rate=8:duration=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=4",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        out,
      ]);
      return await readFile(out);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("gives a one-frame GIF for a start inside an audio-only tail", async () => {
    const pages = await gifFrames(
      { buffer: await audioTailClip(), filename: "tail.mp4" },
      { fps: 1, width: 64, startS: 2.5, durationS: 5 },
    );
    expect(pages).toBe(1);
  });

  it("stops at the end of the video, not the audio, when the audio runs longer", async () => {
    const pages = await gifFrames(
      { buffer: await audioTailClip(), filename: "tail.mp4" },
      { fps: 8, width: 64, startS: 0, durationS: 5 },
    );
    expect(pages).toBe(8);
  });

  it("rejects a start time beyond the video instead of running an empty encode", async () => {
    const config = getToolConfig("video-to-gif");
    if (!config?.processV2) throw new Error("video-to-gif processV2 must be registered");
    const processV2 = config.processV2;
    const scratchDir = await mkdtemp(join(tmpdir(), "snapotter-video-to-gif-test-"));

    try {
      await expect(
        processV2({
          inputs: [{ buffer: MP4, filename: "tiny.mp4", ref: "test/tiny.mp4" }],
          settings: { fps: 1, width: 672, startS: 2, durationS: 1 },
          scratchDir,
          signal: new AbortController().signal,
          report: () => undefined,
        }),
      ).rejects.toBeInstanceOf(InputValidationError);
    } finally {
      await rm(scratchDir, { recursive: true, force: true });
    }
  });

  it("rejects a start past the end at submit, before a job is queued", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp4", contentType: "video/mp4", content: MP4 },
      {
        name: "settings",
        content: JSON.stringify({ fps: 8, width: 120, startS: 2, durationS: 1 }),
      },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/video-to-gif",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(400);
    const payload = JSON.parse(res.body);
    expect(payload.error).toBe("Start is beyond the end of the video");
    // A pre-enqueue rejection answers at once; the async shape names a job.
    expect(payload.jobId).toBeUndefined();
  });

  it("accepts a start inside the clip and produces a GIF", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp4", contentType: "video/mp4", content: MP4 },
      {
        name: "settings",
        content: JSON.stringify({ fps: 8, width: 120, startS: 0.5, durationS: 1 }),
      },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/video-to-gif",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    const row = await pollJob(jobId);
    expect(row?.status).toBe("completed");
  }, 90_000);

  it("returns 202 (long hint) and produces a GIF with GIF8 magic", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp4", contentType: "video/mp4", content: MP4 },
      { name: "settings", content: JSON.stringify({ fps: 8, width: 120, durationS: 1 }) },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/video-to-gif",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    const row = await pollJob(jobId);
    expect(row?.status).toBe("completed");
    const outputRefs = (row?.outputRefs ?? []) as string[];
    const outName = outputRefs[0].split("/").pop() as string;
    expect(outName.endsWith(".gif")).toBe(true);
    const dl = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/download/${jobId}/${encodeURIComponent(outName)}`,
    });
    expect(dl.statusCode).toBe(200);
    // GIF files start with GIF8 magic bytes
    const magic = dl.rawPayload.subarray(0, 4).toString("ascii");
    expect(magic).toBe("GIF8");
    // Decode the payload and confirm it is an animated GIF at the requested width.
    const meta = await sharp(dl.rawPayload, { animated: true }).metadata();
    expect(meta.format).toBe("gif");
    expect(meta.width).toBe(120);
    expect((meta.pages ?? 1) > 1).toBe(true);
  }, 90_000);
});
