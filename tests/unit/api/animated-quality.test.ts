/**
 * Per-frame animated output keeps the route's encoder options (#5103).
 *
 * runPerFrame rebuilds the animation from PNG frames and encodes the join
 * itself, so whatever quality the route resolved has to reach that join.
 * Before this, the join used Sharp's WebP default of 80 whatever the route
 * asked for: a still came out at the route's quality and the same image
 * animated did not.
 */

import type { FastifyInstance } from "fastify";
import sharp, { type Sharp } from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { runPerFrame } from "../../../apps/api/src/lib/animated-image.js";
import { decodeApngFrames, encodeApng, readApng } from "../../../apps/api/src/lib/apng.js";
import { outputFormatFor } from "../../../apps/api/src/lib/output-format.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerCompress } from "../../../apps/api/src/routes/tools/compress.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

const SIZE = 64;
const DELAY = [100, 120, 140];

// Noise, so lossy quality has something to throw away. Flat frames compress
// to almost nothing at any quality and would hide the difference.
async function noisyFrames(): Promise<Buffer[]> {
  return await Promise.all(
    DELAY.map((_, seed) => {
      const data = Buffer.alloc(SIZE * SIZE * 3);
      let state = seed + 1;
      for (let i = 0; i < data.length; i++) {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        data[i] = state & 0xff;
      }
      return sharp(data, { raw: { width: SIZE, height: SIZE, channels: 3 } })
        .png()
        .toBuffer();
    }),
  );
}

async function noisyWebp(): Promise<Buffer> {
  return await sharp(await noisyFrames(), { join: { across: 1, animated: true } })
    .webp({ lossless: true, delay: DELAY, loop: 0 })
    .toBuffer();
}

const identity = async (frame: Buffer) => frame;

describe("runPerFrame encoder options (#5103)", () => {
  it("encodes animated WebP at the quality the route resolved", async () => {
    const input = await noisyWebp();

    const low = await runPerFrame(input, outputFormatFor("webp", 5), identity);
    const high = await runPerFrame(input, outputFormatFor("webp", 100), identity);

    expect(low).toBeDefined();
    expect(high).toBeDefined();
    expect((low as Buffer).length).toBeLessThan((high as Buffer).length);
  });

  it("matches a direct animated encode at that quality, timing included", async () => {
    const input = await noisyWebp();

    const out = await runPerFrame(input, outputFormatFor("webp", 95), identity);
    const expected = await sharp(await noisyFrames(), { join: { across: 1, animated: true } })
      .webp({ quality: 95, delay: DELAY, loop: 0 })
      .toBuffer();

    expect(out?.equals(expected)).toBe(true);
    const meta = await sharp(out as Buffer).metadata();
    expect(meta.pages).toBe(DELAY.length);
    expect(meta.delay).toEqual(DELAY);
  });
});

describe("APNG compression options reach encodeApng once per frame (#5932)", () => {
  beforeAll(() => {
    registerCompress({ post: () => undefined } as unknown as FastifyInstance);
  });

  it("forwards PNG options through runPerFrame without a second re-encode", async () => {
    const input = readFixture(fixtures.image.animated.apng);
    const info = readApng(input);
    if (!info) throw new Error("fixture must be an APNG");
    const delays = info.frames.map((frame) => frame.delayMs);
    const maxOpts = { compressionLevel: 9, adaptiveFiltering: true };

    const pngSpy = vi.spyOn(sharp.prototype as Sharp, "png");
    let out: Buffer | undefined;
    let level9Count = 0;
    let totalCalls = 0;
    try {
      out = await runPerFrame(
        input,
        { ...outputFormatFor("png"), encoderOptions: maxOpts },
        identity,
      );
      level9Count = pngSpy.mock.calls.filter(
        ([opts]) => opts?.compressionLevel === 9 && opts?.adaptiveFiltering === true,
      ).length;
      totalCalls = pngSpy.mock.calls.length;
    } finally {
      pngSpy.mockRestore();
    }
    expect(level9Count).toBe(info.frames.length);
    // At most one decode PNG plus one final level-9 encode per frame; no
    // intermediate mapFrames re-encode.
    expect(totalCalls).toBeLessThanOrEqual(info.frames.length * 2);

    const expected = await encodeApng(await decodeApngFrames(input), delays, info.loop, maxOpts);
    const fast = await runPerFrame(
      input,
      {
        ...outputFormatFor("png"),
        encoderOptions: { compressionLevel: 0, adaptiveFiltering: false },
      },
      identity,
    );

    expect(out).toBeDefined();
    expect(fast).toBeDefined();
    expect(out?.equals(expected)).toBe(true);
    expect((out as Buffer).length).toBeLessThan((fast as Buffer).length);
  });

  it("compress writes level-9 APNG output without discarding the frame encode", async () => {
    const input = readFixture(fixtures.image.animated.apng);
    const info = readApng(input);
    if (!info) throw new Error("fixture must be an APNG");
    const delays = info.frames.map((frame) => frame.delayMs);
    const compress = getToolConfig("compress");
    if (!compress) throw new Error("compress must be registered");

    const pngSpy = vi.spyOn(sharp.prototype as Sharp, "png");
    let buffer: Buffer;
    let level9Count = 0;
    let totalCalls = 0;
    try {
      const result = await compress.process(input, { mode: "quality", quality: 80 }, "anim.apng");
      buffer = result.buffer;
      level9Count = pngSpy.mock.calls.filter(
        ([opts]) => opts?.compressionLevel === 9 && opts?.adaptiveFiltering === true,
      ).length;
      totalCalls = pngSpy.mock.calls.length;
    } finally {
      pngSpy.mockRestore();
    }
    expect(level9Count).toBe(info.frames.length);
    expect(totalCalls).toBeLessThanOrEqual(info.frames.length * 2);

    const expected = await encodeApng(await decodeApngFrames(input), delays, info.loop, {
      compressionLevel: 9,
      adaptiveFiltering: true,
    });
    expect(buffer.equals(expected)).toBe(true);
  });
});
