import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  apngFrameCount,
  decodeApngFrames,
  encodeApng,
  readApng,
  sampleApngFrames,
} from "../../../apps/api/src/lib/apng.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

describe("apngFrameCount", () => {
  it("returns null for a non-PNG buffer", () => {
    expect(apngFrameCount(Buffer.from("GIF89a-not-a-png-file"))).toBeNull();
  });

  it("returns 1 for a still PNG (no acTL)", () => {
    expect(apngFrameCount(readFixture(fixtures.image.base.png200))).toBe(1);
  });

  it("returns the frame count for a multi-frame APNG", () => {
    expect(apngFrameCount(readFixture(fixtures.image.animated.apng))).toBe(4);
  });
});

describe("readApng", () => {
  it("returns null for a still PNG", () => {
    expect(readApng(readFixture(fixtures.image.base.png200))).toBeNull();
  });

  it("reads the frame table, delays and loop count", () => {
    const apng = readApng(readFixture(fixtures.image.animated.apng));
    if (!apng) throw new Error("fixture must be an APNG");
    expect(apng.width).toBe(48);
    expect(apng.height).toBe(48);
    expect(apng.frames).toHaveLength(4);
    expect(apng.frames.map((frame) => frame.delayMs)).toEqual([200, 200, 200, 200]);
    expect(apng.loop).toBe(0);
    // Frames after the first are sub-rectangles on the same canvas.
    expect(apng.frames[1]).toMatchObject({ width: 33, height: 33, x: 8, y: 8 });
  });
});

/** Centre pixel of a PNG as "r,g,b,a". */
async function centrePixel(buffer: Buffer): Promise<string> {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({
    resolveWithObject: true,
  });
  const x = Math.floor(info.width / 2);
  const y = Math.floor(info.height / 2);
  const offset = (y * info.width + x) * 4;
  return `${data[offset]},${data[offset + 1]},${data[offset + 2]},${data[offset + 3]}`;
}

describe("decodeApngFrames", () => {
  it("expands the sub-rectangle frames onto the full canvas", async () => {
    const frames = await decodeApngFrames(readFixture(fixtures.image.animated.apng));
    expect(frames).toHaveLength(4);
    for (const frame of frames) {
      const meta = await sharp(frame).metadata();
      expect({ width: meta.width, height: meta.height }).toEqual({ width: 48, height: 48 });
    }
    // Frame 2 replaces a 33x33 patch at 8,8, so pixels outside it have to carry
    // frame 1's canvas forward and the patch itself has to change.
    const { data: first, info } = await sharp(frames[0]).ensureAlpha().raw().toBuffer({
      resolveWithObject: true,
    });
    const second = await sharp(frames[1]).ensureAlpha().raw().toBuffer();
    let insideChanged = 0;
    let outsideChanged = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const offset = (y * info.width + x) * 4;
        if (first.subarray(offset, offset + 4).equals(second.subarray(offset, offset + 4)))
          continue;
        if (x >= 8 && x < 41 && y >= 8 && y < 41) insideChanged++;
        else outsideChanged++;
      }
    }
    expect(insideChanged).toBeGreaterThan(0);
    expect(outsideChanged).toBe(0);
  });
});

describe("encodeApng", () => {
  async function flatFrames(): Promise<Buffer[]> {
    return await Promise.all(
      ["#c81e1e", "#1ec832", "#1e32c8"].map((background) =>
        sharp({ create: { width: 8, height: 6, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );
  }

  it("writes a frame table, delays and loop count that read back", async () => {
    const out = await encodeApng(await flatFrames(), [50, 60, 70], 3);

    expect(apngFrameCount(out)).toBe(3);
    const apng = readApng(out);
    if (!apng) throw new Error("encoded output must be an APNG");
    expect(apng.frames.map((frame) => frame.delayMs)).toEqual([50, 60, 70]);
    expect(apng.loop).toBe(3);
  });

  it("keeps every frame's pixels through encode and decode", async () => {
    const source = await flatFrames();
    const out = await encodeApng(source, [100, 100, 100], 0);

    const decoded = await decodeApngFrames(out);
    expect(decoded).toHaveLength(3);
    expect(await Promise.all(decoded.map(centrePixel))).toEqual([
      "200,30,30,255",
      "30,200,50,255",
      "30,50,200,255",
    ]);
    // Round-tripping the first frame is byte-comparable in colour, not bytes:
    // the encoder re-deflates it.
    expect(await centrePixel(decoded[0])).toBe(await centrePixel(source[0]));
  });

  it("honours compressionLevel and adaptiveFiltering losslessly (#5932)", async () => {
    const fixture = readFixture(fixtures.image.animated.apng);
    const apng = readApng(fixture);
    if (!apng) throw new Error("fixture must be an APNG");
    const frames = await decodeApngFrames(fixture);
    const delays = apng.frames.map((frame) => frame.delayMs);

    const fast = await encodeApng(frames, delays, apng.loop, {
      compressionLevel: 0,
      adaptiveFiltering: false,
    });
    const maxZlib = await encodeApng(frames, delays, apng.loop, {
      compressionLevel: 9,
      adaptiveFiltering: true,
    });

    expect(apngFrameCount(maxZlib)).toBe(4);
    expect(maxZlib.length).toBeLessThan(fast.length);
    const decodedFast = await decodeApngFrames(fast);
    const decodedMax = await decodeApngFrames(maxZlib);
    expect(await Promise.all(decodedMax.map(centrePixel))).toEqual(
      await Promise.all(decodedFast.map(centrePixel)),
    );
  });
});

describe("sampleApngFrames", () => {
  const frames = [Buffer.from("a"), Buffer.from("b"), Buffer.from("c"), Buffer.from("d")];

  it("keeps the input untouched when no frame is dropped", () => {
    expect(sampleApngFrames(frames, [1, 2, 3, 4], 4)).toEqual({
      frames,
      delays: [1, 2, 3, 4],
    });
  });

  it("keeps evenly spaced frames and folds dropped delays into the kept one", () => {
    const sample = sampleApngFrames(frames, [100, 100, 100, 100], 2);

    expect(sample.frames).toEqual([frames[0], frames[2]]);
    // Total duration is unchanged and split evenly: 2 x 100 ms each.
    expect(sample.delays).toEqual([200, 200]);
  });

  it("reduces to a single representative frame", () => {
    const sample = sampleApngFrames(frames, [1, 2, 3, 4], 1);

    expect(sample.frames).toEqual([frames[0]]);
    expect(sample.delays).toEqual([10]);
  });

  it("rejects a zero frame count", () => {
    expect(() => sampleApngFrames(frames, [], 0)).toThrow(RangeError);
  });
});
