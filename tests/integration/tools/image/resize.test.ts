/**
 * Integration tests for the resize tool (/api/v1/tools/image/resize).
 *
 * This is a Sharp-based tool (no AI sidecar). All processing tests should
 * return 200. Output dimensions are verified by downloading the result and
 * reading metadata with sharp.
 */

import { crc32, deflateSync } from "node:zlib";
import { SOCIAL_MEDIA_PRESETS } from "@snapotter/shared";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../../apps/api/src/config.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const JPG = readFixture(fixtures.image.base.jpg100);
const HEIC = readFixture(fixtures.image.base.heic200);
const TINY = readFixture(fixtures.image.edge.px1);
const WEBP = readFixture(fixtures.image.base.webp50);

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterAll(async () => {
  await testApp.cleanup();
});

/** Helper: POST to resize, assert 200, download result, return sharp metadata. */
async function resizeAndMeta(
  settings: Record<string, unknown>,
  file = PNG,
  filename = "test.png",
  fileCt = "image/png",
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: fileCt, content: file },
    { name: "settings", content: JSON.stringify(settings) },
  ]);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/tools/image/resize",
    headers: {
      authorization: `Bearer ${adminToken}`,
      "content-type": contentType,
    },
    body,
  });

  expect(res.statusCode).toBe(200);
  const result = JSON.parse(res.body);
  expect(result.downloadUrl).toBeDefined();

  const dlRes = await app.inject({
    method: "GET",
    url: result.downloadUrl,
    headers: { authorization: `Bearer ${adminToken}` },
  });
  expect(dlRes.statusCode).toBe(200);

  return sharp(dlRes.rawPayload).metadata();
}

/** Helper: POST settings to resize and return the raw response. */
async function postResize(
  settings: Record<string, unknown>,
  file = PNG,
  filename = "test.png",
  fileCt = "image/png",
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: fileCt, content: file },
    { name: "settings", content: JSON.stringify(settings) },
  ]);

  return app.inject({
    method: "POST",
    url: "/api/v1/tools/image/resize",
    headers: {
      authorization: `Bearer ${adminToken}`,
      "content-type": contentType,
    },
    body,
  });
}

/** Helper: POST settings to resize and return the downloaded buffer plus metadata. */
async function resizeWithResult(settings: Record<string, unknown>, file = PNG) {
  const res = await postResize(settings, file);
  expect(res.statusCode).toBe(200);
  const result = JSON.parse(res.body);
  const dlRes = await app.inject({
    method: "GET",
    url: result.downloadUrl,
    headers: { authorization: `Bearer ${adminToken}` },
  });
  expect(dlRes.statusCode).toBe(200);
  return { meta: await sharp(dlRes.rawPayload).metadata(), buffer: dlRes.rawPayload };
}

const originalResizePixelCap = env.MAX_RESIZE_OUTPUT_PIXELS;

afterEach(() => {
  env.MAX_RESIZE_OUTPUT_PIXELS = originalResizePixelCap;
});

