import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assembleSearchablePdf: vi.fn(),
  cancelSingleJobGuarded: vi.fn(),
  deleteObject: vi.fn(),
  enqueueToolJob: vi.fn(),
  extractText: vi.fn(),
  extractPdfText: vi.fn(),
  getAuthUser: vi.fn(),
  getOcrRuntimeCapability: vi.fn(),
  hasPersistedJobRow: vi.fn(),
  insertToolJobAlias: vi.fn(),
  prepare: vi.fn(),
  receiveUpload: vi.fn(),
  requestCancel: vi.fn(),
  validateStagedOcrImage: vi.fn(),
  waitForJob: vi.fn(),
}));

vi.mock("@snapotter/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/ai")>();
  return {
    ...actual,
    extractText: mocks.extractText,
    extractPdfText: mocks.extractPdfText,
    getOcrRuntimeCapability: mocks.getOcrRuntimeCapability,
  };
});

vi.mock("../../../apps/api/src/modality/input-handler.js", () => ({
  inputHandlerFor: () => ({ prepare: mocks.prepare }),
}));

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  enqueueToolJob: mocks.enqueueToolJob,
  insertToolJobAlias: mocks.insertToolJobAlias,
  waitForJob: mocks.waitForJob,
}));

vi.mock("../../../apps/api/src/jobs/cancel.js", () => ({
  requestCancel: mocks.requestCancel,
}));

vi.mock("../../../apps/api/src/routes/progress.js", () => ({
  cancelSingleJobGuarded: mocks.cancelSingleJobGuarded,
}));

vi.mock("../../../apps/api/src/lib/object-storage.js", () => ({
  deleteObject: mocks.deleteObject,
}));

vi.mock("../../../apps/api/src/lib/ocr-ingress-validation.js", () => ({
  validateStagedOcrImage: mocks.validateStagedOcrImage,
}));

vi.mock("../../../apps/api/src/lib/ocr-searchable-pdf.js", () => ({
  assembleSearchablePdf: mocks.assembleSearchablePdf,
}));

vi.mock("../../../apps/api/src/lib/upload-cleanup.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/upload-cleanup.js")>();
  return {
    ...actual,
    hasPersistedJobRow: mocks.hasPersistedJobRow,
  };
});

vi.mock("../../../apps/api/src/lib/upload-stream.js", () => ({
  receiveUpload: mocks.receiveUpload,
}));

vi.mock("../../../apps/api/src/plugins/auth.js", () => ({
  getAuthUser: mocks.getAuthUser,
}));

vi.mock("../../../apps/api/src/permissions.js", () => ({
  requireToolAccess: vi.fn(async () => ({ id: "user-1" })),
}));

import { resetRemoteAiStateForTests } from "@snapotter/ai";
import { env } from "../../../apps/api/src/config.js";
import { runAiPathToolJob, runAiToolJob } from "../../../apps/api/src/jobs/ai-handlers.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  type ToolJobData,
} from "../../../apps/api/src/jobs/types.js";
import { NO_TEXT_DETECTED_WARNING } from "../../../apps/api/src/lib/empty-result-warnings.js";
import type { ToolProcessCtx } from "../../../apps/api/src/routes/tool-factory.js";
import { registerOcr } from "../../../apps/api/src/routes/tools/ocr.js";
import "../../../apps/api/src/routes/tools/ocr-pdf.js";

const INPUT = Buffer.from("uploaded");
const NORMALIZED = Buffer.from("normalized");

const scratchDirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "ocr-pdf-worker-"));
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function job(): ToolJobData {
  return {
    jobId: "ocr-job",
    toolId: "ocr",
    userId: null,
    pool: "ai",
    inputRefs: ["uploads/ocr-job/scan.heic"],
    filename: "scan.heic",
    settings: { quality: "fast", language: "en", enhance: true },
    kind: "ai-tool",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getOcrRuntimeCapability.mockReturnValue({
    available: true,
    qualities: ["balanced", "best"],
    providers: ["CPUExecutionProvider"],
    installedLanguages: [],
    searchablePdf: true,
  });
  mocks.getAuthUser.mockReturnValue({ id: "user-1" });
  mocks.cancelSingleJobGuarded.mockResolvedValue(undefined);
  mocks.deleteObject.mockResolvedValue(undefined);
  mocks.enqueueToolJob.mockResolvedValue(undefined);
  mocks.hasPersistedJobRow.mockResolvedValue(false);
  mocks.insertToolJobAlias.mockResolvedValue(true);
  mocks.requestCancel.mockResolvedValue(true);
  mocks.validateStagedOcrImage.mockResolvedValue(null);
  mocks.waitForJob.mockResolvedValue(null);
  mocks.receiveUpload.mockResolvedValue({
    key: "uploads/ocr-job/scan.png",
    filename: "scan.png",
    size: 5,
  });
  mocks.prepare.mockResolvedValue({ buffer: NORMALIZED, filename: "scan.png" });
  mocks.extractText.mockResolvedValue({
    text: "SnapOtter",
    engine: "tesseract",
    requestedQuality: "fast",
    actualQuality: "fast",
    device: "cpu",
    provider: "tesseract",
    degraded: false,
    warnings: [],
  });
});

