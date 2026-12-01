/**
 * Integration tests for the svg-to-raster tool.
 *
 * Renders SVG files to raster images (PNG, JPG, WebP, etc.). Custom route
 * that validates SVG input separately from the standard image validation.
 */

import AdmZip from "adm-zip";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../../../apps/api/src/db/index.js";
import { encodeHeic } from "../../../../apps/api/src/lib/heic-converter.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { expectOutcome } from "../../../helpers/response-oracle.js";
import {
  buildTestApp,
  createMultipartPayload,
  createUserAndLogin,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const SVG = readFixture(fixtures.image.base.svg100);
const PNG = readFixture(fixtures.image.base.png200);

// heif-enc can decode without an HEVC encoder, so a decode-side check cannot
// tell whether HEIF output works. Encode once and gate on the real result.
const hasHeifEncoder = await encodeHeic(PNG).then(
  () => true,
  () => false,
);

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

describe("svg-to-raster", () => {
  it("converts SVG to PNG with default settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    expect(json.jobId).toBeDefined();
    expect(json.processedSize).toBeGreaterThan(0);
  });

  it("output is a valid raster image", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);

    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(dlRes.statusCode).toBe(200);
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBeGreaterThan(0);
    expect(meta.height).toBeGreaterThan(0);
  });

  it("respects custom width override", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ width: 200 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.width).toBeLessThanOrEqual(200);
  });

  it("respects custom height override", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ height: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.height).toBeLessThanOrEqual(50);
  });

  it.each(["png", "jpg", "webp"] as const)(
    "converts to output format: %s",
    async (outputFormat) => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ outputFormat }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      const json = JSON.parse(res.body);
      const dlRes = await app.inject({
        method: "GET",
        url: json.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
      const expectedFormat = outputFormat === "jpg" ? "jpeg" : outputFormat;
      expect(meta.format).toBe(expectedFormat);
    },
  );

  it("respects DPI setting", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 72 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
  });

  describe("pt-sized SVG renders at physical size times DPI (#4423)", () => {
    // 640pt x 426pt potrace output. libvips scales physical units by
    // (dpi/72)^2 when handed a density, which made this 11111x7396 at 300.
    const PT_SVG = readFixture(fixtures.image.formats("svg"));

    async function renderedSize(url: string, settings: Record<string, unknown>) {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "sample.svg", contentType: "image/svg+xml", content: PT_SVG },
        { name: "settings", content: JSON.stringify(settings) },
      ]);
      const res = await app.inject({
        method: "POST",
        url,
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });
      expect(res.statusCode).toBe(200);
      const dlRes = await app.inject({
        method: "GET",
        url: JSON.parse(res.body).downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(dlRes.statusCode).toBe(200);
      const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
      return [meta.width, meta.height];
    }

    it("renders 2667x1775 at the default 300 DPI", async () => {
      expect(await renderedSize("/api/v1/tools/image/svg-to-raster", {})).toEqual([2667, 1775]);
    });

    it("renders 640x426 at 72 DPI", async () => {
      expect(await renderedSize("/api/v1/tools/image/svg-to-raster", { dpi: 72 })).toEqual([
        640, 426,
      ]);
    });

    it("renders 2667x1775 through the svg-to-png preset", async () => {
      expect(await renderedSize("/api/v1/tools/image/svg-to-png", {})).toEqual([2667, 1775]);
    });

    it("renders 2667x1775 through the convert tool's 300 DPI SVG path", async () => {
      expect(await renderedSize("/api/v1/tools/image/convert", { format: "png" })).toEqual([
        2667, 1775,
      ]);
    });
  });

  it("applies background color", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ backgroundColor: "#FF0000" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
  });

  it("rejects request without a file", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toContain("No SVG file");
  });

  it("rejects non-SVG file", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toContain("not a valid SVG");
  });

  it("rejects invalid settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 5 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  // ── Extended coverage: size, DPI, bg, formats, batch, complex SVGs ─

  it("respects both width and height together", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ width: 300, height: 300 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    // fit: inside means both w and h <= requested
    expect(meta.width).toBeLessThanOrEqual(300);
    expect(meta.height).toBeLessThanOrEqual(300);
  });

  it("uses high DPI (600) for detailed rendering", async () => {
    const { body: body72, contentType: ct72 } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 72 }) },
    ]);
    const { body: body600, contentType: ct600 } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 600 }) },
    ]);

    const res72 = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": ct72 },
      body: body72,
    });
    const res600 = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": ct600 },
      body: body600,
    });

    expect(res72.statusCode).toBe(200);
    expect(res600.statusCode).toBe(200);

    const dl72 = await app.inject({
      method: "GET",
      url: JSON.parse(res72.body).downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const dl600 = await app.inject({
      method: "GET",
      url: JSON.parse(res600.body).downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta72 = await sharp(Buffer.from(dl72.rawPayload)).metadata();
    const meta600 = await sharp(Buffer.from(dl600.rawPayload)).metadata();
    // 600 DPI should produce a larger image than 72 DPI
    expect((meta600.width ?? 0) * (meta600.height ?? 0)).toBeGreaterThan(
      (meta72.width ?? 0) * (meta72.height ?? 0),
    );
  });

  it("applies opaque background color and flattens alpha", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ backgroundColor: "#00FF00" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
  });

  it("converts to tiff format and preserves 4-channel alpha on transparent SVGs (#3113)", async () => {
    const transparentSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect x="8" y="8" width="12" height="12" fill="#c82828"/></svg>',
    );

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: transparentSvg },
      { name: "settings", content: JSON.stringify({ outputFormat: "tiff", dpi: 72 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    // TIFF is non-previewable, so previewUrl should exist
    expect(json.previewUrl).toBeDefined();

    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(dlRes.statusCode).toBe(200);
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("tiff");
    expect(meta.channels).toBe(4);
    expect(meta.hasAlpha).toBe(true);

    const { data, info } = await sharp(Buffer.from(dlRes.rawPayload))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[(2 * info.width + 2) * info.channels + 3]).toBe(0);
    const bodyIdx = (14 * info.width + 14) * info.channels;
    expect([data[bodyIdx], data[bodyIdx + 1], data[bodyIdx + 2], data[bodyIdx + 3]]).toEqual([
      200, 40, 40, 255,
    ]);

    const { body: batchBody, contentType: batchCt } = createMultipartPayload([
      { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: transparentSvg },
      { name: "settings", content: JSON.stringify({ outputFormat: "tiff", dpi: 72 }) },
    ]);
    const batchRes = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster/batch",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": batchCt },
      body: batchBody,
    });
    expect(batchRes.statusCode).toBe(200);
    const zip = new AdmZip(batchRes.rawPayload);
    const entry = zip.getEntry("a.tiff");
    expect(entry).toBeDefined();
    const batchMeta = await sharp(entry?.getData()).metadata();
    expect(batchMeta.format).toBe("tiff");
    expect(batchMeta.channels).toBe(4);
    expect(batchMeta.hasAlpha).toBe(true);
    const { data: batchData, info: batchInfo } = await sharp(entry?.getData())
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(batchData[(2 * batchInfo.width + 2) * batchInfo.channels + 3]).toBe(0);
  });

  describe("jpg output of a transparent SVG (#4420)", () => {
    const blackOnTransparent = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect x="8" y="8" width="12" height="12" fill="#000"/></svg>',
    );

    async function renderJpg(url: string, settings: Record<string, unknown>) {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "art.svg",
          contentType: "image/svg+xml",
          content: blackOnTransparent,
        },
        { name: "settings", content: JSON.stringify({ dpi: 72, ...settings }) },
      ]);
      const res = await app.inject({
        method: "POST",
        url,
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });
      expect(res.statusCode).toBe(200);
      const dlRes = await app.inject({
        method: "GET",
        url: JSON.parse(res.body).downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(dlRes.statusCode).toBe(200);
      const { data, info } = await sharp(Buffer.from(dlRes.rawPayload))
        .raw()
        .toBuffer({ resolveWithObject: true });
      const pixel = (x: number, y: number) => {
        const i = (y * info.width + x) * info.channels;
        return [data[i], data[i + 1], data[i + 2]];
      };
      return { background: pixel(2, 2), artwork: pixel(14, 14) };
    }

    function expectNear(actual: number[], expected: number[]) {
      for (let c = 0; c < 3; c++) expect(Math.abs(actual[c] - expected[c])).toBeLessThanOrEqual(8);
    }

    it("flattens onto white by default on svg-to-raster", async () => {
      const { background, artwork } = await renderJpg("/api/v1/tools/image/svg-to-raster", {
        outputFormat: "jpg",
      });
      expectNear(background, [255, 255, 255]);
      expectNear(artwork, [0, 0, 0]);
    });

    it("flattens onto white by default on the svg-to-jpg preset", async () => {
      const { background, artwork } = await renderJpg("/api/v1/tools/image/svg-to-jpg", {});
      expectNear(background, [255, 255, 255]);
      expectNear(artwork, [0, 0, 0]);
    });

    it("still honours an explicit background colour", async () => {
      const { background } = await renderJpg("/api/v1/tools/image/svg-to-raster", {
        outputFormat: "jpg",
        backgroundColor: "#00FF00",
      });
      expectNear(background, [0, 255, 0]);
    });
  });

  it("converts to gif format", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "gif" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("gif");
  });

  it("converts to avif format", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "avif" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("heif");
  });

  it("converts a complex SVG with gradients and filters", async () => {
    const COMPLEX_SVG = readFixture(fixtures.image.svgLogo);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "logo.svg", contentType: "image/svg+xml", content: COMPLEX_SVG },
      { name: "settings", content: JSON.stringify({ width: 800 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    expect(json.processedSize).toBeGreaterThan(0);
  });

  it("converts a QR code SVG (complex path)", async () => {
    const QR_SVG = readFixture(fixtures.image.code.qrSvg);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "qr.svg", contentType: "image/svg+xml", content: QR_SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png", dpi: 300 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBeGreaterThan(0);
  });

  it("combines width, DPI, background color, and quality", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      {
        name: "settings",
        content: JSON.stringify({
          width: 500,
          dpi: 150,
          backgroundColor: "#FFFFFF",
          outputFormat: "jpg",
          quality: 95,
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBeLessThanOrEqual(500);
  });

  it("strips .svg from output filename", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "my-icon.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    // downloadUrl should contain my-icon.png, not my-icon.svg.png
    expect(json.downloadUrl).toContain("my-icon.png");
    expect(json.downloadUrl).not.toContain(".svg.png");
  });

  it("returns originalSize and processedSize", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.originalSize).toBeGreaterThan(0);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.jobId).toBeDefined();
  });

  it("rejects DPI above maximum (2400)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 3000 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects invalid JSON in settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: "{{bad json" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/json/i);
  });

  it("rejects unauthenticated requests", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });

  // ── Batch endpoint coverage ────────────────────────────────────────

  describe("batch", () => {
    it("keeps index alignment when an upload is empty (issue #645)", async () => {
      // The client pairs results with its own file list by index, so a
      // dropped zero-byte part would pin this SVG's output to the empty slot.
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "empty.svg",
          contentType: "image/svg+xml",
          content: Buffer.alloc(0),
        },
        { name: "file", filename: "real.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
      expect(fileResults["0"]).toBeUndefined();
      expect(fileResults["1"]).toMatch(/real/);
    });

    it("converts multiple SVGs in a single batch request", async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
        { name: "file", filename: "b.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/zip");
    });

    it("rejects batch with no SVG files", async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "settings", content: JSON.stringify({}) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(400);
      const json = JSON.parse(res.body);
      expect(json.error).toMatch(/no svg/i);
    });

    it("handles a batch with non-SVG files (skips them, processes valid ones)", async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "good.svg", contentType: "image/svg+xml", content: SVG },
        { name: "file", filename: "bad.png", contentType: "image/png", content: PNG },
        { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      // Should still succeed -- one valid SVG processed, one non-SVG skipped
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/zip");
    });

    it("returns 422 when all batch files fail", async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "bad.png", contentType: "image/png", content: PNG },
        { name: "settings", content: JSON.stringify({}) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(422);
      const json = JSON.parse(res.body);
      expect(json.error).toMatch(/all files failed/i);
    });

    it("batch converts complex SVGs to webp format", async () => {
      const COMPLEX_SVG = readFixture(fixtures.image.svgLogo);
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "logo.svg", contentType: "image/svg+xml", content: COMPLEX_SVG },
        { name: "file", filename: "simple.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ outputFormat: "webp", quality: 80 }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/zip");
      expect(res.headers["x-job-id"]).toBeDefined();
    });

    it("batch accepts clientJobId", async () => {
      const clientJobId = "test-client-job-123";
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({}) },
        { name: "clientJobId", content: clientJobId },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["x-job-id"]).toBe(clientJobId);
    });

    it("batch rejects invalid settings", async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ dpi: 1 }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(400);
    });

    it("batch rejects invalid JSON in settings", async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: "{{not json" },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(400);
      const json = JSON.parse(res.body);
      expect(json.error).toMatch(/json/i);
    });
  });

  // ── Branch coverage: HEIF output with preview (line 363, 404) ───────

  it.skipIf(!hasHeifEncoder)(
    "converts to heif format and generates a preview",
    { timeout: 120_000 },
    async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ outputFormat: "heif" }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      const json = JSON.parse(res.body);
      expect(json.downloadUrl).toBeDefined();
      // HEIF is non-previewable, so previewUrl should be generated
      expect(json.previewUrl).toBeDefined();

      // Download the preview and verify it is a webp image
      if (json.previewUrl) {
        const previewRes = await app.inject({
          method: "GET",
          url: json.previewUrl,
          headers: { authorization: `Bearer ${adminToken}` },
        });
        expect(previewRes.statusCode).toBe(200);
        const meta = await sharp(Buffer.from(previewRes.rawPayload)).metadata();
        expect(meta.format).toBe("webp");
      }
    },
  );

  // ── Branch coverage: TIFF preview generation (non-previewable) ──────

  it("converts to tiff format and generates a webp preview", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "tiff" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    expect(json.previewUrl).toBeDefined();

    if (json.previewUrl) {
      const previewRes = await app.inject({
        method: "GET",
        url: json.previewUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(previewRes.statusCode).toBe(200);
      const meta = await sharp(Buffer.from(previewRes.rawPayload)).metadata();
      expect(meta.format).toBe("webp");
      // Preview is resized to fit within 1200x1200
      expect(meta.width).toBeLessThanOrEqual(1200);
      expect(meta.height).toBeLessThanOrEqual(1200);
    }
  });

  // ── Branch coverage: no previewUrl for previewable formats ──────────

  it("does not generate previewUrl for previewable formats (png)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    // PNG is previewable, no preview URL should be set
    expect(json.previewUrl).toBeUndefined();
  });

  // ── Branch coverage: transparent bg default (line 404 area) ─────────

  it("converts with default transparent background (no flatten)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      {
        name: "settings",
        content: JSON.stringify({ outputFormat: "png", backgroundColor: "#00000000" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("png");
    expect(meta.channels).toBe(4); // Alpha channel preserved
  });

  // ── Branch coverage: batch with duplicate filenames ─────────────────

  it("batch handles duplicate SVG filenames by deduplicating", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "icon.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "icon.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster/batch",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    // X-File-Results should contain deduplicated names
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    const filenames = Object.values(fileResults) as string[];
    // Filenames should be unique
    expect(new Set(filenames).size).toBe(filenames.length);
  });

  // ── Branch coverage: batch with heif output ─────────────────────────

  it("batch converts SVGs to tiff format", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "b.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "tiff" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster/batch",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
  });

  // ── Branch coverage: invalid SVG content triggers conversion error ─

  it("returns 422 for malformed SVG that passes isSvgBuffer but fails Sharp", async () => {
    // An SVG with broken XML structure that passes initial check but may fail conversion
    const brokenSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><invalid-element/></svg>',
    );
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "broken.svg", contentType: "image/svg+xml", content: brokenSvg },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // Either succeeds (Sharp handles unknown elements gracefully) or returns 422
    expectOutcome(res, [200, 422]);
  });

  // ── Branch coverage: width exceeding max rejects ───────────────────

  it("rejects width exceeding maximum (65536)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ width: 70000 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  // ── Branch coverage: height exceeding max rejects ──────────────────

  it("rejects height exceeding maximum (65536)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ height: 70000 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  // ── Branch coverage: quality at boundary values ────────────────────

  it("accepts quality at minimum (1)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "jpg", quality: 1 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
  });

  // ── Branch coverage: quality above max rejects ─────────────────────

  it("rejects quality above maximum (100)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ quality: 101 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  // ── Branch coverage: invalid outputFormat rejects ──────────────────

  it("rejects invalid output format", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "bmp" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  // ── Branch coverage: batch with heif output ────────────────────────

  it.skipIf(!hasHeifEncoder)(
    "batch converts SVGs to heif format",
    { timeout: 120_000 },
    async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
        { name: "file", filename: "b.svg", contentType: "image/svg+xml", content: SVG },
        { name: "settings", content: JSON.stringify({ outputFormat: "heif" }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster/batch",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/zip");
    },
  );

  // ── Branch coverage: batch with 5+ SVG files ──────────────────────

  it("batch converts 5+ SVG files", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "b.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "c.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "d.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "e.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster/batch",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(Object.keys(fileResults).length).toBe(5);
  });

  // ── Branch coverage: SVG without .svg extension ────────────────────

  it("handles SVG file without .svg extension in filename", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "icon", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    expect(json.processedSize).toBeGreaterThan(0);
  });

  // ── JXL output format ──────────────────────────────────────────────

  it("converts to jxl format and generates a webp preview (#3179)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "jxl", quality: 75 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // JXL encoding requires cjxl or an ImageMagick JXL delegate
    expectOutcome(res, [200, 422]);
    if (res.statusCode === 200) {
      const json = JSON.parse(res.body);
      expect(json.downloadUrl).toBeDefined();
      expect(json.processedSize).toBeGreaterThan(0);
      expect(json.previewUrl).toBe(`/api/v1/download/${json.jobId}/preview.webp`);

      const previewRes = await app.inject({
        method: "GET",
        url: json.previewUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(previewRes.statusCode).toBe(200);
      const meta = await sharp(Buffer.from(previewRes.rawPayload)).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBeLessThanOrEqual(1200);
      expect(meta.height).toBeLessThanOrEqual(1200);
    }
  });

  // ── SVG with no viewBox or dimensions ─────────────────────────────

  it("handles a minimal SVG with no viewBox attribute", async () => {
    const minimalSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40" fill="red"/></svg>',
    );
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "minimal.svg", contentType: "image/svg+xml", content: minimalSvg },
      { name: "settings", content: JSON.stringify({ outputFormat: "png", width: 200 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // May succeed or fail depending on Sharp's SVG handling
    expectOutcome(res, [200, 422]);
  });

  // ── Branch coverage: heif + background color combination ───────────

  it.skipIf(!hasHeifEncoder)(
    "converts to heif format with background color applied",
    { timeout: 120_000 },
    async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
        {
          name: "settings",
          content: JSON.stringify({ outputFormat: "heif", backgroundColor: "#FF0000" }),
        },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/svg-to-raster",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(200);
      const json = JSON.parse(res.body);
      expect(json.downloadUrl).toBeDefined();
      expect(json.previewUrl).toBeDefined();
    },
  );

  // ── SVGZ (compressed SVG) input ──────────────────────────────────

  it("converts a SVGZ (compressed SVG) to PNG", async () => {
    const SVGZ = readFixture(fixtures.image.formats("svgz"));
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "icon.svgz", contentType: "image/svg+xml", content: SVGZ },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    expect(json.processedSize).toBeGreaterThan(0);

    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meta = await sharp(Buffer.from(dlRes.rawPayload)).metadata();
    expect(meta.format).toBe("png");
  });

  // ── DPI at minimum (36) ──────────────────────────────────────────

  it("accepts DPI at minimum boundary (36)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 36 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
  });

  // ── DPI below minimum rejects ────────────────────────────────────

  it("rejects DPI below minimum (35)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 35 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  // ── Width at minimum (1) ─────────────────────────────────────────

  it("accepts width at minimum (1)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ width: 1 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
  });

  // ── Height at minimum (1) ────────────────────────────────────────

  it("accepts height at minimum (1)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ height: 1 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
  });

  // ── DPI at max boundary (2400) ───────────────────────────────────

  it("accepts DPI at maximum boundary (2400)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ dpi: 2400, width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
  });

  // ── Batch with SVGZ input ────────────────────────────────────────

  it("batch converts SVGZ files to PNG", async () => {
    const SVGZ = readFixture(fixtures.image.formats("svgz"));
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.svgz", contentType: "image/svg+xml", content: SVGZ },
      { name: "file", filename: "b.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: JSON.stringify({ outputFormat: "png" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/svg-to-raster/batch",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
  });
});

