/**
 * Integration tests for the compress tool.
 *
 * Tests quality-based and target-size compression modes. Verifies that
 * output is actually smaller than input, and that format is preserved.
 */

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const _JPG = readFixture(fixtures.image.base.jpg100);
const WEBP = readFixture(fixtures.image.base.webp50);

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;
let largeJpg: Buffer;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);

  // Create a larger JPEG at max quality for compression tests
  largeJpg = await sharp(PNG).jpeg({ quality: 100 }).toBuffer();
});

afterAll(async () => {
  await testApp.cleanup();
});

function makePayload(
  settings: Record<string, unknown>,
  buffer: Buffer = largeJpg,
  filename = "test.jpg",
  contentType = "image/jpeg",
) {
  return createMultipartPayload([
    { name: "file", filename, contentType, content: buffer },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
}

async function postTool(
  settings: Record<string, unknown>,
  buffer?: Buffer,
  filename?: string,
  ct?: string,
) {
  const { body: payload, contentType } = makePayload(settings, buffer ?? largeJpg, filename, ct);
  return app.inject({
    method: "POST",
    url: "/api/v1/tools/image/compress",
    payload,
    headers: {
      "content-type": contentType,
      authorization: `Bearer ${adminToken}`,
    },
  });
}

// ── Quality mode ──────────────────────────────────────────────────
describe("Quality mode compression", () => {
  it("compresses JPEG at quality 50", async () => {
    const res = await postTool({ mode: "quality", quality: 50 });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.downloadUrl).toBeDefined();
    expect(result.processedSize).toBeGreaterThan(0);
    expect(result.processedSize).toBeLessThan(result.originalSize);
  });

  it("compresses JPEG at quality 10 (very low)", async () => {
    const res = await postTool({ mode: "quality", quality: 10 });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeLessThan(result.originalSize);
  });

  it("uses default quality (80) when quality not specified", async () => {
    const res = await postTool({ mode: "quality" });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.downloadUrl).toBeDefined();
    expect(result.processedSize).toBeGreaterThan(0);
  });

  it("lower quality produces smaller output", async () => {
    const res50 = await postTool({ mode: "quality", quality: 50 });
    const res10 = await postTool({ mode: "quality", quality: 10 });
    expect(res50.statusCode).toBe(200);
    expect(res10.statusCode).toBe(200);
    const result50 = JSON.parse(res50.body);
    const result10 = JSON.parse(res10.body);
    expect(result10.processedSize).toBeLessThan(result50.processedSize);
  });
});

// ── Target size mode ──────────────────────────────────────────────
describe("Target size mode", () => {
  it("compresses to a target file size", async () => {
    const res = await postTool({ mode: "targetSize", targetSizeKb: 5 });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.downloadUrl).toBeDefined();
    expect(result.processedSize).toBeGreaterThan(0);
    expect(result.processedSize).toBeLessThanOrEqual(5 * 1024);
  });

  it("output is at or below target for aggressive reduction", async () => {
    const largeBuf = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: "#4488cc" },
    })
      .jpeg({ quality: 100 })
      .toBuffer();
    const targetKb = 10;
    const res = await postTool(
      { mode: "targetSize", targetSizeKb: targetKb },
      largeBuf,
      "large.jpg",
      "image/jpeg",
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeLessThanOrEqual(targetKb * 1024);
    expect(result.processedSize).toBeGreaterThan(0);
  });

  it("output is at or below target for PNG input", async () => {
    const largePng = await sharp({
      create: { width: 800, height: 600, channels: 4, background: "#cc2266" },
    })
      .png()
      .toBuffer();
    const targetKb = 5;
    const res = await postTool(
      { mode: "targetSize", targetSizeKb: targetKb },
      largePng,
      "large.png",
      "image/png",
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeLessThanOrEqual(targetKb * 1024);
    expect(result.processedSize).toBeGreaterThan(0);
  });

  it("reaches a target on an animated PNG by dropping frames (#5894)", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const res = await postTool(
      { mode: "targetSize", targetSizeKb: 1 },
      apng,
      "animated.apng",
      "image/png",
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeGreaterThan(0);
    expect(result.processedSize).toBeLessThanOrEqual(1000);
  });

  it("refuses an unreachable animated PNG target with a clear code (#5894)", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const res = await postTool(
      { mode: "targetSize", targetSizeKb: 0.2 },
      apng,
      "animated.apng",
      "image/png",
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("TARGET_SIZE_UNREACHABLE");
  });
});