describe("Resize", () => {
  // ── Processing with dimension verification ───────────────────────

  it("route exists and responds to POST", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
  });

  it("resizes to explicit width (contain preserves aspect ratio)", async () => {
    const meta = await resizeAndMeta({ width: 100 });
    expect(meta.width).toBe(100);
    // contain fit: 200x150 -> 100 wide means height = 75
    expect(meta.height).toBe(75);
  });

  it("resizes to explicit height (contain preserves aspect ratio)", async () => {
    const meta = await resizeAndMeta({ height: 60 });
    // contain fit: 200x150 -> 60 tall means width = 80
    expect(meta.width).toBe(80);
    expect(meta.height).toBe(60);
  });

  it("resizes to both width and height with contain fit", async () => {
    const meta = await resizeAndMeta({ width: 100, height: 100, fit: "contain" });
    // contain: fits within 100x100 box, output dimensions match the box
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(100);
  });

  it("resizes with cover fit", async () => {
    const meta = await resizeAndMeta({ width: 100, height: 100, fit: "cover" });
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(100);
  });

  it("resizes with fill fit (stretches)", async () => {
    const meta = await resizeAndMeta({ width: 50, height: 200, fit: "fill" });
    expect(meta.width).toBe(50);
    expect(meta.height).toBe(200);
  });

  it("resizes with inside fit", async () => {
    const meta = await resizeAndMeta({ width: 100, height: 100, fit: "inside" });
    // inside: same as contain but never enlarges
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(75);
  });

  it("resizes by percentage", async () => {
    const meta = await resizeAndMeta({ percentage: 50 });
    // 50% of 200x150 = 100x75
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(75);
  });

  it("treats 1000 percent as 10x at the product boundary", async () => {
    const meta = await resizeAndMeta({ percentage: 1000 }, TINY, "tiny.png", "image/png");
    expect(meta.width).toBe(10);
    expect(meta.height).toBe(10);
  });

  it("respects withoutEnlargement flag", async () => {
    const meta = await resizeAndMeta({ width: 400, height: 300, withoutEnlargement: true });
    // Should not enlarge beyond original 200x150
    expect(meta.width).toBeLessThanOrEqual(200);
    expect(meta.height).toBeLessThanOrEqual(150);
  });

  it("works with JPEG input", async () => {
    const meta = await resizeAndMeta({ width: 50 }, JPG, "test.jpg", "image/jpeg");
    expect(meta.width).toBe(50);
    expect(meta.height).toBe(50); // 100x100 -> 50x50
  });

  it("works with WebP input", async () => {
    const meta = await resizeAndMeta({ width: 25 }, WEBP, "test.webp", "image/webp");
    expect(meta.width).toBe(25);
    expect(meta.height).toBe(25); // 50x50 -> 25x25
  });

  it("handles HEIC input", { timeout: 120_000 }, async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "photo.heic", contentType: "image/heic", content: HEIC },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.processedSize).toBeGreaterThan(0);
  });

  it("handles 1x1 pixel input", async () => {
    const meta = await resizeAndMeta(
      { width: 10, height: 10, fit: "fill" },
      TINY,
      "tiny.png",
      "image/png",
    );
    expect(meta.width).toBe(10);
    expect(meta.height).toBe(10);
  });

  // ── Validation ───────────────────────────────────────────────────

  it("rejects requests without a file", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/no file/i);
  });

  it("rejects invalid settings JSON", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "not json{{{" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/json/i);
  });

  it("rejects invalid fit value", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ width: 100, fit: "stretch" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/invalid settings/i);
  });

  it("rejects the deterministic oversized percentage before processing", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ percentage: 896202.8004871072 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/less than or equal to 1000/i);
  });

  it("rejects a percentage immediately above the product boundary", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", contentType: "image/png", content: TINY },
      {
        name: "settings",
        content: JSON.stringify({ percentage: 1000.000001 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/less than or equal to 1000/i);
  });

  it("rejects unauthenticated requests", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });

  it("resizes every page of a multi-page TIFF (#4419)", async () => {
    // multipage.tiff is 10 pages of 800x600. Page 1 alone came back before.
    const meta = await resizeAndMeta(
      { percentage: 50 },
      readFixture(fixtures.image.multipageTiff),
      "multipage.tiff",
      "image/tiff",
    );
    expect(meta.format).toBe("tiff");
    expect(meta.pages).toBe(10);
    expect(meta.width).toBe(400);
    expect(meta.height).toBe(300);
  });

  it("names the configured megapixel limit for a 289 MP upload (#4435)", async () => {
    // Only the IHDR is read before the refusal, so a header claiming
    // 17000x17000 stands in for the real 289 MP file. vitest.config.ts sets
    // MAX_MEGAPIXELS=100, which sharp's own 268 MP ceiling used to mask.
    const chunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(typed) >>> 0);
      return Buffer.concat([len, typed, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(17000, 0);
    ihdr.writeUInt32BE(17000, 4);
    ihdr[8] = 8;
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(Buffer.alloc(17001))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "huge.png", contentType: "image/png", content: png },
      { name: "settings", content: JSON.stringify({ percentage: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe(
      "Invalid image: Image exceeds maximum size: 289.0MP (limit: 100MP)",
    );
  });

  // #4403: the 67 MP output cap follows MAX_RESIZE_OUTPUT_PIXELS, so an
  // operator can raise it. These requests stay small by lowering the cap.
  it("refuses an output over a lowered MAX_RESIZE_OUTPUT_PIXELS and names it", async () => {
    env.MAX_RESIZE_OUTPUT_PIXELS = 10_000;

    const res = await postResize({ width: 200, height: 200, fit: "fill" });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/10000 total pixels/);
  });

  it("treats MAX_RESIZE_OUTPUT_PIXELS=0 as no pixel limit", async () => {
    env.MAX_RESIZE_OUTPUT_PIXELS = 0;

    const res = await postResize({ width: 200, height: 200, fit: "fill" });

    expect(res.statusCode).toBe(200);
  });

  it("accepts an output over the default cap when MAX_RESIZE_OUTPUT_PIXELS is raised", async () => {
    // 40,000 pixels, just over the 10,000 cap set above and under a raised one.
    env.MAX_RESIZE_OUTPUT_PIXELS = 10_000;
    expect((await postResize({ width: 200, height: 200, fit: "fill" })).statusCode).toBe(400);

    env.MAX_RESIZE_OUTPUT_PIXELS = 50_000;
    expect((await postResize({ width: 200, height: 200, fit: "fill" })).statusCode).toBe(200);
  });
});