describe("svg-to-raster batch reserves its job id (#1686)", () => {
  let owner: { token: string; userId: string };

  beforeAll(async () => {
    owner = await createUserAndLogin(app, "svgbatchowner");
  });

  function postBatch(
    toolId: string,
    opts: { clientJobId: string; token?: string; settings?: string },
  ) {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.svg", contentType: "image/svg+xml", content: SVG },
      { name: "file", filename: "b.svg", contentType: "image/svg+xml", content: SVG },
      { name: "settings", content: opts.settings ?? JSON.stringify({}) },
      { name: "clientJobId", content: opts.clientJobId },
    ]);
    return app.inject({
      method: "POST",
      url: `/api/v1/tools/image/${toolId}/batch`,
      headers: { authorization: `Bearer ${opts.token ?? adminToken}`, "content-type": contentType },
      body,
    });
  }

  async function readRow(id: string) {
    const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id));
    return row;
  }

  /** The terminal frame is persisted fire and forget, so poll for it. */
  async function readSettledRow(id: string) {
    for (let i = 0; i < 100; i++) {
      const row = await readRow(id);
      if (row?.status === "completed" || row?.status === "failed") return row;
      await new Promise((r) => setTimeout(r, 50));
    }
    return readRow(id);
  }

  it("records the run under the requesting user, with no tool id", async () => {
    const clientJobId = "svg-batch-1686-owned";
    const res = await postBatch("svg-to-raster", { clientJobId, token: owner.token });
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);

    const row = await readSettledRow(clientJobId);
    expect(row?.userId).toBe(owner.userId);
    expect(row?.type).toBe("batch");
    // A tool id would make reconciliation treat this inline run as queued work.
    expect(row?.toolId).toBeNull();
    expect(row?.status).toBe("completed");
  });

  it("answers 409 for a clientJobId that names another user's job, and leaves that job alone", async () => {
    const victimId = "svg-batch-1686-victim";
    await db.insert(schema.jobs).values({
      id: victimId,
      userId: owner.userId,
      toolId: "resize",
      type: "tool",
      status: "processing",
      inputRefs: [],
    });
    const before = await readRow(victimId);

    const res = await postBatch("svg-to-raster", { clientJobId: victimId });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(409);
    expect(res.json()).toMatchObject({ code: "CONFLICT" });

    // Progress writes are fire and forget, so give a stray one time to land
    // before checking that none did.
    await new Promise((r) => setTimeout(r, 200));
    expect(await readRow(victimId)).toEqual(before);
  });

  it("answers 409 when a client reuses the id of its own finished run", async () => {
    const clientJobId = "svg-batch-1686-reused";
    const first = await postBatch("svg-to-raster", { clientJobId, token: owner.token });
    expect(first.statusCode, first.body.slice(0, 300)).toBe(200);
    const settled = await readSettledRow(clientJobId);
    expect(settled?.status).toBe("completed");

    const second = await postBatch("svg-to-raster", { clientJobId, token: owner.token });
    expect(second.statusCode, second.body.slice(0, 300)).toBe(409);

    await new Promise((r) => setTimeout(r, 200));
    expect(await readRow(clientJobId)).toEqual(settled);
  });

  // The presets register the same batch handler under their own ids.
  it("reserves the id on a preset route too", async () => {
    const victimId = "svg-batch-1686-preset-victim";
    await db.insert(schema.jobs).values({
      id: victimId,
      userId: owner.userId,
      type: "batch",
      status: "completed",
      inputRefs: [],
    });
    const before = await readRow(victimId);

    const res = await postBatch("svg-to-png", { clientJobId: victimId });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(409);
    await new Promise((r) => setTimeout(r, 200));
    expect(await readRow(victimId)).toEqual(before);
  });

  // The reservation comes after validation, so a rejected request leaves no
  // row behind to block the client's corrected retry under the same id.
  it("leaves no row behind when the settings are rejected", async () => {
    const clientJobId = "svg-batch-1686-bad-settings";
    const res = await postBatch("svg-to-raster", {
      clientJobId,
      token: owner.token,
      settings: JSON.stringify({ outputFormat: "bmp" }),
    });
    expect(res.statusCode).toBe(400);

    await new Promise((r) => setTimeout(r, 200));
    expect(await readRow(clientJobId)).toBeUndefined();
  });
});