describe("OCR route enqueue safety", () => {
  it("acknowledges long-running OCR without entering the synchronous wait window", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn() },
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

    await expect(routeHandler?.(request, reply)).resolves.toBeDefined();

    expect(reply.statusCode).toBe(202);
    expect(reply.payload).toMatchObject({
      jobId: expect.any(String),
      async: true,
    });
    expect(mocks.enqueueToolJob).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: expect.any(String), toolId: "ocr", pool: "ai" }),
    );
    expect(mocks.waitForJob).not.toHaveBeenCalled();
  });

  it("falls back to the server jobId on 202 when enqueueToolJob clears a refused clientJobId (#2651)", async () => {
    const refusedClientJobId = "11111111-1111-4111-8111-111111111111";
    mocks.enqueueToolJob.mockImplementationOnce(async (data: { clientJobId?: string }) => {
      expect(data.clientJobId).toBe(refusedClientJobId);
      data.clientJobId = undefined;
      return undefined;
    });

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn() },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        yield { type: "field", fieldname: "clientJobId", value: refusedClientJobId };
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

    await expect(routeHandler?.(request, reply)).resolves.toBeDefined();

    const artifactJobId = mocks.enqueueToolJob.mock.calls[0]?.[0]?.jobId;
    expect(reply.statusCode).toBe(202);
    expect(reply.payload).toEqual({
      jobId: artifactJobId,
      async: true,
      statusUrl: expect.any(String),
      progressUrl: expect.any(String),
    });
  });

  it.each([
    [
      "503 storage fault",
      Object.assign(new Error("Upload storage is below its free-space reserve"), {
        statusCode: 503,
        code: "disk-free-floor",
      }),
    ],
    ["500 server fault", Object.assign(new Error("storage exploded"), { statusCode: 500 })],
  ])(
    "rethrows a %s during multipart upload instead of answering locally (#1642)",
    async (_label, fault) => {
      mocks.receiveUpload.mockRejectedValueOnce(fault);

      let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
      registerOcr({
        post: vi.fn((_path, handler) => {
          routeHandler = handler;
        }),
      } as never);

      const request = {
        headers: {},
        log: { error: vi.fn(), info: vi.fn() },
        parts: async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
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

      await expect(routeHandler?.(request, reply)).rejects.toBe(fault);
      expect(reply.payload).toBeUndefined();
    },
  );

  it("deletes a staged upload before rethrowing when a subsequent multipart part fails with 5xx (#1642)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const fault = Object.assign(new Error("storage exploded"), { statusCode: 500 });
    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn() },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        throw fault;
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

    await expect(routeHandler?.(request, reply)).rejects.toBe(fault);
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
    expect(reply.payload).toBeUndefined();
  });

  it("answers 400 with stripped internal paths on a client multipart parse failure (#1642)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn() },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        throw Object.assign(
          new Error("Unexpected end of form at /tmp/snapotter-scratch/secret/scan.png"),
          { statusCode: 400 },
        );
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

    await routeHandler?.(request, reply);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toEqual({
      error: "Failed to parse multipart request",
      details: "Unexpected end of form at [internal]",
    });
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
  });

  it("cleans up a bounded upload when enqueueing fails", async () => {
    const originalLimit = env.MAX_UPLOAD_SIZE_MB;
    env.MAX_UPLOAD_SIZE_MB = 0;
    mocks.enqueueToolJob.mockRejectedValueOnce(new Error("Redis unavailable"));

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const filePart = { type: "file", filename: "scan.png", file: {} };
    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn() },
      parts: async function* () {
        yield filePart;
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

    let enqueueErr: unknown;
    try {
      enqueueErr = await routeHandler?.(request, reply).catch((e: unknown) => e);
    } finally {
      env.MAX_UPLOAD_SIZE_MB = originalLimit;
    }

    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0]?.[0]?.jobId as string;
    expect(mocks.receiveUpload).toHaveBeenCalledWith(filePart, enqueuedJobId, {
      maxBytes: 512 * 1024 * 1024,
    });
    expect(mocks.hasPersistedJobRow).toHaveBeenCalledWith(enqueuedJobId, request.log);
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
    expect(enqueueErr).toMatchObject({ statusCode: 503, code: "OCR_QUEUE_FAILED" });
    expect(reply.payload).toBeUndefined();
  });

  it("rethrows a 429 quota rejection from enqueueToolJob after deleting the upload when no jobs row was persisted (#2616)", async () => {
    const quotaErr = Object.assign(
      new Error("Too many concurrent AI jobs. Please wait for existing jobs to finish."),
      { statusCode: 429 },
    );
    const deleteErr = Object.assign(new Error("Access Denied"), { name: "AccessDenied" });
    mocks.enqueueToolJob.mockRejectedValueOnce(quotaErr);
    mocks.hasPersistedJobRow.mockResolvedValueOnce(false);
    mocks.deleteObject.mockRejectedValueOnce(deleteErr);

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const warn = vi.fn();
    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        yield {
          type: "field",
          fieldname: "clientJobId",
          value: "11111111-1111-4111-8111-111111111111",
        };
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

    await expect(routeHandler?.(request, reply)).rejects.toBe(quotaErr);
    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0]?.[0]?.jobId as string;
    expect(enqueuedJobId).not.toBe("11111111-1111-4111-8111-111111111111");
    expect(mocks.hasPersistedJobRow).toHaveBeenCalledWith(enqueuedJobId, request.log);
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
    expect(warn).toHaveBeenCalledWith(
      {
        err: deleteErr,
        jobId: enqueuedJobId,
        key: "uploads/ocr-job/scan.png",
      },
      "Failed to delete rejected upload",
    );
    expect(request.log.error).not.toHaveBeenCalled();
    expect(reply.payload).toBeUndefined();
  });

  it("keeps the uploaded image when enqueueToolJob fails after the durable jobs row was committed (#2616)", async () => {
    mocks.enqueueToolJob.mockRejectedValueOnce(new Error("Redis unavailable"));
    mocks.hasPersistedJobRow.mockResolvedValueOnce(true);

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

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

    const enqueueErr = await routeHandler?.(request, reply).catch((e: unknown) => e);
    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0]?.[0]?.jobId as string;
    expect(mocks.hasPersistedJobRow).toHaveBeenCalledWith(enqueuedJobId, request.log);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(enqueueErr).toMatchObject({ statusCode: 503, code: "OCR_QUEUE_FAILED" });
  });

  it("keeps the uploaded image when the client disconnected during enqueue after the durable jobs row was committed (#2616)", async () => {
    mocks.hasPersistedJobRow.mockResolvedValueOnce(true);

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const clientJobId = "11111111-1111-4111-8111-111111111111";
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: { destroyed: false, writableEnded: false, once: vi.fn(), removeListener: vi.fn() },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };
    mocks.enqueueToolJob.mockImplementationOnce(async () => {
      reply.raw.destroyed = true;
      throw new Error("Redis unavailable");
    });

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      raw: { socket: { destroyed: false } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        yield { type: "field", fieldname: "clientJobId", value: clientJobId };
      },
    };

    await routeHandler?.(request, reply);

    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0]?.[0]?.jobId as string;
    expect(enqueuedJobId).not.toBe(clientJobId);
    expect(mocks.hasPersistedJobRow).toHaveBeenCalledWith(enqueuedJobId, request.log);
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(mocks.cancelSingleJobGuarded).toHaveBeenCalledWith({
      jobId: clientJobId,
      expectedArtifactJobId: enqueuedJobId,
    });
    expect(reply.payload).toBeUndefined();
  });

  it("discards the uploaded image and settles the alias when the client disconnected during enqueue before the durable jobs row was committed (#2616)", async () => {
    mocks.hasPersistedJobRow.mockResolvedValueOnce(false);

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const clientJobId = "11111111-1111-4111-8111-111111111111";
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: { destroyed: false, writableEnded: false, once: vi.fn(), removeListener: vi.fn() },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };
    mocks.enqueueToolJob.mockImplementationOnce(async () => {
      reply.raw.destroyed = true;
      throw Object.assign(new Error("Too many concurrent AI jobs"), { statusCode: 429 });
    });

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      raw: { socket: { destroyed: false } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        yield { type: "field", fieldname: "clientJobId", value: clientJobId };
      },
    };

    await routeHandler?.(request, reply);

    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0]?.[0]?.jobId as string;
    expect(mocks.hasPersistedJobRow).toHaveBeenCalledWith(enqueuedJobId, request.log);
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
    expect(mocks.cancelSingleJobGuarded).toHaveBeenCalledWith({
      jobId: clientJobId,
      expectedArtifactJobId: enqueuedJobId,
    });
    expect(reply.payload).toBeUndefined();
  });

  it("deletes the uploaded image and logs a warning if deleteObject rejects when insertToolJobAlias throws (#2616)", async () => {
    const aliasFault = new Error("DB alias insert failed");
    const deleteErr = Object.assign(new Error("Access Denied"), { name: "AccessDenied" });
    mocks.insertToolJobAlias.mockRejectedValueOnce(aliasFault);
    mocks.deleteObject.mockRejectedValueOnce(deleteErr);

    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const warn = vi.fn();
    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield {
          type: "field",
          fieldname: "clientJobId",
          value: "11111111-1111-4111-8111-111111111111",
        };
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

    await expect(routeHandler?.(request, reply)).rejects.toBe(aliasFault);
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      {
        err: deleteErr,
        jobId: expect.any(String),
        key: "uploads/ocr-job/scan.png",
      },
      "Failed to delete rejected upload",
    );
  });

  it("discards the upload, settles the alias, and skips enqueueing when the client disconnected before enqueue (#2238)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    const clientJobId = "11111111-1111-4111-8111-111111111111";
    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      raw: { socket: { destroyed: true } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        yield { type: "field", fieldname: "clientJobId", value: clientJobId };
      },
    };
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: { destroyed: true, writableEnded: false, once: vi.fn(), removeListener: vi.fn() },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };

    await routeHandler?.(request, reply);

    expect(mocks.insertToolJobAlias).toHaveBeenCalledTimes(1);
    const stampedJobId = mocks.insertToolJobAlias.mock.calls[0][0].jobId as string;
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
    expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
    expect(mocks.cancelSingleJobGuarded).toHaveBeenCalledWith({
      jobId: clientJobId,
      expectedArtifactJobId: stampedJobId,
    });
    expect(reply.payload).toBeUndefined();
  });

  it("cancels the enqueued job when the client disconnects during enqueue (#2238)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    let closeListener: (() => void) | undefined;
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: {
        destroyed: false,
        writableEnded: false,
        once: vi.fn((event: string, cb: () => void) => {
          if (event === "close") closeListener = cb;
        }),
        removeListener: vi.fn(),
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };
    mocks.enqueueToolJob.mockImplementationOnce(async () => {
      reply.raw.destroyed = true;
      closeListener?.();
    });

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      raw: { socket: { destroyed: false } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
      },
    };

    await routeHandler?.(request, reply);

    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0][0].jobId as string;
    expect(mocks.requestCancel).toHaveBeenCalledWith(enqueuedJobId);
  });

  it("cancels the enqueued job when the response socket closes after enqueue before writableEnded (#2238)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    let closeListener: (() => void) | undefined;
    let finishListener: (() => void) | undefined;
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: {
        destroyed: false,
        writableEnded: false,
        once: vi.fn((event: string, cb: () => void) => {
          if (event === "close") closeListener = cb;
          if (event === "finish") finishListener = cb;
        }),
        removeListener: vi.fn(),
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      raw: { socket: { destroyed: false } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
      },
    };

    await routeHandler?.(request, reply);
    expect(mocks.requestCancel).not.toHaveBeenCalled();
    expect(finishListener).toBeTypeOf("function");

    // Socket closes before the 202 response finished flushing.
    closeListener?.();
    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
    const enqueuedJobId = mocks.enqueueToolJob.mock.calls[0][0].jobId as string;
    expect(mocks.requestCancel).toHaveBeenCalledTimes(1);
    expect(mocks.requestCancel).toHaveBeenCalledWith(enqueuedJobId);
  });

  it("does not cancel the enqueued job when the socket closes after the 202 response finished (#2238)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    let closeListener: (() => void) | undefined;
    let finishListener: (() => void) | undefined;
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: {
        destroyed: false,
        writableEnded: false,
        once: vi.fn((event: string, cb: () => void) => {
          if (event === "close") closeListener = cb;
          if (event === "finish") finishListener = cb;
        }),
        removeListener: vi.fn(),
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };

    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      raw: { socket: { destroyed: false } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
      },
    };

    await routeHandler?.(request, reply);
    reply.raw.writableEnded = true;
    finishListener?.();
    expect(reply.raw.removeListener).toHaveBeenCalledWith("close", closeListener);
    closeListener?.();
    expect(mocks.requestCancel).not.toHaveBeenCalled();
  });

  it("still settles the alias and logs warn when deleteObject or requestCancel rejects on disconnect (#2238)", async () => {
    let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
    registerOcr({
      post: vi.fn((_path, handler) => {
        routeHandler = handler;
      }),
    } as never);

    mocks.deleteObject.mockRejectedValueOnce(new Error("storage fault"));
    const clientJobId = "11111111-1111-4111-8111-111111111111";
    const warn = vi.fn();
    const request = {
      headers: {},
      log: { error: vi.fn(), info: vi.fn(), warn },
      raw: { socket: { destroyed: true } },
      parts: async function* () {
        yield { type: "file", filename: "scan.png", file: {} };
        yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        yield { type: "field", fieldname: "clientJobId", value: clientJobId };
      },
    };
    const reply = {
      statusCode: 200,
      payload: undefined as unknown,
      raw: { destroyed: true, writableEnded: false, once: vi.fn(), removeListener: vi.fn() },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };

    await routeHandler?.(request, reply);

    expect(mocks.cancelSingleJobGuarded).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ key: "uploads/ocr-job/scan.png" }),
      "Failed to delete abandoned upload",
    );
  });

  describe("OCR route rollback delete logging (#2837)", () => {
    it.each([
      [
        "multipart parse error after upload",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "file", filename: "second.png", file: {} };
        },
        undefined,
        400,
        {
          error: "Failed to parse multipart request",
          details: "Only one image file may be uploaded",
        },
      ],
      [
        "invalid clientJobId",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: "../bad" };
        },
        undefined,
        400,
        { error: INVALID_CLIENT_JOB_ID_ERROR },
      ],
      [
        "invalid saveMode",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "saveMode", value: "invalid" };
        },
        undefined,
        400,
        { error: INVALID_SAVE_MODE_ERROR },
      ],
      [
        "schema-invalid settings",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "settings", value: '{"quality":"ultra"}' };
        },
        undefined,
        400,
        { error: "Invalid settings" },
      ],
      [
        "malformed JSON settings",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "settings", value: "{bad-json" };
        },
        undefined,
        400,
        { error: "Settings must be valid JSON" },
      ],
      [
        "unavailable OCR runtime capability",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "settings", value: '{"quality":"best"}' };
        },
        () => {
          mocks.getOcrRuntimeCapability.mockReturnValue({
            available: false,
            qualities: [],
            providers: [],
          });
        },
        409,
        { error: "Feature not installed" },
      ],
      [
        "enqueue failure",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        },
        () => {
          mocks.enqueueToolJob.mockRejectedValueOnce(new Error("Redis unavailable"));
        },
        503,
        { code: "OCR_QUEUE_FAILED" },
      ],
    ])(
      "logs a warning with { err, jobId, key } and keeps the primary %s response when deleteObject rejects",
      async (_label, parts, setupFault, expectedStatus, expectedPayload) => {
        let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
        registerOcr({
          post: vi.fn((_path, handler) => {
            routeHandler = handler;
          }),
        } as never);

        const deleteErr = Object.assign(new Error("Access Denied"), { name: "AccessDenied" });
        mocks.deleteObject.mockRejectedValueOnce(deleteErr);
        setupFault?.();

        const warn = vi.fn();
        const request = {
          headers: {},
          log: { error: vi.fn(), info: vi.fn(), warn },
          parts,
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

        const outcome = await routeHandler?.(request, reply).catch((e: unknown) => e);

        // The enqueue failure is thrown to the global handler; the rest reply.
        if (outcome instanceof Error) {
          expect(outcome).toMatchObject({
            statusCode: expectedStatus,
            ...expectedPayload,
          });
          expect(reply.payload).toBeUndefined();
        } else {
          expect(reply.statusCode).toBe(expectedStatus);
          expect(reply.payload).toMatchObject(expectedPayload);
        }
        expect(mocks.deleteObject).toHaveBeenCalledWith("uploads/ocr-job/scan.png");
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
          {
            err: deleteErr,
            jobId: expect.any(String),
            key: "uploads/ocr-job/scan.png",
          },
          "Failed to delete rejected upload",
        );
      },
    );
  });

  describe("OCR pre-stamped alias settlement on pre-enqueue rejection (#2617)", () => {
    const clientJobId = "22222222-2222-4222-8222-222222222222";

    it.each([
      [
        "invalid saveMode",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "saveMode", value: "invalid" };
        },
        undefined,
        400,
      ],
      [
        "missing file",
        async function* () {
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
        },
        undefined,
        400,
      ],
      [
        "schema-invalid settings",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "settings", value: '{"quality":"ultra"}' };
        },
        undefined,
        400,
      ],
      [
        "malformed JSON settings",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "settings", value: "{bad-json" };
        },
        undefined,
        400,
      ],
      [
        "unavailable OCR runtime capability",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "settings", value: '{"quality":"best"}' };
        },
        () => {
          mocks.getOcrRuntimeCapability.mockReturnValue({
            available: false,
            qualities: [],
            providers: [],
          });
        },
        409,
      ],
      [
        "enqueue failure without persisted jobs row",
        async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        },
        () => {
          mocks.hasPersistedJobRow.mockResolvedValueOnce(false);
          mocks.enqueueToolJob.mockRejectedValueOnce(new Error("Redis unavailable"));
        },
        503,
      ],
    ])(
      "settles the pre-stamped alias via cancelSingleJobGuarded on %s",
      async (_label, parts, setupFault, expectedStatus) => {
        let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
        registerOcr({
          post: vi.fn((_path, handler) => {
            routeHandler = handler;
          }),
        } as never);
        setupFault?.();

        const request = {
          headers: {},
          log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
          parts,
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

        const outcome = await routeHandler?.(request, reply).catch((e: unknown) => e);

        // The enqueue failure is thrown to the global handler; the rest reply.
        if (outcome instanceof Error) {
          expect(outcome).toMatchObject({
            statusCode: expectedStatus,
            code: "OCR_QUEUE_FAILED",
          });
        } else {
          expect(reply.statusCode).toBe(expectedStatus);
        }
        expect(mocks.insertToolJobAlias).toHaveBeenCalledTimes(1);
        const stampedJobId = mocks.insertToolJobAlias.mock.calls[0][0].jobId as string;
        expect(mocks.cancelSingleJobGuarded).toHaveBeenCalledWith({
          jobId: clientJobId,
          expectedArtifactJobId: stampedJobId,
        });
      },
    );

    it("settles the pre-stamped alias when enqueueToolJob throws 429 before persisting a jobs row, and keeps it when the jobs row was persisted", async () => {
      let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
      registerOcr({
        post: vi.fn((_path, handler) => {
          routeHandler = handler;
        }),
      } as never);

      // 1. 429 quota error before persisting jobs row -> settle alias
      const quotaErr = Object.assign(new Error("Too many concurrent AI jobs"), { statusCode: 429 });
      mocks.enqueueToolJob.mockRejectedValueOnce(quotaErr);
      mocks.hasPersistedJobRow.mockResolvedValueOnce(false);
      const req1 = {
        headers: {},
        log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
        parts: async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        },
      };
      const reply1 = {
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
      await expect(routeHandler?.(req1, reply1)).rejects.toBe(quotaErr);
      const stampedJobId = mocks.insertToolJobAlias.mock.calls[0][0].jobId as string;
      expect(mocks.cancelSingleJobGuarded).toHaveBeenCalledWith({
        jobId: clientJobId,
        expectedArtifactJobId: stampedJobId,
      });

      // 2. Enqueue error after persisting jobs row -> keep alias
      mocks.cancelSingleJobGuarded.mockClear();
      mocks.enqueueToolJob.mockRejectedValueOnce(new Error("Redis unavailable"));
      mocks.hasPersistedJobRow.mockResolvedValueOnce(true);
      const req2 = {
        headers: {},
        log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
        parts: async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "settings", value: '{"quality":"fast"}' };
        },
      };
      const reply2 = {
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
      const enqueueErr = await routeHandler?.(req2, reply2).catch((e: unknown) => e);
      expect(enqueueErr).toMatchObject({ statusCode: 503, code: "OCR_QUEUE_FAILED" });
      expect(mocks.cancelSingleJobGuarded).not.toHaveBeenCalled();
    });

    it("does not call cancelSingleJobGuarded when insertToolJobAlias returned false on a reused id or when clientJobId is invalid", async () => {
      let routeHandler: ((request: unknown, reply: unknown) => Promise<unknown>) | undefined;
      registerOcr({
        post: vi.fn((_path, handler) => {
          routeHandler = handler;
        }),
      } as never);
      mocks.insertToolJobAlias.mockResolvedValueOnce(false);

      const request = {
        headers: {},
        log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
        parts: async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: clientJobId };
          yield { type: "field", fieldname: "saveMode", value: "invalid" };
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

      await routeHandler?.(request, reply);
      expect(reply.statusCode).toBe(400);
      expect(mocks.cancelSingleJobGuarded).not.toHaveBeenCalled();

      const badIdRequest = {
        headers: {},
        log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
        parts: async function* () {
          yield { type: "file", filename: "scan.png", file: {} };
          yield { type: "field", fieldname: "clientJobId", value: "../bad" };
        },
      };
      const badIdReply = {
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

      await routeHandler?.(badIdRequest, badIdReply);
      expect(badIdReply.statusCode).toBe(400);
      expect(mocks.cancelSingleJobGuarded).not.toHaveBeenCalled();
    });
  });
});