describe("Resize social media presets (#1071)", () => {
  it.each(SOCIAL_MEDIA_PRESETS)("$id covers to its platform canvas", async (preset) => {
    const meta = await resizeAndMeta({ preset: preset.id });
    expect(meta.width).toBe(preset.width);
    expect(meta.height).toBe(preset.height);
  });

  it("pads a contain preset with the requested background colour", async () => {
    const { meta, buffer } = await resizeWithResult({
      preset: "instagram-post-square",
      fit: "contain",
      background: "#ff0000",
    });

    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(1080);

    const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
    // 200x150 source in a square canvas leaves a band top and bottom, so the
    // first pixel is padding, not source.
    expect([...data.subarray(0, info.channels)]).toEqual(
      info.channels === 4 ? [255, 0, 0, 255] : [255, 0, 0],
    );
  });

  it("rejects a preset mixed with explicit dimensions", async () => {
    const res = await postResize({ preset: "instagram-story", width: 100 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/preset sets the size/i);
  });

  it("rejects an unknown preset", async () => {
    const res = await postResize({ preset: "myspace-top-eight" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/Unknown preset/i);
  });
});

describe("Resize physical units (#1063)", () => {
  it("converts a centimetre box to pixels and writes the density tag", async () => {
    const meta = await resizeAndMeta({
      width: 3.5,
      height: 4.5,
      unit: "cm",
      dpi: 300,
      fit: "fill",
    });
    // 3.5 cm and 4.5 cm at 300 DPI, rounded per physicalToPixels.
    expect(meta.width).toBe(413);
    expect(meta.height).toBe(531);
    expect(meta.density).toBe(300);
  });

  it("converts inches at the requested DPI", async () => {
    const meta = await resizeAndMeta({
      width: 2,
      height: 2,
      unit: "in",
      dpi: 150,
      fit: "fill",
    });
    expect(meta.width).toBe(300);
    expect(meta.height).toBe(300);
    expect(meta.density).toBe(150);
  });

  it("defaults to 300 DPI and derives the other side from the aspect ratio", async () => {
    // 2.54 cm is exactly 1 inch, 300 px wide; the 200x150 source gives 225 tall.
    const meta = await resizeAndMeta({ width: 2.54, unit: "cm" });
    expect(meta.width).toBe(300);
    expect(meta.height).toBe(225);
    expect(meta.density).toBe(300);
  });

  it("leaves a pixel-mode output without a density tag", async () => {
    const meta = await resizeAndMeta({ width: 100 });
    expect(meta.density).toBeUndefined();
  });

  it("rejects a physical unit combined with percentage", async () => {
    const res = await postResize({ width: 3.5, unit: "cm", percentage: 50 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/physical unit/i);
  });

  it("rejects a physical unit combined with a preset", async () => {
    const res = await postResize({ preset: "instagram-story", unit: "cm", dpi: 300 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/physical unit/i);
  });

  it("requires a width or height in physical mode", async () => {
    const res = await postResize({ unit: "cm", dpi: 300 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/at least one of width, height/i);
  });

  it("rejects a converted side over the per-side pixel ceiling", async () => {
    // 100 in at 300 DPI is 30,000 px, over MAX_RESIZE_OUTPUT_DIMENSION.
    const res = await postResize({ width: 100, unit: "in", dpi: 300 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/16383/);
  });

  it("rejects a converted box over the total pixel cap", async () => {
    // 80 x 80 cm at 300 DPI is 9449 x 9449 px, over the 67 MP default cap.
    const res = await postResize({ width: 80, height: 80, unit: "cm", dpi: 300 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).details).toMatch(/pixel/i);
  });

  it("refuses physical mode for an animated APNG instead of rebuilding its frames", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const res = await postResize({ width: 3.5, unit: "cm", dpi: 300 }, apng);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("INVALID_SETTINGS");
    expect(JSON.parse(res.body).error).toMatch(/animated/i);
  });

  it("refuses physical mode for a multi-page TIFF", async () => {
    const tiff = readFixture(fixtures.image.multipageTiff);
    const res = await postResize(
      { width: 3.5, unit: "cm", dpi: 300 },
      tiff,
      "pages.tiff",
      "image/tiff",
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("INVALID_SETTINGS");
    expect(JSON.parse(res.body).error).toMatch(/multi-page/i);
  });

  it("refuses physical mode when the output format cannot store a density", async () => {
    const res = await postResize(
      { width: 2, unit: "in", dpi: 300 },
      WEBP,
      "photo.webp",
      "image/webp",
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("DPI_UNSUPPORTED_FORMAT");
  });
});
