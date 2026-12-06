/**
 * content-aware-resize runs through createToolRoute (#4338): its executionHint
 * is "long", so the factory answers 202 with a job id and the seam carving runs
 * on the queue with cancel and SSE progress. These tests pin that wiring and
 * the process fn the worker, pipelines and batch all call.
 */

import {
  isSafeMessageError,
  isToolInputError,
  resolveContentAwareTarget,
  SafeError,
  ToolInputError,
} from "@snapotter/shared";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { failureStatus } from "../../../apps/api/src/jobs/worker-shared.js";

// Spy on the shared resolver without changing its behaviour, so the preValidate
// wiring can be checked against the operator's env settings (#4365).
vi.mock("@snapotter/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/shared")>();
  return {
    ...actual,
    resolveContentAwareTarget: vi.fn(actual.resolveContentAwareTarget),
  };
});

const seamCarve = vi.fn();
const prepareRouteImage = vi.hoisted(() => vi.fn());

vi.mock("@snapotter/ai", () => ({
  seamCarve: (...args: unknown[]) => seamCarve(...args),
}));

vi.mock("../../../apps/api/src/lib/image-input-prep.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/image-input-prep.js")>();
  return {
    ...actual,
    prepareRouteImage: (...args: Parameters<typeof actual.prepareRouteImage>) =>
      prepareRouteImage(...args),
  };
});

const createToolRouteSpy = vi.hoisted(() => vi.fn());

vi.mock("../../../apps/api/src/routes/tool-factory.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/routes/tool-factory.js")>();
  return {
    ...actual,
    createToolRoute: (...args: Parameters<typeof actual.createToolRoute>) => {
      createToolRouteSpy(...args);
      return actual.createToolRoute(...args);
    },
  };
});

import { env } from "../../../apps/api/src/config.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerContentAwareResize } from "../../../apps/api/src/routes/tools/content-aware-resize.js";

const onePxPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const post = vi.fn();

function toolConfig() {
  const config = getToolConfig("content-aware-resize");
  if (!config) throw new Error("content-aware-resize missing from toolRegistry");
  return config;
}

function processFn() {
  return toolConfig().process;
}

async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#336699" } })
    .png()
    .toBuffer();
}

beforeAll(() => {
  registerContentAwareResize({ post } as unknown as FastifyInstance);
});

beforeEach(() => {
  seamCarve.mockReset();
  prepareRouteImage.mockReset();
  vi.mocked(resolveContentAwareTarget).mockClear();
  prepareRouteImage.mockImplementation(async (buffer: Buffer, filename: string) => ({
    buffer,
    filename,
    isSvg: false,
  }));
});