describe("OCR AI job handler resource controls", () => {
  it.each([
    ["balanced", false],
    ["best", true],
  ] as const)("defaults %s enhancement consistently with the UI", async (quality, enhance) => {
    const data = job();
    data.settings = { quality, language: "en" };
    mocks.extractText.mockResolvedValueOnce({
      text: "SnapOtter",
      engine: "rapidocr-onnx",
      requestedQuality: quality,
      actualQuality: quality,
      device: "cpu",
      provider: "CPUExecutionProvider",
      degraded: false,
      warnings: [],
    });

    await runAiToolJob(data, INPUT, {
      scratchDir: "/tmp/ocr-job",
      signal: new AbortController().signal,
      report: vi.fn(),
    });

    expect(mocks.extractText).toHaveBeenCalledWith(
      NORMALIZED,
      "/tmp/ocr-job",
      expect.objectContaining({ quality, enhance }),
      expect.any(Function),
    );
  });

  it("normalizes inside the worker with the OCR pixel cap and job signal", async () => {
    const controller = new AbortController();
    const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;
    const ctx: ToolProcessCtx = {
      scratchDir: "/tmp/ocr-job",
      signal: controller.signal,
      report: vi.fn(),
      log,
    };
    mocks.extractText.mockImplementationOnce(async (_input, _scratch, _options, report) => {
      report(0, "starting");
      report(50, "recognizing");
      report(100, "complete");
      return {
        text: "SnapOtter",
        engine: "tesseract",
        requestedQuality: "fast",
        actualQuality: "fast",
        device: "cpu",
        provider: "tesseract",
        degraded: false,
        warnings: [],
      };
    });

    const result = await runAiToolJob(job(), INPUT, ctx);

    expect(mocks.prepare).toHaveBeenCalledWith(INPUT, "scan.heic", {
      scratchDir: "/tmp/ocr-job",
      maxDimension: 40_000,
      maxPixels: 40_000_000,
      signal: controller.signal,
      // worker image prep warn must join to the BullMQ job (#1621)
      log,
    });
    expect(mocks.extractText).toHaveBeenCalledWith(
      NORMALIZED,
      "/tmp/ocr-job",
      expect.objectContaining({
        quality: "fast",
        language: "en",
        enhance: true,
        signal: controller.signal,
      }),
      expect.any(Function),
    );
    expect(result).toMatchObject({
      filename: "scan_ocr.txt",
      contentType: "text/plain",
      resultPayload: { text: "SnapOtter", actualQuality: "fast" },
    });
    expect(vi.mocked(ctx.report).mock.calls.map(([percent]) => percent)).toEqual([
      2, 10, 10, 55, 100,
    ]);
  });

  // An image with no text is valid input: the job succeeds and the warning
  // explains the empty artifact, as blur-faces does for no faces (#4923).
  it.each(["", " \n\t"])("succeeds with a no-text warning when OCR finds %j", async (text) => {
    mocks.extractText.mockResolvedValueOnce({
      text,
      engine: "tesseract",
      requestedQuality: "fast",
      actualQuality: "fast",
      device: "cpu",
      provider: "tesseract",
      degraded: false,
      warnings: [],
    });

    const result = await runAiToolJob(job(), INPUT, {
      scratchDir: "/tmp/ocr-job",
      signal: new AbortController().signal,
      report: vi.fn(),
    });

    expect(result.resultPayload).toMatchObject({ warning: NO_TEXT_DETECTED_WARNING });
  });

  it("carries no warning when OCR finds text", async () => {
    const result = await runAiToolJob(job(), INPUT, {
      scratchDir: "/tmp/ocr-job",
      signal: new AbortController().signal,
      report: vi.fn(),
    });

    expect(result.resultPayload).not.toHaveProperty("warning");
  });

  it("does not start image preparation for an already-canceled job", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      runAiToolJob(job(), INPUT, {
        scratchDir: "/tmp/ocr-job",
        signal: controller.signal,
        report: vi.fn(),
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.extractText).not.toHaveBeenCalled();
  });
});

