/**
 * Integration tests for the image-dpi tool (/api/v1/tools/image/image-dpi).
 *
 * Covers both outcomes the panel offers (change the tag only, resample the
 * pixels), the reported input DPI, preservation of the rest of the metadata,
 * the formats that cannot carry a resolution, and schema validation.
 */

import { parseExif } from "@snapotter/image-engine";
import { MAX_IMAGE_DPI } from "@snapotter/shared";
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
const JPG_72 = readFixture(fixtures.image.base.jpg100);
const EXIF_JPG = readFixture(fixtures.image.exifGps);
const WEBP = readFixture(fixtures.image.base.webp50);
const MULTIPAGE_TIFF = readFixture(fixtures.image.multipageTiff);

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

async function run(
  file: { filename: string; contentType: string; content: Buffer },
  settings: Record<string, unknown>,
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: file.filename, contentType: file.contentType, content: file.content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/tools/image/image-dpi",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
  return res;
}

async function download(url: string): Promise<Buffer> {
  const res = await app.inject({
    method: "GET",
    url,
    headers: { authorization: `Bearer ${adminToken}` },
  });
  expect(res.statusCode).toBe(200);
  return res.rawPayload;
}

describe("Image DPI", () => {
  it("changes only the tag on a PNG: pixels stay, density is written, input DPI is reported", async () => {
    const res = await run(
      { filename: "photo.png", contentType: "image/png", content: PNG },
      { dpi: 300, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    expect(result.inputDpi).toBeNull();
    expect(result.dpi).toBe(300);
    expect(result.resampled).toBe(false);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(150);
    expect(meta.density).toBe(300);
  });

  it("resamples pixels to keep the physical size when the input carries a DPI", async () => {
    // The 100x100 fixture is tagged 72 DPI, so 300 DPI at the same print size
    // is 300 / 72 times the pixels.
    const res = await run(
      { filename: "photo.jpg", contentType: "image/jpeg", content: JPG_72 },
      { dpi: 300, mode: "resample" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    expect(result.inputDpi).toBe(72);
    expect(result.dpi).toBe(300);
    expect(result.resampled).toBe(true);
    expect(result.width).toBe(417);
    expect(result.height).toBe(417);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(417);
    expect(meta.height).toBe(417);
    expect(meta.density).toBe(300);
  });

  it("cannot resample an image with no DPI, so it keeps the pixels and stamps the value", async () => {
    const res = await run(
      { filename: "photo.png", contentType: "image/png", content: PNG },
      { dpi: 600, mode: "resample" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    expect(result.inputDpi).toBeNull();
    expect(result.resampled).toBe(false);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(150);
    expect(meta.density).toBe(600);
  });

  it("lowers an existing density without touching the pixels in tag-only mode", async () => {
    const res = await run(
      { filename: "photo.jpg", contentType: "image/jpeg", content: JPG_72 },
      { dpi: 150, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.inputDpi).toBe(72);
    expect(result.resampled).toBe(false);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(100);
    expect(meta.density).toBe(150);
  });

  it("keeps EXIF while writing the density", async () => {
    const res = await run(
      { filename: "exif.jpg", contentType: "image/jpeg", content: EXIF_JPG },
      { dpi: 300, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect(meta.density).toBe(300);
    expect(meta.exif).toBeTruthy();
    const parsed = parseExif(meta.exif as Buffer);
    expect(parsed.image).toBeDefined();
  });

  it("reports the new DPI through the info tool", async () => {
    const res = await run(
      { filename: "photo.png", contentType: "image/png", content: PNG },
      { dpi: 300, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(200);
    const out = await download(JSON.parse(res.body).downloadUrl);

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "photo.png", contentType: "image/png", content: out },
    ]);
    const info = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/info",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
    expect(info.statusCode).toBe(200);
    expect(JSON.parse(info.body).density).toBe(300);
  });

  it("refuses a format that cannot store a print resolution", async () => {
    const res = await run(
      { filename: "photo.webp", contentType: "image/webp", content: WEBP },
      { dpi: 300 },
    );
    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.code).toBe("DPI_UNSUPPORTED_FORMAT");
    expect(result.error).toContain("cannot store a print resolution");
  });

  it("keeps every page of a multi-page TIFF when it only changes the tag", async () => {
    const res = await run(
      { filename: "pages.tiff", contentType: "image/tiff", content: MULTIPAGE_TIFF },
      { dpi: 300, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.resampled).toBe(false);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect(meta.pages).toBe(10);
    expect(meta.density).toBe(300);
  });

  it("refuses an animated APNG instead of flattening it to one frame", async () => {
    const apng = readFixture(fixtures.image.animated.apng);
    const res = await run(
      { filename: "animated.png", contentType: "image/png", content: apng },
      { dpi: 300, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("MULTI_FRAME_UNSUPPORTED");
  });

  it("refuses a multi-page TIFF whose pages differ in size instead of dropping pages", async () => {
    const mixed = readFixture(fixtures.image.edge.multipageMixedSizesTiff);
    const res = await run(
      { filename: "mixed.tiff", contentType: "image/tiff", content: mixed },
      { dpi: 300, mode: "metadataOnly" },
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("IMAGE_UNDECODABLE");
  });

  it("refuses to resample a multi-page TIFF and says to change the tag only", async () => {
    const res = await run(
      { filename: "pages.tiff", contentType: "image/tiff", content: MULTIPAGE_TIFF },
      { dpi: 300, mode: "resample" },
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain("multi-page");
  });

  it("rejects a DPI outside the accepted range", async () => {
    for (const dpi of [0, -1, MAX_IMAGE_DPI + 1]) {
      const res = await run(
        { filename: "photo.png", contentType: "image/png", content: PNG },
        { dpi },
      );
      expect(res.statusCode, `dpi ${dpi}`).toBe(400);
    }
  });

  it("rejects an unknown mode", async () => {
    const res = await run(
      { filename: "photo.png", contentType: "image/png", content: PNG },
      { dpi: 300, mode: "stretch" },
    );
    expect(res.statusCode).toBe(400);
  });

  it("defaults to 300 DPI and the tag-only mode", async () => {
    const res = await run({ filename: "photo.png", contentType: "image/png", content: PNG }, {});
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.dpi).toBe(300);
    expect(result.resampled).toBe(false);

    const out = await download(result.downloadUrl);
    expect((await sharp(out).metadata()).density).toBe(300);
  });
});