describe("content-aware-resize route", () => {
  it("registers through createToolRoute so requests go on the queue (#4338)", () => {
    expect(createToolRouteSpy).toHaveBeenCalledTimes(1);
    expect(createToolRouteSpy.mock.calls[0]?.[1]).toMatchObject({
      toolId: "content-aware-resize",
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe("/api/v1/tools/image/content-aware-resize");
  });

  it("keeps width and height in the result JSON and forwards the cancel signal (#4338)", async () => {
    seamCarve.mockResolvedValueOnce({ buffer: Buffer.from("png"), width: 7, height: 5 });
    const controller = new AbortController();

    const result = await processFn()(onePxPng, { width: 1 }, "photo.jpg", {
      signal: controller.signal,
      scratchDir: "/tmp",
      report: () => {},
    });

    expect(result).toMatchObject({
      filename: "photo_seam.png",
      contentType: "image/png",
      resultPayload: { width: 7, height: 5 },
    });
    expect(seamCarve.mock.calls[0]?.[2]).toMatchObject({
      signal: controller.signal,
      maxPixels: env.CONTENT_AWARE_MAX_PIXELS,
      timeoutPerMegapixelS: env.CONTENT_AWARE_TIMEOUT_S_PER_MP,
    });
  });

  it("passes the operator cap into the decoded-image preValidate (#4365)", async () => {
    const buffer = await png(2, 2);
    const preValidate = toolConfig().preValidate;
    if (!preValidate) throw new Error("content-aware-resize has no preValidate");

    await preValidate({
      inputs: [{ filename: "in.png", buffer }],
      settings: {
        width: 1,
        protectFaces: false,
        blurRadius: 4,
        sobelThreshold: 2,
        square: false,
      },
    });

    expect(vi.mocked(resolveContentAwareTarget)).toHaveBeenLastCalledWith(
      2,
      2,
      expect.objectContaining({ width: 1 }),
      { maxPixels: env.CONTENT_AWARE_MAX_PIXELS },
    );
  });

  it("forwards the worker log into image preparation so autoOrient warns carry the job binding (#1621)", async () => {
    seamCarve.mockResolvedValueOnce({ buffer: Buffer.from("png"), width: 1, height: 1 });
    const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;

    await processFn()(onePxPng, { width: 1 }, "photo.png", {
      signal: new AbortController().signal,
      scratchDir: "/tmp",
      report: () => {},
      log,
    });

    expect(prepareRouteImage).toHaveBeenCalledWith(
      onePxPng,
      "photo.png",
      "png",
      expect.objectContaining({ log }),
    );
  });

  it("passes a cancel abort through untouched so the worker settles it as canceled", async () => {
    const abort = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    seamCarve.mockRejectedValueOnce(abort);
    await expect(processFn()(onePxPng, { width: 1 }, "a.png")).rejects.toBe(abort);
  });

  it("preserves operational SafeError timeout message in the process fn (#2997)", async () => {
    const timeoutErr = new SafeError(
      "Content-aware resize timed out after 120s on this 0.5 MP image. Raise CONTENT_AWARE_TIMEOUT_S_PER_MP for a longer budget, or use a smaller image.",
      { kind: "operational", code: "PROCESSING_TIMEOUT", statusCode: 422 },
    );
    seamCarve.mockRejectedValueOnce(timeoutErr);
    await expect(processFn()(onePxPng, { width: 1 }, "a.png")).rejects.toBe(timeoutErr);
  });

  it("passes ToolInputError from seamCarve through the process fn (#2997)", async () => {
    const inputErr = new ToolInputError(
      "Content-aware resize can enlarge each side by at most 2x (requested 8192 x 150 from 200 x 150)",
    );
    seamCarve.mockRejectedValueOnce(inputErr);
    await expect(processFn()(onePxPng, { width: 8192 }, "a.png")).rejects.toBe(inputErr);
  });

  it("surfaces 503 ENGINE_UNAVAILABLE when the caire binary is missing (#3858)", async () => {
    const missingCaireErr = new SafeError(
      "caire binary not found. Install via: go install github.com/esimov/caire/cmd/caire@v1.5.0",
      { kind: "operational", code: "ENGINE_UNAVAILABLE", statusCode: 503 },
    );
    seamCarve.mockRejectedValueOnce(missingCaireErr);
    await expect(processFn()(onePxPng, { width: 1 }, "a.png")).rejects.toBe(missingCaireErr);
  });

  it("classifies a V8 buffer allocation RangeError or SIGKILL as 503 ENGINE_UNAVAILABLE (#3905)", async () => {
    const oomMessage =
      "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.";
    for (const rawOom of [
      new RangeError("Array buffer allocation failed"),
      Object.assign(new Error("caire exited SIGKILL"), { signal: "SIGKILL" }),
    ]) {
      seamCarve.mockRejectedValueOnce(rawOom);
      await expect(processFn()(onePxPng, { width: 1 }, "a.png")).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        message: oomMessage,
      });
    }
  });

  it("classifies operational write errnos from seamCarve as operational SafeErrors (#3905)", async () => {
    for (const errno of ["ENOSPC", "EACCES", "EROFS"]) {
      const writeErr = Object.assign(new Error(`${errno}: write failed`), {
        code: errno,
        syscall: "open",
      });
      seamCarve.mockRejectedValueOnce(writeErr);
      const err = await processFn()(onePxPng, { width: 1 }, "a.png").then(
        () => null,
        (e: unknown) => e,
      );
      expect(isSafeMessageError(err), errno).toBe(true);
      expect(err).toMatchObject({ kind: "operational", code: errno, cause: writeErr });
    }
  });

  it("wraps unexpected seamCarve failure as bug SafeError in the process fn (#2828)", async () => {
    const crashErr = new Error("caire exited with code 2");
    seamCarve.mockRejectedValueOnce(crashErr);
    const err = await processFn()(onePxPng, { width: 1 }, "a.png").then(
      () => null,
      (e: unknown) => e,
    );
    expect(isSafeMessageError(err)).toBe(true);
    expect((err as SafeError).message).toBe("Content-aware resize failed");
    expect((err as SafeError).kind).toBe("bug");
    expect((err as SafeError).code).toBe("custom");
    expect((err as SafeError).cause).toBe(crashErr);
  });
});