// The job deadline follows the accurate runtime's page-based budget only if the
// handler hands the worker's extendDeadline to extractPdfText (#4719).
describe("OCR PDF worker: the job deadline follows the runtime budget", () => {
  it("passes ctx.extendDeadline to extractPdfText as onTimeBudget", async () => {
    mocks.getOcrRuntimeCapability.mockReturnValue({
      available: true,
      qualities: ["fast", "balanced", "best"],
      providers: ["CPUExecutionProvider"],
    });
    mocks.extractPdfText.mockResolvedValueOnce({
      text: "ok",
      pages: 3,
      engine: "rapidocr-onnx",
      requestedQuality: "best",
      actualQuality: "best",
      degraded: false,
      warnings: [],
    });
    const extendDeadline = vi.fn();
    const data = { ...job(), toolId: "ocr-pdf", settings: { quality: "best", language: "en" } };
    const pdf = join(__dirname, "../../fixtures/document/valid/test-3page.pdf");

    await runAiPathToolJob(
      data,
      { path: pdf, size: statSync(pdf).size },
      {
        scratchDir: "/tmp/ocr-job",
        signal: new AbortController().signal,
        report: vi.fn(),
        extendDeadline,
      },
    );

    expect(mocks.extractPdfText).toHaveBeenCalledWith(
      pdf,
      expect.objectContaining({ onTimeBudget: extendDeadline }),
      expect.any(Function),
    );
  });

  it("passes the configured MAX_OCR_PDF_PAGES cap to extractPdfText", async () => {
    mocks.extractPdfText.mockResolvedValueOnce({
      text: "ok",
      pages: 1,
      engine: "tesseract",
      requestedQuality: "fast",
      actualQuality: "fast",
      degraded: false,
      warnings: [],
    });
    const originalCap = env.MAX_OCR_PDF_PAGES;
    env.MAX_OCR_PDF_PAGES = 7;
    try {
      const data = {
        ...job(),
        toolId: "ocr-pdf",
        filename: "test-3page.pdf",
        settings: { quality: "fast", language: "en" },
      };
      const pdf = join(__dirname, "../../fixtures/document/valid/test-3page.pdf");

      await runAiPathToolJob(
        data,
        { path: pdf, size: statSync(pdf).size },
        {
          scratchDir: "/tmp/ocr-job",
          signal: new AbortController().signal,
          report: vi.fn(),
          extendDeadline: vi.fn(),
        },
      );

      expect(mocks.extractPdfText).toHaveBeenCalledWith(
        pdf,
        expect.objectContaining({ maxPages: 7 }),
        expect.any(Function),
      );
    } finally {
      env.MAX_OCR_PDF_PAGES = originalCap;
    }
  });
});

