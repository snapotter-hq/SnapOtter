/**
 * #4425: OCR refused an over-limit image only after the route had already
 * answered 202, so the client learned about the 40 MP cap from a failed job.
 * The route now reads the image header at submit time and answers 4xx before
 * enqueueing, and the cap follows MAX_OCR_INPUT_PIXELS.
 */
import { Readable } from "node:stream";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cancelSingleJobGuarded: vi.fn(),
  deleteObject: vi.fn(),
  enqueueToolJob: vi.fn(),
  getObjectSize: vi.fn(),
  getObjectStream: vi.fn(),
  hasPersistedJobRow: vi.fn(),
  insertToolJobAlias: vi.fn(),
  prepare: vi.fn(),
  receiveUpload: vi.fn(),
  requestCancel: vi.fn(),
}));

vi.mock("@snapotter/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/ai")>();
  return { ...actual };
});

vi.mock("../../../apps/api/src/modality/input-handler.js", () => ({
  inputHandlerFor: () => ({ prepare: mocks.prepare }),
}));

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  enqueueToolJob: mocks.enqueueToolJob,
  insertToolJobAlias: mocks.insertToolJobAlias,
}));

vi.mock("../../../apps/api/src/jobs/cancel.js", () => ({
  requestCancel: mocks.requestCancel,
}));

vi.mock("../../../apps/api/src/routes/progress.js", () => ({
  cancelSingleJobGuarded: mocks.cancelSingleJobGuarded,
}));

vi.mock("../../../apps/api/src/lib/object-storage.js", () => ({
  deleteObject: mocks.deleteObject,
  getObjectSize: mocks.getObjectSize,
  getObjectStream: mocks.getObjectStream,
}));

vi.mock("../../../apps/api/src/lib/upload-cleanup.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/upload-cleanup.js")>();
  return { ...actual, hasPersistedJobRow: mocks.hasPersistedJobRow };
});

vi.mock("../../../apps/api/src/lib/upload-stream.js", () => ({
  receiveUpload: mocks.receiveUpload,
}));

vi.mock("../../../apps/api/src/permissions.js", () => ({
  requireToolAccess: vi.fn(async () => ({ id: "user-1" })),
}));

import { env } from "../../../apps/api/src/config.js";
import { registerOcr } from "../../../apps/api/src/routes/tools/ocr.js";

const MAX_PIXELS = env.MAX_OCR_INPUT_PIXELS;

let overLimitPng: Buffer;
let atLimitPng: Buffer;

beforeAll(async () => {
  const png = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#000" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
  overLimitPng = await png(7_500, 6_000);
  atLimitPng = await png(6_000, 5_000);
});

afterAll(() => {
  env.MAX_OCR_INPUT_PIXELS = MAX_PIXELS;
});

beforeEach(() => {
  vi.clearAllMocks();
  env.MAX_OCR_INPUT_PIXELS = 40_000_000;
  mocks.deleteObject.mockResolvedValue(undefined);
  mocks.enqueueToolJob.mockResolvedValue(undefined);
  mocks.hasPersistedJobRow.mockResolvedValue(false);
  mocks.insertToolJobAlias.mockResolvedValue(true);
  mocks.requestCancel.mockResolvedValue(true);
});

function captureHandler() {
  let handler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
  registerOcr({
    post: vi.fn((_path, registered) => {
      handler = registered;
    }),
  } as never);
  return handler;
}

async function submit(buffer: Buffer) {
  const handler = captureHandler();
  const request = {
    headers: {},
    log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    parts: async function* () {
      yield { type: "file", filename: "scan.png", file: {} };
      yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
    },
  };
  const reply = {
    statusCode: 200,
    payload: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send(payload: unknown) {
      this.payload = payload;
      return payload;
    },
  };

  mocks.receiveUpload.mockResolvedValue({
    key: "uploads/ocr-job/scan.png",
    filename: "scan.png",
    size: buffer.length,
  });
  mocks.getObjectSize.mockResolvedValue(buffer.length);
  mocks.getObjectStream.mockResolvedValue(Readable.from([buffer]));

  await handler?.(request, reply);
  return reply;
}

describe("OCR submit-time pixel limit (#4425)", () => {
  it("rejects a 45 MP image with a 400 that names the limit before enqueueing", async () => {
    const reply = await submit(overLimitPng);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toMatchObject({
      error: "Image exceeds the 40,000,000 pixel safety limit (7500x6000)",
      code: "IMAGE_TOO_LARGE",
    });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
  });

  it("accepts a 30 MP image", async () => {
    const reply = await submit(atLimitPng);

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledWith(
      expect.objectContaining({ toolId: "ocr", pool: "ai" }),
    );
  });

  it("follows a raised MAX_OCR_INPUT_PIXELS", async () => {
    env.MAX_OCR_INPUT_PIXELS = 50_000_000;

    const reply = await submit(overLimitPng);

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
  });

  it("follows a lowered MAX_OCR_INPUT_PIXELS", async () => {
    env.MAX_OCR_INPUT_PIXELS = 100;

    const reply = await submit(atLimitPng);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toMatchObject({
      error: "Image exceeds the 100 pixel safety limit (6000x5000)",
    });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
  });

  it("treats MAX_OCR_INPUT_PIXELS=0 as no OCR-specific limit", async () => {
    env.MAX_OCR_INPUT_PIXELS = 0;

    const reply = await submit(overLimitPng);

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
  });

  it("passes an unreadable header to the worker instead of refusing it", async () => {
    const reply = await submit(Buffer.from("not an image"));

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
  });
});

/**
 * #5836: the enqueue failure answered `{ error, details }` and only picked up
 * the generic SERVICE_UNAVAILABLE fallback, so a client branching on `code`
 * could not tell a queue outage from any other 503.
 */
describe("OCR queue failure carries its code (#5836)", () => {
  it("throws a retryable 503 named OCR_QUEUE_FAILED when enqueueing rejects", async () => {
    const fault = new Error("connect ECONNREFUSED 127.0.0.1:6379");
    mocks.enqueueToolJob.mockRejectedValueOnce(fault);

    const err = await submit(atLimitPng).catch((e: unknown) => e);

    expect(err).toMatchObject({
      statusCode: 503,
      code: "OCR_QUEUE_FAILED",
      isSafeMessage: true,
      cause: fault,
    });
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
  });
});