const settingsBase = {
  protectFaces: false,
  blurRadius: 4,
  sobelThreshold: 2,
  square: false,
};

describe("content-aware-resize configured cap (#4365)", () => {
  it("reads CONTENT_AWARE_MAX_PIXELS for the settings pre-check", () => {
    const original = env.CONTENT_AWARE_MAX_PIXELS;
    try {
      env.CONTENT_AWARE_MAX_PIXELS = 30_000_000;
      expect(
        toolConfig().settingsSchema.safeParse({ ...settingsBase, width: 6000, height: 4500 })
          .success,
      ).toBe(true);

      env.CONTENT_AWARE_MAX_PIXELS = 25_000_000;
      const rejected = toolConfig().settingsSchema.safeParse({
        ...settingsBase,
        width: 6000,
        height: 4500,
      });
      expect(rejected.success).toBe(false);
      if (!rejected.success) {
        expect(JSON.stringify(rejected.error.issues)).toContain("25000000");
      }

      env.CONTENT_AWARE_MAX_PIXELS = 0;
      expect(
        toolConfig().settingsSchema.safeParse({ ...settingsBase, width: 6000, height: 4500 })
          .success,
      ).toBe(true);
    } finally {
      env.CONTENT_AWARE_MAX_PIXELS = original;
    }
  });
});

describe("content-aware-resize preValidate (#4366)", () => {
  it("rejects a target over 2x the source width before a job is enqueued", async () => {
    const buffer = await png(800, 500);
    const preValidate = toolConfig().preValidate;
    if (!preValidate) throw new Error("content-aware-resize has no preValidate");

    let err: unknown;
    try {
      await preValidate({
        inputs: [{ filename: "in.png", buffer }],
        settings: { ...settingsBase, width: 5000 },
      });
    } catch (e) {
      err = e;
    }

    expect(isToolInputError(err)).toBe(true);
    expect((err as ToolInputError).statusCode).toBe(400);
    expect((err as Error).message).toBe(
      "Content-aware resize can enlarge each side by at most 2x (requested 5000 x 500 from 800 x 500)",
    );
    expect(seamCarve).not.toHaveBeenCalled();
  });

  it("accepts a target at the 2x boundary", async () => {
    const buffer = await png(800, 500);
    const preValidate = toolConfig().preValidate;
    if (!preValidate) throw new Error("content-aware-resize has no preValidate");

    await expect(
      preValidate({
        inputs: [{ filename: "in.png", buffer }],
        settings: { ...settingsBase, width: 1600, height: 1000 },
      }),
    ).resolves.toBeUndefined();
  });

  it("leaves an unreadable upload to the job instead of throwing from preValidate", async () => {
    const preValidate = toolConfig().preValidate;
    if (!preValidate) throw new Error("content-aware-resize has no preValidate");

    await expect(
      preValidate({
        inputs: [{ filename: "in.png", buffer: Buffer.from("not an image") }],
        settings: { ...settingsBase, width: 5000 },
      }),
    ).resolves.toBeUndefined();
  });

  it("keeps a genuine seam-carve failure a bug the worker answers as 422, not 400", async () => {
    const crashErr = new Error("caire exited with code 2");
    seamCarve.mockRejectedValueOnce(crashErr);

    const err = await processFn()(onePxPng, { width: 1 }, "a.png").then(
      () => null,
      (e: unknown) => e,
    );

    expect(isSafeMessageError(err)).toBe(true);
    expect((err as SafeError).kind).toBe("bug");
    expect(failureStatus(err)).toEqual({});
  });
});