// ── Format preservation ───────────────────────────────────────────
describe("Format preservation", () => {
  it("preserves PNG format", async () => {
    const res = await postTool({ mode: "quality", quality: 50 }, PNG, "test.png", "image/png");
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    const dlRes = await app.inject({
      method: "GET",
      url: result.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(dlRes.rawPayload).metadata();
    expect(meta.format).toBe("png");
  });

  it("preserves JPEG format", async () => {
    const res = await postTool({ mode: "quality", quality: 50 });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    const dlRes = await app.inject({
      method: "GET",
      url: result.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(dlRes.rawPayload).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("preserves image dimensions after compression", async () => {
    const res = await postTool({ mode: "quality", quality: 30 });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    const dlRes = await app.inject({
      method: "GET",
      url: result.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(dlRes.rawPayload).metadata();
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(150);
  });
});

// ── Multiple input formats ────────────────────────────────────────
describe("Multiple input formats", () => {
  it("compresses WebP input", async () => {
    const res = await postTool({ mode: "quality", quality: 50 }, WEBP, "test.webp", "image/webp");
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.downloadUrl).toBeDefined();
  });
});

// ── Exotic input formats ─────────────────────────────────────────
describe("Exotic format processing", () => {
  const exoticFormats = [
    { ext: "pbm", mime: "image/x-portable-bitmap" },
    { ext: "pgm", mime: "image/x-portable-graymap" },
    { ext: "ppm", mime: "image/x-portable-pixmap" },
    { ext: "tiff", mime: "image/tiff" },
    { ext: "qoi", mime: "image/x-qoi" },
    { ext: "jp2", mime: "image/jp2" },
    { ext: "svgz", mime: "image/svg+xml" },
  ];

  for (const { ext, mime } of exoticFormats) {
    it(`processes ${ext.toUpperCase()} input without error`, async () => {
      const buf = readFixture(fixtures.image.formats(ext));
      const res = await postTool({ mode: "quality", quality: 50 }, buf, `sample.${ext}`, mime);
      expect(res.statusCode).toBe(200);
      const result = JSON.parse(res.body);
      expect(result.downloadUrl).toBeDefined();
      expect(result.processedSize).toBeGreaterThan(0);
    });
  }

  it("rejects PDF files", async () => {
    const pdfHeader = Buffer.from("%PDF-1.4 fake pdf content for test");
    const res = await postTool(
      { mode: "quality", quality: 50 },
      pdfHeader,
      "document.pdf",
      "application/pdf",
    );
    expect(res.statusCode).toBe(400);
  });
});

// ── Error handling ────────────────────────────────────────────────
describe("Error handling", () => {
  it("returns 400 when no file is provided", async () => {
    const { body: payload, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({ mode: "quality", quality: 50 }) },
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress",
      payload,
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for quality out of range (0)", async () => {
    const res = await postTool({ mode: "quality", quality: 0 });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for quality out of range (101)", async () => {
    const res = await postTool({ mode: "quality", quality: 101 });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for invalid mode", async () => {
    const res = await postTool({ mode: "supercompress" });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for negative targetSizeKb", async () => {
    const res = await postTool({ mode: "targetSize", targetSizeKb: -10 });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 when mode is targetSize and targetSizeKb is omitted or misspelled (#2615)", async () => {
    for (const settings of [{ mode: "targetSize" }, { mode: "targetSize", targetKb: 10 }]) {
      const res = await postTool(settings);
      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.error).toBe("Invalid settings");
      expect(body.details).toMatch(/targetSizeKb/);
    }
  });
});

// ── Target size semantics and reporting (#1272) ───────────────────

/** Random noise barely compresses, so a small target forces the downscale path. */
async function noisyPng(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 7654321;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = seed & 0xff;
  }
  return await sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

describe("minimum size mode (#1065)", () => {
  async function noisyJpeg(width: number, height: number, quality: number): Promise<Buffer> {
    const raw = Buffer.alloc(width * height * 3);
    let seed = 9876543;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = seed & 0xff;
    }
    return await sharp(raw, { raw: { width, height, channels: 3 } })
      .jpeg({ quality })
      .toBuffer();
  }

  it("raises a below-floor JPEG to at least the floor without a big overshoot", async () => {
    const input = await noisyJpeg(200, 150, 40);
    expect(input.length).toBeLessThan(20_000);

    const res = await postTool({ mode: "minSize", minSizeKb: 20 }, input, "tiny.jpg", "image/jpeg");

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeGreaterThanOrEqual(20_000);
    expect(result.processedSize).toBeLessThanOrEqual(24_000);
    expect(result.minSizeKb).toBe(20);
    expect(result.minSizeAlreadyAbove).toBeUndefined();

    const dlRes = await app.inject({
      method: "GET",
      url: result.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(dlRes.rawPayload).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("leaves a file that already clears the floor unchanged", async () => {
    const input = await noisyJpeg(400, 300, 90);
    expect(input.length).toBeGreaterThan(10_000);

    const res = await postTool(
      { mode: "minSize", minSizeKb: 10 },
      input,
      "large.jpg",
      "image/jpeg",
    );

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBe(result.originalSize);
    expect(result.minSizeAlreadyAbove).toBe(true);
  });

  it("refuses a floor no lever can reach, with the stable code", async () => {
    const input = await sharp({
      create: { width: 200, height: 150, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();

    const res = await postTool(
      { mode: "minSize", minSizeKb: 50_000 },
      input,
      "flat.png",
      "image/png",
    );

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("MIN_SIZE_UNREACHABLE");
    expect(body.error).toMatch(/Couldn't raise this image to 50000 KB/);
  });

  it("leaves an APNG that already clears the floor untouched", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const res = await postTool(
      { mode: "minSize", minSizeKb: 0.001 },
      apng,
      "animated.apng",
      "image/png",
    );
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBe(result.originalSize);
    expect(result.minSizeAlreadyAbove).toBe(true);
  });

  it("refuses a below-floor APNG instead of flattening its frames", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const res = await postTool(
      { mode: "minSize", minSizeKb: 50_000 },
      apng,
      "animated.apng",
      "image/png",
    );
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("MULTI_FRAME_UNSUPPORTED");
    expect(body.error).toMatch(/animated PNG can't be raised/);
  });

  it("requires minSizeKb in minimum-size mode", async () => {
    for (const settings of [{ mode: "minSize" }, { mode: "minSize", minimumKb: 20 }]) {
      const res = await postTool(settings);
      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.error).toBe("Invalid settings");
      expect(body.details).toMatch(/minSizeKb/);
    }
  });
});

describe("target size semantics and reporting (#1272)", () => {
  it("treats KB as 1000 bytes, the way upload forms count it", async () => {
    // With 1024-byte KB this portrait came back at 10,179 bytes for a 10 KB
    // target: over a form that counts 10 KB as 10,000 bytes.
    const photo = readFixture(fixtures.image.portrait.jpg);
    const res = await postTool({ mode: "targetSize", targetSizeKb: 10 }, photo);
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeLessThanOrEqual(10_000);
  });

  it("says so when it had to shrink the image to fit", async () => {
    const noise = await noisyPng(1200, 900);
    const res = await postTool(
      { mode: "targetSize", targetSizeKb: 5 },
      noise,
      "noise.png",
      "image/png",
    );
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.targetKb).toBe(5);
    expect(result.resizedTo).toEqual({ width: expect.any(Number), height: expect.any(Number) });
    expect(result.resizedTo.width).toBeLessThan(1200);
    expect(result.resizedTo.height).toBeLessThan(900);
    expect(result.processedSize).toBeLessThanOrEqual(5_000);
  });

  it("reports no resize when quality alone reached the target", async () => {
    const res = await postTool({ mode: "targetSize", targetSizeKb: 50 });
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.targetKb).toBe(50);
    expect(result.resizedTo).toBeUndefined();
  });

  it("explains an unreachable target in KB with a next step", async () => {
    const noiseJpg = await sharp(await noisyPng(200, 200))
      .jpeg()
      .toBuffer();
    const res = await postTool({ mode: "targetSize", targetSizeKb: 0.2 }, noiseJpg);
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.error).toBe(
      "Couldn't get this image under 0.2 KB, even after scaling it down. Try a larger target, or crop the image first.",
    );
  });
});
