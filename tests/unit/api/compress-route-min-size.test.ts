import { ToolInputError } from "@snapotter/shared";
import Fastify, { type FastifyInstance } from "fastify";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const increaseToMinSizeMock = vi.hoisted(() => vi.fn());

vi.mock("@snapotter/image-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/image-engine")>();
  return { ...actual, increaseToMinSize: increaseToMinSizeMock };
});

vi.mock("../../../apps/api/src/lib/error-report.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/error-report.js")>();
  return { ...actual, reportError: vi.fn() };
});

vi.mock("../../../apps/api/src/lib/logger.js", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { registerErrorHandler } from "../../../apps/api/src/plugins/error-handler.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerCompress } from "../../../apps/api/src/routes/tools/compress.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

const app = { post: () => undefined } as unknown as FastifyInstance;
registerCompress(app);

function requireCompressConfig() {
  const config = getToolConfig("compress");
  if (!config?.processV2) throw new Error("compress processV2 not registered");
  return { config, processV2: config.processV2 };
}

describe("compress route minimum-size mode (#1065)", () => {
  let sampleJpg: Buffer;

  beforeEach(async () => {
    increaseToMinSizeMock.mockReset();
    sampleJpg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#336699" },
    })
      .jpeg({ quality: 90 })
      .toBuffer();
  });

  it("forwards the floor in decimal bytes and reports what reached it", async () => {
    const raised = Buffer.alloc(20_000, 0x42);
    increaseToMinSizeMock.mockResolvedValue({
      buffer: raised,
      alreadyAbove: false,
      padded: false,
      upscaledTo: { width: 128, height: 128 },
    });
    const { processV2 } = requireCompressConfig();

    const out = await processV2({
      inputs: [{ buffer: sampleJpg, filename: "photo.jpg", ref: "uploads/test/photo.jpg" }],
      settings: { mode: "minSize", minSizeKb: 20 },
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => undefined,
    });

    expect(increaseToMinSizeMock).toHaveBeenCalledWith(
      sampleJpg,
      expect.objectContaining({ minSizeBytes: 20_000, format: "jpeg" }),
    );
    expect(out.buffer).toBe(raised);
    expect(out.contentType).toBe("image/jpeg");
    expect(out.resultPayload).toEqual({
      minSizeKb: 20,
      minSizeUpscaledTo: { width: 128, height: 128 },
    });
  });

  it("marks a file that was already above the floor", async () => {
    increaseToMinSizeMock.mockResolvedValue({
      buffer: sampleJpg,
      alreadyAbove: true,
      padded: false,
    });
    const { processV2 } = requireCompressConfig();

    const out = await processV2({
      inputs: [{ buffer: sampleJpg, filename: "photo.jpg", ref: "uploads/test/photo.jpg" }],
      settings: { mode: "minSize", minSizeKb: 10 },
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => undefined,
    });

    expect(out.buffer).toBe(sampleJpg);
    expect(out.resultPayload).toEqual({
      minSizeKb: 10,
      minSizeAlreadyAbove: true,
    });
  });

  it("carries the unreachable-floor refusal code to the caller", async () => {
    increaseToMinSizeMock.mockRejectedValue(
      new ToolInputError("Couldn't raise this image to 50 MB", { code: "MIN_SIZE_UNREACHABLE" }),
    );
    const { processV2 } = requireCompressConfig();

    await expect(
      processV2({
        inputs: [{ buffer: sampleJpg, filename: "photo.jpg", ref: "uploads/test/photo.jpg" }],
        settings: { mode: "minSize", minSizeKb: 50_000 },
        scratchDir: "/tmp",
        signal: new AbortController().signal,
        report: () => undefined,
      }),
    ).rejects.toMatchObject({ code: "MIN_SIZE_UNREACHABLE" });
  });

  it("requires minSizeKb when mode is minSize", () => {
    const { config } = requireCompressConfig();
    for (const invalid of [{ mode: "minSize" }, { mode: "minSize", minimumKb: 20 }]) {
      const parsed = config.settingsSchema.safeParse(invalid);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]?.path).toEqual(["minSizeKb"]);
        expect(parsed.error.issues[0]?.message).toMatch(/minSizeKb/i);
      }
    }
    expect(increaseToMinSizeMock).not.toHaveBeenCalled();
  });

  it("passes an APNG already at the floor through untouched", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const { processV2 } = requireCompressConfig();

    const out = await processV2({
      inputs: [{ buffer: apng, filename: "animated.apng", ref: "uploads/test/animated.apng" }],
      settings: { mode: "minSize", minSizeKb: 0.001 },
      scratchDir: "/tmp",
      signal: new AbortController().signal,
      report: () => undefined,
    });

    expect(out.buffer).toBe(apng);
    expect(out.resultPayload).toEqual({ minSizeKb: 0.001, minSizeAlreadyAbove: true });
    expect(increaseToMinSizeMock).not.toHaveBeenCalled();
  });

  it("refuses a below-floor APNG instead of flattening it", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const { processV2 } = requireCompressConfig();

    await expect(
      processV2({
        inputs: [{ buffer: apng, filename: "animated.apng", ref: "uploads/test/animated.apng" }],
        settings: { mode: "minSize", minSizeKb: 50_000 },
        scratchDir: "/tmp",
        signal: new AbortController().signal,
        report: () => undefined,
      }),
    ).rejects.toMatchObject({ code: "MULTI_FRAME_UNSUPPORTED" });
    expect(increaseToMinSizeMock).not.toHaveBeenCalled();
  });

  it("answers the sync path with 400 and the refusal message", async () => {
    increaseToMinSizeMock.mockRejectedValue(
      new ToolInputError("Couldn't raise this image to 50 MB", { code: "MIN_SIZE_UNREACHABLE" }),
    );
    const server = Fastify({ logger: false });
    registerErrorHandler(server);
    server.post("/unreachable", async () => {
      const { processV2 } = requireCompressConfig();
      await processV2({
        inputs: [{ buffer: sampleJpg, filename: "photo.jpg", ref: "uploads/test/photo.jpg" }],
        settings: { mode: "minSize", minSizeKb: 50_000 },
        scratchDir: "/tmp",
        signal: new AbortController().signal,
        report: () => undefined,
      });
      return { ok: true };
    });
    await server.ready();
    try {
      const res = await server.inject({ method: "POST", url: "/unreachable" });
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body)).toMatchObject({
        error: "Couldn't raise this image to 50 MB",
        code: "MIN_SIZE_UNREACHABLE",
      });
    } finally {
      await server.close();
    }
  });
});
