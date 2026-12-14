import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settleAcceptedResponse } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

describe("Annotate Tool Integration", () => {
  let testApp: TestApp;
  let adminToken: string;

  beforeAll(async () => {
    testApp = await buildTestApp();
    adminToken = await loginAsAdmin(testApp.app);
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  async function solidPng(
    width: number,
    height: number,
    bg: { r: number; g: number; b: number; alpha?: number },
  ): Promise<Buffer> {
    return await sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: bg.r, g: bg.g, b: bg.b, alpha: bg.alpha ?? 1 },
      },
    })
      .png()
      .toBuffer();
  }

  it("composites uploaded transparent overlay PNG onto image via HTTP", async () => {
    const base = await solidPng(120, 80, { r: 245, g: 245, b: 245 });
    const patch = await solidPng(20, 20, { r: 239, g: 68, b: 68, alpha: 1 });
    const overlay = await sharp({
      create: { width: 120, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([{ input: patch, left: 40, top: 30 }])
      .png()
      .toBuffer();

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "screenshot.png", content: base, contentType: "image/png" },
      { name: "file", filename: "annotations.png", content: overlay, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ format: "png" }) },
    ]);

    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/image/annotate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect([200, 202]).toContain(res.statusCode);
    const settled = await settleAcceptedResponse(res);
    expect(settled.statusCode).toBe(200);
    const json = JSON.parse(settled.body) as { downloadUrl?: string };
    expect(json.downloadUrl).toBeDefined();

    const dlRes = await testApp.app.inject({
      method: "GET",
      url: json.downloadUrl ?? "",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(dlRes.statusCode).toBe(200);
    const out = Buffer.from(dlRes.rawPayload);
    const { data, info } = await sharp(out)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    };
    const [r, g, b] = px(50, 40);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(90);
    expect(b).toBeLessThan(90);
  });

  it("applies declarative arrow and text annotations from a single upload", async () => {
    const base = await solidPng(160, 100, { r: 255, g: 255, b: 255 });
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "shot.png", content: base, contentType: "image/png" },
      {
        name: "settings",
        content: JSON.stringify({
          format: "webp",
          quality: 90,
          annotations: [
            { type: "arrow", x: 10, y: 20, x2: 120, y2: 20, color: "#008000", strokeWidth: 6 },
            { type: "text", x: 15, y: 50, text: "Step 1", color: "#111111", fontSize: 20 },
          ],
        }),
      },
    ]);

    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/image/annotate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect([200, 202]).toContain(res.statusCode);
    const settled = await settleAcceptedResponse(res);
    expect(settled.statusCode).toBe(200);
    const json = JSON.parse(settled.body) as { downloadUrl?: string };
    expect(json.downloadUrl).toMatch(/\.webp$/);
  });

  it("rejects invalid settings with HTTP 400", async () => {
    const base = await solidPng(40, 40, { r: 255, g: 255, b: 255 });
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "shot.png", content: base, contentType: "image/png" },
      { name: "settings", content: JSON.stringify({ format: "bmp" }) },
    ]);

    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/image/annotate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });
});
