/**
 * #6431: erase-object had no pixel cap, so a very large image (or mask) went
 * straight to the LaMa sidecar, which decodes and holds it at full size. The
 * route must refuse it before enqueueing with IMAGE_TOO_LARGE, and the worker
 * must reject an over-limit queued input before calling inpaint.
 */

import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deletePrefix: vi.fn(),
  enqueueToolJob: vi.fn(),
  getObjectBuffer: vi.fn(),
  inpaint: vi.fn(),
  insertToolJobAlias: vi.fn(),
  isFeatureInstalled: vi.fn(),
  isToolInstalled: vi.fn(),
  objects: new Map<string, Buffer>(),
  putObject: vi.fn(),
  receiveUpload: vi.fn(),
}));

vi.mock("@snapotter/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/ai")>();
  return { ...actual, inpaint: mocks.inpaint };
});

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  enqueueToolJob: mocks.enqueueToolJob,
  insertToolJobAlias: mocks.insertToolJobAlias,
}));

vi.mock("../../../apps/api/src/lib/feature-status.js", () => ({
  featureGateErrorFields: () => ({}),
  isFeatureInstalled: mocks.isFeatureInstalled,
  isToolInstalled: mocks.isToolInstalled,
}));

vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>()),
  deletePrefix: mocks.deletePrefix,
  getObjectBuffer: mocks.getObjectBuffer,
  putObject: mocks.putObject,
}));

vi.mock("../../../apps/api/src/lib/upload-stream.js", () => ({
  receiveUpload: mocks.receiveUpload,
}));

vi.mock("../../../apps/api/src/plugins/auth.js", () => ({
  getAuthUser: vi.fn(() => ({ id: "user-1", username: "test", role: "admin" })),
}));

import { env } from "../../../apps/api/src/config.js";
import { runAiToolJob } from "../../../apps/api/src/jobs/ai-handlers.js";
import type { ToolJobData } from "../../../apps/api/src/jobs/types.js";
import * as autoOrientModule from "../../../apps/api/src/lib/auto-orient.js";
import type { ToolProcessCtx } from "../../../apps/api/src/routes/tool-factory.js";
import { registerEraseObject } from "../../../apps/api/src/routes/tools/erase-object.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

type RouteHandler = (request: unknown, reply: unknown) => Promise<unknown>;
let handler: RouteHandler | undefined;

const ctx: ToolProcessCtx = {
  signal: new AbortController().signal,
  scratchDir: join(tmpdir(), "snapotter-erase-object-pixel-cap-test"),
  report: () => {},
};

let smallPng: Buffer;
let tinyPng: Buffer;
let overDefaultPng: Buffer;

beforeAll(async () => {
  smallPng = await sharp({
    create: { width: 16, height: 16, channels: 3, background: "#000" },
  })
    .png()
    .toBuffer();
  tinyPng = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#000" },
  })
    .png()
    .toBuffer();
  overDefaultPng = await sharp({
    create: { width: 7_500, height: 6_000, channels: 3, background: "#000" },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
  registerEraseObject({
    post: vi.fn((_path: string, registered: RouteHandler) => {
      handler = registered;
    }),
  } as unknown as FastifyInstance);
});

afterAll(() => {
  env.MAX_INPAINT_INPUT_PIXELS = 40_000_000;
});

beforeEach(() => {
  vi.clearAllMocks();
  env.MAX_INPAINT_INPUT_PIXELS = 40_000_000;
  mocks.objects.clear();
  mocks.deletePrefix.mockResolvedValue(undefined);
  mocks.enqueueToolJob.mockResolvedValue(undefined);
  mocks.getObjectBuffer.mockImplementation(async (key: string) => {
    const data = mocks.objects.get(key);
    if (!data) throw new Error(`no stored object at ${key}`);
    return data;
  });
  mocks.insertToolJobAlias.mockResolvedValue(true);
  mocks.isFeatureInstalled.mockReturnValue(true);
  mocks.isToolInstalled.mockReturnValue(true);
  mocks.putObject.mockResolvedValue(undefined);
  mocks.receiveUpload.mockImplementation(
    async (part: { fieldname?: string; filename?: string; content?: Buffer }, jobId: string) => {
      const filename = part.filename ?? "photo.png";
      const key = `uploads/${jobId}/${filename}`;
      const content = part.content ?? Buffer.alloc(0);
      mocks.objects.set(key, content);
      return { key, filename, size: content.length };
    },
  );
  mocks.inpaint.mockResolvedValue(smallPng);
});

function makeRequest(image: Buffer, mask: Buffer) {
  return {
    headers: {},
    log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    raw: { socket: { destroyed: false }, once: vi.fn(), removeListener: vi.fn(), aborted: false },
    parts: async function* () {
      yield {
        type: "file",
        fieldname: "file",
        filename: "photo.png",
        content: image,
        file: Readable.from([image]),
      };
      yield {
        type: "file",
        fieldname: "mask",
        filename: "mask.png",
        content: mask,
        file: Readable.from([mask]),
      };
    },
  };
}

function makeReply() {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    payload: undefined as unknown,
    headers,
    raw: {
      destroyed: false,
      writableEnded: false,
      writableFinished: false,
      closed: false,
      once: vi.fn(),
      removeListener: vi.fn(),
    },
    header(key: string, val: string) {
      headers[key.toLowerCase()] = val;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send(payload: unknown) {
      this.payload = payload;
      return this;
    },
  };
}

