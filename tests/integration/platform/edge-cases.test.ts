/**
 * Edge-case integration tests for the SnapOtter image API.
 *
 * Tests unusual but valid inputs: empty files, tiny images, wrong extensions,
 * extreme filenames, missing/empty settings, and unknown fields.
 */

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const PNG_200x150 = readFixture(fixtures.image.base.png200);
const PNG_1x1 = readFixture(fixtures.image.edge.px1);

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------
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

// ═══════════════════════════════════════════════════════════════════════════
// ZERO-BYTE AND EMPTY FILES
// ═══════════════════════════════════════════════════════════════════════════
describe("Zero-byte / empty file uploads", () => {
  it("rejects a zero-byte file with 400", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "empty.png", content: Buffer.alloc(0), contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid image: File is empty");
  });

  it("rejects a null-byte-only buffer with 400", async () => {
    const nullBuffer = Buffer.alloc(1024); // all zeroes
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "nulls.png", content: nullBuffer, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid image: File contains no image data");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 1x1 PIXEL IMAGE: MINIMUM DIMENSION
// ═══════════════════════════════════════════════════════════════════════════
describe("1x1 pixel image handling", () => {
  it("resizes a 1x1 image without crashing", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ width: 50, height: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/tiny_resize\.png$/);
  });

  it("crops a 1x1 image gracefully", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ left: 0, top: 0, width: 1, height: 1 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/crop",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // 0 + 1 <= 1 passes the crop bounds check and returns a 1x1 PNG
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toContain(".png");
  });

  it("rotates a 1x1 image gracefully", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ angle: 90 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/rotate",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/tiny_rotate\.png$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// WRONG EXTENSION: FORMAT DETECTION
// ═══════════════════════════════════════════════════════════════════════════
describe("Wrong file extension (magic byte detection)", () => {
  it("detects actual PNG format when filename says .jpg", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "actually-a-png.jpg",
        content: PNG_200x150,
        contentType: "image/jpeg",
      },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Should detect PNG via magic bytes and process successfully
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/actually-a-png_resize\.png$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// EXTREME FILENAMES
// ═══════════════════════════════════════════════════════════════════════════
describe("Extreme filenames", () => {
  it("handles a 500-character filename without crashing", async () => {
    const longName = `${"a".repeat(490)}.png`;
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: longName, content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    const outFilename = decodeURIComponent(json.downloadUrl.split("/").pop() ?? "");
    const sanitizedFilename = outFilename.replace(/_resize(?=\.png$)/, "");
    expect(Buffer.byteLength(sanitizedFilename, "utf8")).toBe(200);
    expect(outFilename).toBe(`${"a".repeat(196)}_resize.png`);
  });

  it("handles a Unicode filename without crashing", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "画像テスト.png", content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    const outFilename = decodeURIComponent(json.downloadUrl.split("/").pop() ?? "");
    expect(outFilename).toBe("画像テスト_resize.png");
  });

  it("handles special characters in filename", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "test file (1) [copy].png",
        content: PNG_200x150,
        contentType: "image/png",
      },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    const outFilename = decodeURIComponent(json.downloadUrl.split("/").pop() ?? "");
    expect(outFilename).toBe("test file (1) [copy]_resize.png");
  });

  it("sanitizes path traversal in filename", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "../../../etc/passwd.png",
        content: PNG_200x150,
        contentType: "image/png",
      },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Should succeed: filename gets sanitized by sanitizeFilename()
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    // Download URL should not contain path traversal
    expect(json.downloadUrl).not.toContain("..");
    expect(json.downloadUrl).not.toContain("etc/passwd");
    expect(json.downloadUrl).toMatch(/\/passwd_resize\.png$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SETTINGS EDGE CASES
// ═══════════════════════════════════════════════════════════════════════════
describe("Settings field edge cases", () => {
  it("rejects resize with 400 when no settings field is provided", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Resize requires at least one of width, height, or percentage, so the
    // default empty settings object is rejected by Zod validation with 400.
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.details).toContain(
      "At least one of width, height, percentage, or preset is required",
    );
  });

  it("rejects resize with 400 when settings is an empty JSON object", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: "{}" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Resize requires at least one of width, height, or percentage, so an
    // empty settings object is rejected by Zod validation with 400.
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.details).toContain(
      "At least one of width, height, percentage, or preset is required",
    );
  });

  it("populates default settings when no settings field is provided", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toContain(".png");
  });

  it("populates default settings when settings is an empty JSON object", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: "{}" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toContain(".png");
  });

  it("handles null values in settings gracefully", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ width: null, height: null }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // width and height are optional numbers (not nullable), so Zod rejects null with 400.
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.details).toMatch(/width.*number/i);
  });

  it("strips or rejects extra unknown fields in settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      {
        name: "settings",
        content: JSON.stringify({ width: 100, unknownField: "foo", anotherUnknown: 42 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Zod default behavior strips unknown keys, should succeed
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/test_resize\.png$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 1x1 PIXEL IMAGE: EXTENDED TOOL COVERAGE
// ═══════════════════════════════════════════════════════════════════════════
describe("1x1 pixel image through additional tools", () => {
  it("compresses a 1x1 image without crashing", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ quality: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/tiny_compress\.png$/);
  });

  it("gets info for a 1x1 image", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/info",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.width).toBe(1);
    expect(json.height).toBe(1);
    expect(json.format).toBe("png");
  });

  it("converts a 1x1 PNG to JPEG without crashing", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ format: "jpg" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/convert",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toContain(".jpg");

    const downloadRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(downloadRes.statusCode).toBe(200);
    expect(downloadRes.rawPayload[0]).toBe(0xff);
    expect(downloadRes.rawPayload[1]).toBe(0xd8);
    expect(downloadRes.rawPayload[2]).toBe(0xff);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// UNICODE AND SPECIAL FILENAMES
// ═══════════════════════════════════════════════════════════════════════════
describe("Unicode and special filenames", () => {
  it("handles emoji in filename", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "\u{1F3A8}photo.png",
        content: PNG_200x150,
        contentType: "image/png",
      },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    const outFilename = decodeURIComponent(json.downloadUrl.split("/").pop() ?? "");
    expect(outFilename).toBe("\u{1F3A8}photo_resize.png");
  });

  it("handles filename with no extension", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "noextension",
        content: PNG_200x150,
        contentType: "image/png",
      },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Should process via magic byte detection regardless of extension
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/noextension_resize$/);
  });

  it("handles filename that is only dots", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "....png",
        content: PNG_200x150,
        contentType: "image/png",
      },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).not.toContain("..");
    // sanitizeFilename("....png") preserves .png and falls back the dot-only stem to "upload" (#3917)
    expect(json.downloadUrl).toMatch(/\/upload_resize\.png$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ZERO-BYTE FILES: ADDITIONAL TOOLS
// ═══════════════════════════════════════════════════════════════════════════
describe("Zero-byte file to info and border tools", () => {
  it("rejects a zero-byte file to /api/v1/tools/image/info with 400", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "empty.png", content: Buffer.alloc(0), contentType: "image/png" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/info",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("No image file provided");
  });

  it("rejects a zero-byte file to /api/v1/tools/image/sharpening with 400", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "empty.png", content: Buffer.alloc(0), contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ method: "adaptive" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/sharpening",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid image: File is empty");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 1x1 IMAGE: FLIP AND INFO
// ═══════════════════════════════════════════════════════════════════════════
describe("1x1 pixel image through rotate with flip", () => {
  it("rotates and flips a 1x1 image horizontally", async () => {
    const flopSpy = vi.spyOn(sharp.prototype, "flop");
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
        { name: "settings", content: JSON.stringify({ angle: 0, horizontal: true }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/rotate",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      // 0-degree rotation with horizontal flip runs Sharp flop() and returns a valid 1x1 PNG
      expect(res.statusCode).toBe(200);
      expect(flopSpy).toHaveBeenCalledTimes(1);
      const json = JSON.parse(res.body);
      expect(json.downloadUrl).toContain(".png");

      const downloadRes = await app.inject({
        method: "GET",
        url: json.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(downloadRes.statusCode).toBe(200);
      const meta = await sharp(downloadRes.rawPayload).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width).toBe(1);
      expect(meta.height).toBe(1);
    } finally {
      flopSpy.mockRestore();
    }
  });

  it("rotates and flips a 1x1 image vertically", async () => {
    const flipSpy = vi.spyOn(sharp.prototype, "flip");
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "tiny.png", content: PNG_1x1, contentType: "image/png" },
        { name: "settings", content: JSON.stringify({ angle: 0, vertical: true }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/rotate",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      // 0-degree rotation with vertical flip runs Sharp flip() and returns a valid 1x1 PNG
      expect(res.statusCode).toBe(200);
      expect(flipSpy).toHaveBeenCalledTimes(1);
      const json = JSON.parse(res.body);
      expect(json.downloadUrl).toContain(".png");

      const downloadRes = await app.inject({
        method: "GET",
        url: json.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(downloadRes.statusCode).toBe(200);
      const meta = await sharp(downloadRes.rawPayload).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width).toBe(1);
      expect(meta.height).toBe(1);
    } finally {
      flipSpy.mockRestore();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// MULTIPART WITHOUT FILE PART: ONLY SETTINGS
// ═══════════════════════════════════════════════════════════════════════════
describe("Missing file part in multipart request", () => {
  it("rejects resize request with only settings and no file", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/no file/i);
  });

  it("rejects pipeline execute with only pipeline definition and no file", async () => {
    const pipelineDef = {
      steps: [{ toolId: "resize", settings: { width: 100 } }],
    };

    const { body, contentType } = createMultipartPayload([
      { name: "pipeline", content: JSON.stringify(pipelineDef) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/no file/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// WRONG EXTENSION: ADDITIONAL FORMAT MISMATCHES
// ═══════════════════════════════════════════════════════════════════════════
describe("Wrong extension: additional format mismatches", () => {
  it("handles JPEG data uploaded with .webp extension gracefully", async () => {
    const jpgBuffer = readFixture(fixtures.image.base.jpg100);

    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "actually-jpeg.webp",
        content: jpgBuffer,
        contentType: "image/webp",
      },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Sharp detects real format via magic bytes
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/actually-jpeg_resize\.jpg$/);
  });

  it("handles WebP data uploaded with .png extension gracefully", async () => {
    const webpBuffer = readFixture(fixtures.image.base.webp50);

    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "actually-webp.png",
        content: webpBuffer,
        contentType: "image/png",
      },
      { name: "settings", content: JSON.stringify({ width: 30 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.processedSize).toBeGreaterThan(0);
    expect(json.downloadUrl).toMatch(/\/actually-webp_resize\.webp$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SETTINGS WITH EXTREME STRING VALUES
// ═══════════════════════════════════════════════════════════════════════════
describe("Settings with extreme values", () => {
  it("handles resize with Number.MAX_SAFE_INTEGER as width without crashing", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      {
        name: "settings",
        content: JSON.stringify({ width: Number.MAX_SAFE_INTEGER }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Rejected by Zod validation (400) because width exceeds MAX_RESIZE_OUTPUT_DIMENSION
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.details).toContain("16383");
  });

  it("handles deeply nested JSON in settings without crashing", async () => {
    // Build 50-level deep object; Zod strips unknown keys
    let nested: Record<string, unknown> = { width: 100 };
    for (let i = 0; i < 50; i++) {
      nested = { [`level${i}`]: nested };
    }

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: JSON.stringify(nested) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Zod strips unknown keys; width is not present at top level so the
    // dimension refinement rejects the payload with 400.
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.details).toContain(
      "At least one of width, height, percentage, or preset is required",
    );
  });

  it("handles settings with very large JSON string (100KB)", async () => {
    const bigSettings = {
      width: 100,
      padding: "X".repeat(100_000),
    };

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      { name: "settings", content: JSON.stringify(bigSettings) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    // Settings payload exceeds the 64KB security limit
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Settings payload too large (max 64KB)");
  });
});