// The searchable-PDF mode reuses Fast OCR's per-page rasters and adds an
// invisible text layer; the worker stitches those page PDFs into one artifact.
describe("OCR PDF worker: searchable PDF output", () => {
  const capCtx = (scratchDir: string) => ({
    scratchDir,
    signal: new AbortController().signal,
    report: vi.fn(),
    extendDeadline: vi.fn(),
  });

  it("stitches the per-page PDFs into one searchable artifact", async () => {
    const scratchDir = scratch();
    const pages = [
      { page: 1, path: join(scratchDir, "ocr-page-1.pdf") },
      { page: 2, path: join(scratchDir, "ocr-page-2.pdf") },
    ];
    mocks.extractPdfText.mockResolvedValueOnce({
      text: "--- Page 1 ---\n\nok",
      pages: 2,
      pdfPages: pages,
      engine: "tesseract",
      requestedQuality: "fast",
      actualQuality: "fast",
      device: "cpu",
      degraded: false,
      warnings: [],
    });
    mocks.assembleSearchablePdf.mockImplementationOnce(async (_pages, outPath) => {
      writeFileSync(outPath, "%PDF-1.4 searchable");
    });
    const data = {
      ...job(),
      toolId: "ocr-pdf",
      filename: "test-3page.pdf",
      settings: { quality: "fast", language: "en", outputFormat: "pdf" },
    };
    const pdf = join(__dirname, "../../fixtures/document/valid/test-3page.pdf");

    const result = await runAiPathToolJob(
      data,
      { path: pdf, size: statSync(pdf).size },
      capCtx(scratchDir),
    );

    expect(result).toMatchObject({
      filename: "test-3page_ocr.pdf",
      contentType: "application/pdf",
      resultPayload: { outputFormat: "pdf", pages: 2 },
    });
    expect(result.buffer.toString()).toBe("%PDF-1.4 searchable");
    expect(mocks.extractPdfText).toHaveBeenCalledWith(
      pdf,
      expect.objectContaining({ outputFormat: "pdf", pdfOutputDir: scratchDir, quality: "fast" }),
      expect.any(Function),
    );
    expect(mocks.assembleSearchablePdf).toHaveBeenCalledWith(
      pages,
      join(scratchDir, "ocr-searchable.pdf"),
      { signal: expect.anything() },
    );
  });

  it("keeps the plain-text default and never assembles a PDF", async () => {
    const scratchDir = scratch();
    mocks.extractPdfText.mockResolvedValueOnce({
      text: "--- Page 1 ---\n\nok",
      pages: 1,
      engine: "tesseract",
      requestedQuality: "fast",
      actualQuality: "fast",
      device: "cpu",
      degraded: false,
      warnings: [],
    });
    const data = {
      ...job(),
      toolId: "ocr-pdf",
      filename: "test-3page.pdf",
      settings: { quality: "fast", language: "en" },
    };
    const pdf = join(__dirname, "../../fixtures/document/valid/test-3page.pdf");

    const result = await runAiPathToolJob(
      data,
      { path: pdf, size: statSync(pdf).size },
      capCtx(scratchDir),
    );

    expect(result).toMatchObject({
      filename: "test-3page_ocr.txt",
      contentType: "text/plain",
      resultPayload: { outputFormat: "text" },
    });
    expect(mocks.extractPdfText).toHaveBeenCalledWith(
      pdf,
      expect.objectContaining({ outputFormat: "text", pdfOutputDir: undefined }),
      expect.any(Function),
    );
    expect(mocks.assembleSearchablePdf).not.toHaveBeenCalled();
  });

  it("runs the accurate tier and stitches its page PDFs", async () => {
    const scratchDir = scratch();
    const pages = [
      { page: 1, path: join(scratchDir, "ocr-page-1.pdf") },
      { page: 2, path: join(scratchDir, "ocr-page-2.pdf") },
    ];
    mocks.extractPdfText.mockResolvedValueOnce({
      text: "--- Page 1 ---\n\nok",
      pages: 2,
      pdfPages: pages,
      engine: "rapidocr-onnx",
      requestedQuality: "balanced",
      actualQuality: "balanced",
      device: "cpu",
      degraded: false,
      warnings: [],
    });
    mocks.assembleSearchablePdf.mockImplementationOnce(async (_pages, outPath) => {
      writeFileSync(outPath, "%PDF-1.4 accurate");
    });
    const data = {
      ...job(),
      toolId: "ocr-pdf",
      filename: "test-3page.pdf",
      settings: { quality: "balanced", language: "en", outputFormat: "pdf" },
    };
    const pdf = join(__dirname, "../../fixtures/document/valid/test-3page.pdf");

    const result = await runAiPathToolJob(
      data,
      { path: pdf, size: statSync(pdf).size },
      capCtx(scratchDir),
    );

    expect(result).toMatchObject({
      filename: "test-3page_ocr.pdf",
      contentType: "application/pdf",
      resultPayload: { outputFormat: "pdf", pages: 2, actualQuality: "balanced" },
    });
    expect(mocks.extractPdfText).toHaveBeenCalledWith(
      pdf,
      expect.objectContaining({
        outputFormat: "pdf",
        pdfOutputDir: scratchDir,
        quality: "balanced",
      }),
      expect.any(Function),
    );
    expect(mocks.assembleSearchablePdf).toHaveBeenCalledWith(
      pages,
      join(scratchDir, "ocr-searchable.pdf"),
      { signal: expect.anything() },
    );
  });

  it("refuses an accurate searchable PDF when the installed pack predates the text layer", async () => {
    mocks.getOcrRuntimeCapability.mockReturnValue({
      available: true,
      qualities: ["balanced", "best"],
      providers: ["CPUExecutionProvider"],
      installedLanguages: [],
      searchablePdf: false,
    });
    const data = {
      ...job(),
      toolId: "ocr-pdf",
      filename: "test-3page.pdf",
      settings: { quality: "balanced", language: "en", outputFormat: "pdf" },
    };
    const pdf = join(__dirname, "../../fixtures/document/valid/test-3page.pdf");

    await expect(
      runAiPathToolJob(data, { path: pdf, size: statSync(pdf).size }, capCtx(scratch())),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "FEATURE_INCOMPATIBLE",
      message: expect.stringContaining("Update it in Settings > AI Features"),
    });
    expect(mocks.extractPdfText).not.toHaveBeenCalled();
  });
});