function eraseJob(imageKey: string, maskKey: string): ToolJobData {
  return {
    jobId: "erase-job",
    toolId: "erase-object",
    userId: null,
    pool: "ai",
    inputRefs: [imageKey, maskKey],
    filename: "photo.png",
    settings: { format: "png", quality: 95, qualityMode: "fast" },
    kind: "ai-tool",
  };
}

describe("erase-object input pixel cap (#6431)", () => {
  it("refuses a 45 MP image before enqueueing with IMAGE_TOO_LARGE", async () => {
    const reply = makeReply();

    await handler?.(makeRequest(overDefaultPng, smallPng), reply);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toMatchObject({
      error: "Image exceeds the 40,000,000 pixel safety limit (7500x6000)",
      code: "IMAGE_TOO_LARGE",
    });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
    expect(mocks.deletePrefix).toHaveBeenCalledWith(expect.stringMatching(/^uploads\/.+\/$/));
  });

  it("refuses an image over MAX_INPAINT_INPUT_PIXELS", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 100;
    const reply = makeReply();

    await handler?.(makeRequest(smallPng, smallPng), reply);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toMatchObject({
      error: "Image exceeds the 100 pixel safety limit (16x16)",
      code: "IMAGE_TOO_LARGE",
    });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
  });

  it("refuses an oversized mask before enqueueing", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 100;
    const reply = makeReply();

    await handler?.(makeRequest(tinyPng, overDefaultPng), reply);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toMatchObject({
      error: "Mask exceeds the 100 pixel safety limit (7500x6000)",
      code: "IMAGE_TOO_LARGE",
    });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
  });

  it("accepts an image at the cap", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 256;
    const reply = makeReply();

    await handler?.(makeRequest(smallPng, smallPng), reply);

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledWith(
      expect.objectContaining({ toolId: "erase-object", pool: "ai" }),
    );
  });

  it("rejects an oversized rotated JPEG before autoOrient decodes it", async () => {
    const rotated = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "#000" },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const orientSpy = vi.spyOn(autoOrientModule, "autoOrient");
    try {
      env.MAX_INPAINT_INPUT_PIXELS = 100;
      const reply = makeReply();

      await handler?.(makeRequest(rotated, tinyPng), reply);

      expect(reply.statusCode).toBe(400);
      expect(reply.payload).toMatchObject({ code: "IMAGE_TOO_LARGE" });
      expect(orientSpy).not.toHaveBeenCalled();
      expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
    } finally {
      orientSpy.mockRestore();
    }
  });

  it("rejects an over-limit HEIC during preparation without enqueueing", async () => {
    const heic = readFixture(fixtures.image.base.heic200);
    env.MAX_INPAINT_INPUT_PIXELS = 100;
    const reply = makeReply();

    await handler?.(makeRequest(heic, tinyPng), reply);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toMatchObject({ code: "IMAGE_TOO_LARGE" });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
  });

  it("treats MAX_INPAINT_INPUT_PIXELS=0 as unlimited", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 0;
    const reply = makeReply();

    await handler?.(makeRequest(overDefaultPng, overDefaultPng), reply);

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
  });

  it("worker handler rejects an over-limit queued input without calling inpaint", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 100;
    mocks.objects.set("uploads/erase-job/photo.png", smallPng);
    mocks.objects.set("uploads/erase-job/mask.png", smallPng);

    const err = await runAiToolJob(
      eraseJob("uploads/erase-job/photo.png", "uploads/erase-job/mask.png"),
      smallPng,
      ctx,
    ).catch((e: unknown) => e);

    expect(err).toMatchObject({
      isToolInputError: true,
      code: "IMAGE_TOO_LARGE",
      message: "Image exceeds the 100 pixel safety limit (16x16)",
    });
    expect(mocks.inpaint).not.toHaveBeenCalled();
  });

  it("worker handler rejects an over-limit queued mask without calling inpaint", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 100;
    mocks.objects.set("uploads/erase-job/photo.png", tinyPng);
    mocks.objects.set("uploads/erase-job/mask.png", smallPng);

    const err = await runAiToolJob(
      eraseJob("uploads/erase-job/photo.png", "uploads/erase-job/mask.png"),
      tinyPng,
      ctx,
    ).catch((e: unknown) => e);

    expect(err).toMatchObject({
      isToolInputError: true,
      code: "IMAGE_TOO_LARGE",
      message: "Mask exceeds the 100 pixel safety limit (16x16)",
    });
    expect(mocks.inpaint).not.toHaveBeenCalled();
  });

  it("worker handler still runs an image within the cap", async () => {
    env.MAX_INPAINT_INPUT_PIXELS = 0;
    mocks.objects.set("uploads/erase-job/photo.png", smallPng);
    mocks.objects.set("uploads/erase-job/mask.png", smallPng);

    const out = await runAiToolJob(
      eraseJob("uploads/erase-job/photo.png", "uploads/erase-job/mask.png"),
      smallPng,
      ctx,
    );

    expect(out.contentType).toBe("image/png");
    expect(mocks.inpaint).toHaveBeenCalledOnce();
  });
});

afterEach(() => {
  vi.clearAllMocks();
});
