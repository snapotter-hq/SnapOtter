/**
 * Integration tests for the mockup generator (/api/v1/tools/image/mockup-generator).
 *
 * Covers built-in templates, custom template mode, output dimensions, where the
 * design's corners land, and the input-count and corner validation guards.
 */

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const URL = "/api/v1/tools/image/mockup-generator";

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;

async function solid(width: number, height: number, color: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();
}

async function run(
  files: Array<{ filename: string; content: Buffer }>,
  settings: Record<string, unknown>,
) {
  const { body, contentType } = createMultipartPayload([
    ...files.map((f) => ({
      name: "file",
      filename: f.filename,
      contentType: "image/png",
      content: f.content,
    })),
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return app.inject({
    method: "POST",
    url: URL,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function download(downloadUrl: string) {
  const res = await app.inject({
    method: "GET",
    url: downloadUrl,
    headers: { authorization: `Bearer ${adminToken}` },
  });
  return res.rawPayload;
}

type Corner = { x: number; y: number };

/** Pixel at (x, y), or null when it falls outside the image. */
async function pixelReader(buf: Buffer) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return (x: number, y: number): number[] | null => {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= info.width || py >= info.height) return null;
    const o = (py * info.width + px) * 4;
    return [data[o], data[o + 1], data[o + 2], data[o + 3]];
  };
}

/** A point `inset` pixels from a corner toward the quad's centroid. */
function towardCentre(corners: Corner[], i: number, inset: number): Corner {
  const cx = corners.reduce((s, c) => s + c.x, 0) / 4;
  const cy = corners.reduce((s, c) => s + c.y, 0) / 4;
  const dx = cx - corners[i].x;
  const dy = cy - corners[i].y;
  const len = Math.hypot(dx, dy);
  return { x: corners[i].x + (dx / len) * inset, y: corners[i].y + (dy / len) * inset };
}

const isGreen = (p: number[] | null) => !!p && p[1] > 200 && p[0] < 60 && p[2] < 60 && p[3] === 255;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterAll(async () => {
  await testApp.cleanup();
});

describe("Mockup generator", () => {
  it("lands the design's corners on the template quad at the template's size", async () => {
    const design = await solid(640, 480, "#00ff00");
    const res = await run([{ filename: "design.png", content: design }], {
      template: "phone-tilted",
      fit: "stretch",
    });

    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.width).toBe(1400);
    expect(result.height).toBe(1400);
    expect(result.designCorners).toHaveLength(4);

    const out = await download(result.downloadUrl);
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height]).toEqual([result.width, result.height]);

    const at = await pixelReader(out);
    for (let i = 0; i < 4; i++) {
      const inside = towardCentre(result.designCorners, i, 6);
      expect(isGreen(at(inside.x, inside.y)), `corner ${i} inside`).toBe(true);
      const outside = towardCentre(result.designCorners, i, -10);
      expect(isGreen(at(outside.x, outside.y)), `corner ${i} outside`).toBe(false);
    }
  });

  it("grows the canvas by padding and keeps the reported corners accurate", async () => {
    const design = await solid(300, 300, "#00ff00");
    const res = await run([{ filename: "d.png", content: design }], {
      template: "monitor",
      fit: "stretch",
      padding: 25,
      backgroundType: "solid",
      backgroundColor: "#ffffff",
    });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.width).toBe(1600 + 50);
    expect(result.height).toBe(1300 + 50);

    const at = await pixelReader(await download(result.downloadUrl));
    const [tl, , br] = result.designCorners as Corner[];
    expect(tl.x).toBeCloseTo(210 + 25, 3);
    expect(tl.y).toBeCloseTo(150 + 25, 3);
    expect(br.x).toBeCloseTo(1390 + 25, 3);
    expect(isGreen(at(tl.x + 6, tl.y + 6))).toBe(true);
    expect(at(2, 2)).toEqual([255, 255, 255, 255]);
  });

  it("draws the design inside a reused beautifier device frame", async () => {
    const design = await solid(390, 720, "#00ff00");
    const res = await run([{ filename: "d.png", content: design }], {
      template: "iphone",
      fit: "stretch",
    });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect([result.width, result.height]).toEqual([430, 880]);
    const at = await pixelReader(await download(result.downloadUrl));
    expect(isGreen(at(215, 440))).toBe(true);
    // The bezel above the screen is the frame, not the design.
    expect(isGreen(at(215, 40))).toBe(false);
  });

  it("warps onto a user-supplied template using four corner points", async () => {
    const template = await solid(400, 300, "#0000ff");
    const design = await solid(200, 200, "#00ff00");
    const corners = [
      { x: 0.25, y: 0.2 },
      { x: 0.75, y: 0.25 },
      { x: 0.7, y: 0.8 },
      { x: 0.3, y: 0.75 },
    ];
    const res = await run(
      [
        { filename: "design.png", content: design },
        { filename: "template.png", content: template },
      ],
      { template: "custom", customCorners: corners, fit: "stretch" },
    );
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect([result.width, result.height]).toEqual([400, 300]);
    expect(result.designCorners[0].x).toBeCloseTo(100, 3);
    expect(result.designCorners[2].y).toBeCloseTo(240, 3);

    const at = await pixelReader(await download(result.downloadUrl));
    expect(isGreen(at(200, 150))).toBe(true);
    expect(at(10, 10)).toEqual([0, 0, 255, 255]);
  });

  it("encodes JPEG output and names it after the design", async () => {
    const res = await run([{ filename: "logo.png", content: await solid(100, 100, "#ff0000") }], {
      template: "mug",
      outputFormat: "jpeg",
    });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body);
    expect(result.downloadUrl).toContain("logo-mockup.jpg");
    const meta = await sharp(await download(result.downloadUrl)).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("rejects custom mode without a template image", async () => {
    const res = await run([{ filename: "d.png", content: await solid(50, 50, "#00ff00") }], {
      template: "custom",
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a second image for a built-in template", async () => {
    const png = await solid(50, 50, "#00ff00");
    const res = await run(
      [
        { filename: "a.png", content: png },
        { filename: "b.png", content: png },
      ],
      { template: "mug" },
    );
    expect(res.statusCode).toBe(400);
  });

  it("rejects custom corners that cross over each other", async () => {
    const png = await solid(80, 80, "#00ff00");
    const res = await run(
      [
        { filename: "a.png", content: png },
        { filename: "t.png", content: png },
      ],
      {
        template: "custom",
        customCorners: [
          { x: 0.1, y: 0.1 },
          { x: 0.9, y: 0.9 },
          { x: 0.9, y: 0.1 },
          { x: 0.1, y: 0.9 },
        ],
      },
    );
    expect(res.statusCode).toBe(400);
  });

  it("rejects counter-clockwise corners instead of rendering a mirror image", async () => {
    const png = await solid(80, 80, "#00ff00");
    const res = await run(
      [
        { filename: "a.png", content: png },
        { filename: "t.png", content: png },
      ],
      {
        template: "custom",
        customCorners: [
          { x: 0.1, y: 0.1 },
          { x: 0.1, y: 0.9 },
          { x: 0.9, y: 0.9 },
          { x: 0.9, y: 0.1 },
        ],
      },
    );
    expect(res.statusCode).toBe(400);
  });

  it("answers a corrupt template image with a client error, not a 500", async () => {
    const good = await solid(120, 120, "#0000ff");
    const truncated = good.subarray(0, Math.floor(good.length / 2));
    const res = await run(
      [
        { filename: "a.png", content: await solid(50, 50, "#00ff00") },
        { filename: "t.png", content: truncated },
      ],
      { template: "custom" },
    );
    expect(res.statusCode).toBeLessThan(500);
  });

  it("rejects an unknown template and out-of-range corners", async () => {
    const png = await solid(50, 50, "#00ff00");
    const unknown = await run([{ filename: "a.png", content: png }], { template: "nope" });
    expect(unknown.statusCode).toBe(400);
    const range = await run(
      [
        { filename: "a.png", content: png },
        { filename: "t.png", content: png },
      ],
      {
        template: "custom",
        customCorners: [
          { x: -1, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ],
      },
    );
    expect(range.statusCode).toBe(400);
  });
});
