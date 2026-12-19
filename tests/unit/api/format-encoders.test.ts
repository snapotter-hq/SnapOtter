import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  cjxlQuality,
  encodeBmp,
  encodeEps,
  encodeIco,
  encodeJp2,
  encodeQoi,
  MIN_CJXL_QUALITY,
} from "../../../apps/api/src/lib/format-encoders.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

async function createTestPng(width = 50, height = 50): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 128, g: 64, b: 200, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

describe("encodeQoi", () => {
  it("encodes a PNG buffer to QOI format", async () => {
    const input = await createTestPng();
    const result = await encodeQoi(input);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0]).toBe(0x71);
    expect(result[1]).toBe(0x6f);
    expect(result[2]).toBe(0x69);
    expect(result[3]).toBe(0x66);
  });

  it("encodes JPEG input to QOI", async () => {
    const jpeg = await sharp({
      create: {
        width: 30,
        height: 30,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .jpeg()
      .toBuffer();
    const result = await encodeQoi(jpeg);
    expect(result.length).toBeGreaterThan(0);
    expect(Buffer.from(result.subarray(0, 4)).toString("ascii")).toBe("qoif");
  });

  it("encodes fixture image to QOI", async () => {
    const input = readFixture(fixtures.image.base.png200);
    const result = await encodeQoi(input);
    expect(result.length).toBeGreaterThan(100);
  });
});

describe("encodeBmp", () => {
  it("encodes a PNG buffer to BMP format", async () => {
    const input = await createTestPng();
    try {
      const result = await encodeBmp(input);
      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toBe(0x42);
      expect(result[1]).toBe(0x4d);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("encodes JPEG input to BMP", async () => {
    const jpeg = await sharp({
      create: {
        width: 20,
        height: 20,
        channels: 3,
        background: { r: 0, g: 255, b: 0 },
      },
    })
      .jpeg()
      .toBuffer();
    try {
      const result = await encodeBmp(jpeg);
      expect(result[0]).toBe(0x42);
      expect(result[1]).toBe(0x4d);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("produces a BMP with correct dimensions", async () => {
    const input = await createTestPng(80, 60);
    try {
      const result = await encodeBmp(input);
      const width = result.readUInt32LE(18);
      const height = result.readUInt32LE(22);
      expect(width).toBe(80);
      expect(height).toBe(60);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });
});

describe("encodeIco", () => {
  it("encodes a PNG buffer to ICO format", async () => {
    const input = await createTestPng(64, 64);
    try {
      const result = await encodeIco(input);
      expect(result.length).toBeGreaterThan(0);
      expect(result.readUInt16LE(0)).toBe(0);
      expect(result.readUInt16LE(2)).toBe(1);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("resizes large images to fit within 256x256", async () => {
    const input = await createTestPng(400, 400);
    try {
      const result = await encodeIco(input);
      expect(result.length).toBeGreaterThan(0);
      expect(result.readUInt16LE(2)).toBe(1);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("preserves small images without enlargement", async () => {
    const input = await createTestPng(16, 16);
    try {
      const result = await encodeIco(input);
      expect(result.length).toBeGreaterThan(0);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });
});

describe("encodeJp2", () => {
  it("encodes a PNG buffer to JP2 format", async () => {
    const input = await createTestPng();
    try {
      const result = await encodeJp2(input);
      expect(result.length).toBeGreaterThan(0);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("accepts optional quality parameter", async () => {
    const input = await createTestPng();
    try {
      const result = await encodeJp2(input, 50);
      expect(result.length).toBeGreaterThan(0);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("produces valid output at different quality levels", async () => {
    const input = readFixture(fixtures.image.base.png200);
    try {
      const low = await encodeJp2(input, 10);
      const high = await encodeJp2(input, 90);
      expect(low.length).toBeGreaterThan(0);
      expect(high.length).toBeGreaterThan(0);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });
});

/** Read a BoundingBox/HiResBoundingBox line into numbers, folding -0 to 0. */
function boundingBox(eps: Buffer, name: "BoundingBox" | "HiResBoundingBox"): number[] | null {
  const line = eps.toString("latin1").match(new RegExp(`^%%${name}:\\s*(.*)$`, "m"))?.[1];
  if (!line) return null;
  return line
    .trim()
    .split(/\s+/)
    .map(Number)
    .map((n) => (Object.is(n, -0) ? 0 : n));
}

describe("encodeEps", () => {
  it("sizes a 4000px page to the pixel dimensions (#4448)", async () => {
    const input = await createTestPng(4000, 4000);
    try {
      const result = await encodeEps(input);
      expect(boundingBox(result, "BoundingBox")).toEqual([0, 0, 4000, 4000]);
      expect(boundingBox(result, "HiResBoundingBox")).toEqual([0, 0, 4000, 4000]);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("keeps a smaller page equal to the pixel dimensions", async () => {
    const input = await createTestPng(800, 500);
    try {
      const result = await encodeEps(input);
      expect(boundingBox(result, "BoundingBox")).toEqual([0, 0, 800, 500]);
      expect(boundingBox(result, "HiResBoundingBox")).toEqual([0, 0, 800, 500]);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });

  it("scales the page by a source density rather than forcing 72 dpi", async () => {
    const input = await sharp({
      create: {
        width: 640,
        height: 426,
        channels: 4,
        background: { r: 128, g: 64, b: 200, alpha: 1 },
      },
    })
      .withMetadata({ density: 300 })
      .png()
      .toBuffer();
    try {
      const result = await encodeEps(input);
      const hires = boundingBox(result, "HiResBoundingBox");
      expect(hires?.[0]).toBe(0);
      expect(hires?.[1]).toBe(0);
      // Half a point of slack: ImageMagick 6.9.11 (Debian bookworm, the docker
      // test image) writes this page as 153.6 x 102 where 6.9.12 writes 102.24
      // (#5820). Forcing 72 dpi would give a 640 x 426 page, far outside it.
      expect(hires?.[2]).toBeCloseTo((640 * 72) / 300, 0);
      expect(hires?.[3]).toBeCloseTo((426 * 72) / 300, 0);
    } catch (err) {
      if (err instanceof Error && err.message.includes("No ImageMagick")) return;
      throw err;
    }
  });
});

describe("cjxlQuality", () => {
  it("floors the quality at what libjxl 0.7 will honour", () => {
    // Anything below the floor made cjxl reject the computed distance and crash
    // the conversion, so it clamps up to the lowest quality that encodes.
    for (const q of [1, 2, 3, 4]) {
      expect(cjxlQuality(q)).toBe(MIN_CJXL_QUALITY);
    }
  });

  it("passes an in-range quality through unchanged", () => {
    expect(cjxlQuality(5)).toBe(5);
    expect(cjxlQuality(50)).toBe(50);
    expect(cjxlQuality(100)).toBe(100);
  });

  it("defaults when no quality is given and rounds a fractional one", () => {
    expect(cjxlQuality(undefined)).toBe(75);
    expect(cjxlQuality(80.4)).toBe(80);
  });
});