// The accurate OCR runtime can disappear between the upload (which checked it)
// and the worker (which checks again). That is the operator's install, not the
// caller's file: a 503 with a code, so the route and a batch answer it as such
// instead of a 422 that blames the upload (#2181).
describe("OCR worker: the runtime vanished after the upload", () => {
  const ctx = () => ({
    scratchDir: "/tmp/ocr-job",
    signal: new AbortController().signal,
    report: vi.fn(),
  });

  beforeEach(() => {
    mocks.getOcrRuntimeCapability.mockReturnValue({
      available: false,
      status: "missing",
      reason: "descriptor-missing",
      qualities: [],
      providers: [],
    });
  });

  it("answers an image OCR for an accurate tier as OCR_RUNTIME_UNAVAILABLE (503)", async () => {
    const data = job();
    data.settings = { quality: "best", language: "en" };

    await expect(runAiToolJob(data, INPUT, ctx())).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 503,
      code: "OCR_RUNTIME_UNAVAILABLE",
      message: "OCR best runtime is unavailable (descriptor-missing)",
      details: "Install the Accurate OCR pack in Settings > AI Features, then run it again.",
    });
    expect(mocks.extractText).not.toHaveBeenCalled();
  });

  it("answers a PDF OCR for an accurate tier as OCR_RUNTIME_UNAVAILABLE (503)", async () => {
    const data = { ...job(), toolId: "ocr-pdf", settings: { quality: "balanced", language: "en" } };

    await expect(
      runAiPathToolJob(data, { path: "/tmp/in.pdf", size: 10 }, ctx()),
    ).rejects.toMatchObject({
      name: "InputValidationError",
      statusCode: 503,
      code: "OCR_RUNTIME_UNAVAILABLE",
      message: "OCR balanced runtime is unavailable (descriptor-missing)",
    });
    expect(mocks.extractPdfText).not.toHaveBeenCalled();
  });

  it("keeps the artifact mismatch reason after a container upgrade", async () => {
    mocks.getOcrRuntimeCapability.mockReturnValue({
      available: false,
      status: "incompatible",
      reason: "artifact-incompatible",
      qualities: [],
      providers: [],
    });
    const data = job();
    data.settings = { quality: "best", language: "en" };

    await expect(runAiToolJob(data, INPUT, ctx())).rejects.toMatchObject({
      code: "OCR_RUNTIME_UNAVAILABLE",
      message: "OCR best runtime is unavailable (artifact-incompatible)",
      details:
        "Update the Accurate OCR pack in Settings > AI Features so it matches this server version, then run it again.",
    });
  });

  it("keeps the Fast tier running, it needs no accurate runtime", async () => {
    mocks.extractText.mockResolvedValueOnce({
      text: "ok",
      engine: "tesseract",
      requestedQuality: "fast",
      actualQuality: "fast",
      device: "cpu",
      provider: "tesseract",
      degraded: false,
      warnings: [],
    });

    await expect(runAiToolJob(job(), INPUT, ctx())).resolves.toMatchObject({
      filename: "scan_ocr.txt",
    });
  });

  describe("with a remote AI worker that stopped answering (#6425)", () => {
    /** A loopback port nothing listens on, so the probe is refused at once. */
    async function closedPort(): Promise<number> {
      const server = createServer();
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      await new Promise<void>((done) => server.close(() => done()));
      return port;
    }

    beforeEach(async () => {
      resetRemoteAiStateForTests();
      vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${await closedPort()}`);
      vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      resetRemoteAiStateForTests();
    });

    const outage = {
      name: "InputValidationError",
      statusCode: 503,
      code: "ai-remote-unreachable",
      message: "Remote AI worker is unreachable, and Accurate OCR is not installed locally.",
      details:
        "The remote AI worker is unreachable and Accurate OCR is not installed on this server. Check the worker, AI_REMOTE_URL and AI_REMOTE_TOKEN, then run it again.",
    };

    it("answers an image OCR with the worker outage, not a missing pack", async () => {
      const data = job();
      data.settings = { quality: "best", language: "en" };

      await expect(runAiToolJob(data, INPUT, ctx())).rejects.toMatchObject(outage);
      expect(mocks.extractText).not.toHaveBeenCalled();
    });

    it("answers a PDF OCR with the worker outage, not a missing pack", async () => {
      const data = {
        ...job(),
        toolId: "ocr-pdf",
        settings: { quality: "balanced", language: "en" },
      };

      await expect(
        runAiPathToolJob(data, { path: "/tmp/in.pdf", size: 10 }, ctx()),
      ).rejects.toMatchObject(outage);
      expect(mocks.extractPdfText).not.toHaveBeenCalled();
    });
  });
});
