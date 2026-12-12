/**
 * aspect-pad accepts target: "custom" with ratioW/ratioH from 1 to 100. Without
 * a canvas cap, a 1920x1080 source at 1:100 or 100:1 asks FFmpeg to allocate a
 * ~369 MP (~1.5 GB RGBA) frame before encoding even starts (#5971). Both
 * preValidate (using the intake probe) and processV2 (for batch/pipeline runs)
 * now reject oversized canvases with RESULT_TOO_LARGE before FFmpeg runs.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable } from "@snapotter/media-engine";
import { isSafeMessageError, isToolInputError, toolInputErrorCode } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertAspectCanvasFits,
  canvasFor,
  MAX_ASPECT_CANVAS_PIXELS,
  MAX_ASPECT_CANVAS_SIDE,
} from "../../../apps/api/src/lib/media-tool.js";
import { MediaInputHandler } from "../../../apps/api/src/modality/media-input.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerAspectPad } from "../../../apps/api/src/routes/tools/aspect-pad.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

type Config = NonNullable<ReturnType<typeof getToolConfig>>;
let config: Config;

beforeAll(() => {
  registerAspectPad({ post: vi.fn() } as unknown as FastifyInstance);
  const registered = getToolConfig("aspect-pad");
  if (!registered) throw new Error("aspect-pad was not registered");
  config = registered;
});

function expectResultTooLarge(fn: () => void, expectedDims: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(isToolInputError(caught)).toBe(true);
  expect(isSafeMessageError(caught)).toBe(false);
  expect(toolInputErrorCode(caught)).toBe("RESULT_TOO_LARGE");
  expect((caught as Error).message).toContain(expectedDims);
}

describe("assertAspectCanvasFits (#5971)", () => {
  it("accepts a 4K landscape source padded to 9:16 and DCI 4K padded to 9:16", () => {
    const uhd916 = canvasFor(3840, 2160, 9, 16);
    expect(uhd916).toEqual({ cw: 3840, ch: 6828 });
    expect(() => assertAspectCanvasFits(uhd916.cw, uhd916.ch)).not.toThrow();

    const dci916 = canvasFor(4096, 2160, 9, 16);
    expect(dci916).toEqual({ cw: 4096, ch: 7282 });
    expect(() => assertAspectCanvasFits(dci916.cw, dci916.ch)).not.toThrow();

    // 8K UHD 16:9 stays within both side and pixel limits.
    expect(() => assertAspectCanvasFits(7680, 4320)).not.toThrow();
  });

  it("enforces the exact per-side boundary", () => {
    expect(MAX_ASPECT_CANVAS_SIDE).toBe(8192);
    expect(() => assertAspectCanvasFits(MAX_ASPECT_CANVAS_SIDE, 1080)).not.toThrow();
    expect(() => assertAspectCanvasFits(1080, MAX_ASPECT_CANVAS_SIDE)).not.toThrow();

    expectResultTooLarge(
      () => assertAspectCanvasFits(MAX_ASPECT_CANVAS_SIDE + 2, 100),
      `${MAX_ASPECT_CANVAS_SIDE + 2} x 100`,
    );
    expectResultTooLarge(
      () => assertAspectCanvasFits(100, MAX_ASPECT_CANVAS_SIDE + 2),
      `100 x ${MAX_ASPECT_CANVAS_SIDE + 2}`,
    );
  });

  it("enforces the exact pixel budget boundary", () => {
    expect(MAX_ASPECT_CANVAS_PIXELS).toBe(33_554_432);
    expect(() => assertAspectCanvasFits(8192, 4096)).not.toThrow();
    expectResultTooLarge(() => assertAspectCanvasFits(8192, 4098), "8192 x 4098");
    expectResultTooLarge(() => assertAspectCanvasFits(6000, 6000), "6000 x 6000");
  });

  it("rejects the extreme 1:100 and 100:1 custom canvases from 1080p", () => {
    const tall = canvasFor(1920, 1080, 1, 100);
    expect(tall).toEqual({ cw: 1920, ch: 192000 });
    expectResultTooLarge(() => assertAspectCanvasFits(tall.cw, tall.ch), "1920 x 192000");

    const wide = canvasFor(1920, 1080, 100, 1);
    expect(wide).toEqual({ cw: 108000, ch: 1080 });
    expectResultTooLarge(() => assertAspectCanvasFits(wide.cw, wide.ch), "108000 x 1080");
  });
});

describe("aspect-pad oversized canvas guard (#5971)", () => {
  const extremePad = {
    target: "custom",
    ratioW: 1,
    ratioH: 100,
    fill: "pad",
    color: "#000000",
    blur: 20,
  } as const;

  it("rejects extreme custom pad and blur ratios in preValidate before enqueue", () => {
    const preValidate = config.preValidate;
    if (!preValidate) throw new Error("aspect-pad has no preValidate");

    expectResultTooLarge(
      () =>
        preValidate({
          inputs: [{ filename: "clip.mp4", buffer: Buffer.alloc(0), width: 1920, height: 1080 }],
          settings: extremePad,
        }),
      "1920 x 192000",
    );

    expectResultTooLarge(
      () =>
        preValidate({
          inputs: [{ filename: "clip.mp4", buffer: Buffer.alloc(0), width: 1920, height: 1080 }],
          settings: { ...extremePad, ratioW: 100, ratioH: 1, fill: "blur" },
        }),
      "108000 x 1080",
    );
  });

  it("allows 4K landscape at 9:16 and crop fill at extreme custom ratios in preValidate", () => {
    const preValidate = config.preValidate;
    if (!preValidate) throw new Error("aspect-pad has no preValidate");

    expect(() =>
      preValidate({
        inputs: [{ filename: "4k.mp4", buffer: Buffer.alloc(0), width: 3840, height: 2160 }],
        settings: { ...extremePad, target: "9:16", fill: "pad" },
      }),
    ).not.toThrow();

    // Crop fits inside the source (coverCanvasFor), so it never upscales.
    expect(() =>
      preValidate({
        inputs: [{ filename: "clip.mp4", buffer: Buffer.alloc(0), width: 1920, height: 1080 }],
        settings: { ...extremePad, fill: "crop" },
      }),
    ).not.toThrow();
  });

  it("leaves unknown dimensions to the job instead of throwing in preValidate", () => {
    const preValidate = config.preValidate;
    if (!preValidate) throw new Error("aspect-pad has no preValidate");

    expect(() =>
      preValidate({
        inputs: [{ filename: "clip.mp4", buffer: Buffer.alloc(0), width: null, height: null }],
        settings: extremePad,
      }),
    ).not.toThrow();
  });

  it.skipIf(!ffmpegAvailable())(
    "carries probed dimensions from MediaInputHandler and rejects extreme custom ratio in processV2 before FFmpeg runs",
    async () => {
      const videoBuf = readFixture(fixtures.video.hero.mp4); // 480x270
      const scratchDir = mkdtempSync(join(tmpdir(), "apad-limit-"));
      try {
        const prepared = await new MediaInputHandler("video").prepare(videoBuf, "hero.mp4", {
          scratchDir,
        });
        expect(prepared.width).toBe(480);
        expect(prepared.height).toBe(270);

        const processV2 = config.processV2;
        if (!processV2) throw new Error("aspect-pad has no processV2");

        let caught: unknown;
        try {
          await processV2({
            inputs: [{ filename: "hero.mp4", buffer: videoBuf, ref: "uploads/test/hero.mp4" }],
            settings: extremePad,
            scratchDir,
            signal: new AbortController().signal,
            report: () => undefined,
          });
        } catch (err) {
          caught = err;
        }
        expect(isToolInputError(caught)).toBe(true);
        expect(toolInputErrorCode(caught)).toBe("RESULT_TOO_LARGE");
        expect((caught as Error).message).toContain("480 x 48000");
      } finally {
        rmSync(scratchDir, { recursive: true, force: true });
      }
    },
  );
});
