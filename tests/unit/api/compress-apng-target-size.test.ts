import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import { apngFrameCount, readApng } from "../../../apps/api/src/lib/apng.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerCompress } from "../../../apps/api/src/routes/tools/compress.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

const app = { post: () => undefined } as unknown as FastifyInstance;
registerCompress(app);

function compressConfig() {
  const config = getToolConfig("compress");
  if (!config) throw new Error("compress must be registered");
  return config;
}

async function compressToTarget(source: Buffer, targetSizeKb: number) {
  return await compressConfig().process(
    source,
    { mode: "targetSize", targetSizeKb },
    "animated.apng",
  );
}

// processV2 is the path that carries resultPayload to the client.
async function compressToTargetV2(source: Buffer, targetSizeKb: number) {
  const processV2 = compressConfig().processV2;
  if (!processV2) throw new Error("compress processV2 must be registered");
  const out = await processV2({
    inputs: [{ buffer: source, filename: "animated.apng", ref: "uploads/test/animated.apng" }],
    settings: { mode: "targetSize", targetSizeKb },
    scratchDir: "/tmp",
    signal: new AbortController().signal,
    report: () => undefined,
  });
  if (!out.buffer) throw new Error("compress must return a buffer");
  return { buffer: out.buffer, resultPayload: out.resultPayload };
}

// The APNG fixture is 1,307 bytes with four 48x48 frames at 200 ms each, and a
// lossless re-encode of all four is 1,265 bytes.
describe("compress target size on an animated PNG (#5894)", () => {
  it("reaches a target below the lossless full-frame size by dropping frames", async () => {
    const source = readFixture(fixtures.image.animated.apng);
    expect(source.length).toBeGreaterThan(1000);

    const out = await compressToTarget(source, 1);

    expect(out.buffer.length).toBeLessThanOrEqual(1000);
    const frames = apngFrameCount(out.buffer);
    expect(frames).toBeGreaterThanOrEqual(2);
    expect(frames).toBeLessThan(4);
  });

  // #5930: the result says how many frames it kept, so the UI can tell the user.
  it("reports the frames it kept out of the original", async () => {
    const source = readFixture(fixtures.image.animated.apng);

    const out = await compressToTargetV2(source, 1);

    expect(out.resultPayload).toMatchObject({
      targetKb: 1,
      frames: { kept: apngFrameCount(out.buffer), original: 4 },
    });
  });

  it("keeps the animation's total duration when it drops frames", async () => {
    const source = readFixture(fixtures.image.animated.apng);

    const out = await compressToTarget(source, 1);

    const apng = readApng(out.buffer);
    if (!apng) throw new Error("compressed output must still be an APNG");
    expect(apng.frames.reduce((total, frame) => total + frame.delayMs, 0)).toBe(800);
    expect(apng.loop).toBe(0);
  });

  it("keeps every frame when the target already fits", async () => {
    const source = readFixture(fixtures.image.animated.apng);

    const out = await compressToTargetV2(source, Math.ceil(source.length / 1000));

    expect(apngFrameCount(out.buffer)).toBe(4);
    expect(out.resultPayload?.frames).toBeUndefined();
  });

  it("refuses clearly when even two frames and the smallest size miss the target", async () => {
    const source = readFixture(fixtures.image.animated.apng);
    let caught: unknown;
    try {
      await compressToTarget(source, 0.2);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ToolInputError);
    expect(caught).toMatchObject({
      isToolInputError: true,
      statusCode: 400,
      code: "TARGET_SIZE_UNREACHABLE",
    });
    expect((caught as Error).message).toMatch(/0\.2 KB/);
  });
});
