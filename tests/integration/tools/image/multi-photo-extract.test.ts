/**
 * Integration tests for the multi-photo extract tool
 * (/api/v1/tools/image/multi-photo-extract).
 *
 * The tool finds separate photos on a scanned album page and returns one
 * cropped file per photo in a ZIP.
 */

import AdmZip from "adm-zip";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

interface Block {
  left: number;
  top: number;
  width: number;
  height: number;
  grey: number;
}

/** A white album page with solid photo blocks composited at exact offsets. */
async function albumPage(blocks: Block[], width = 400, height = 300): Promise<Buffer> {
  const layers = await Promise.all(
    blocks.map((block) =>
      sharp({
        create: {
          width: block.width,
          height: block.height,
          channels: 3,
          background: { r: block.grey, g: block.grey, b: block.grey },
        },
      })
        .png()
        .toBuffer()
        .then((input) => ({ input, left: block.left, top: block.top })),
    ),
  );
  return sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
    .composite(layers)
    .png()
    .toBuffer();
}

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

async function run(page: Buffer, settings: Record<string, unknown>, name = "album.png") {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: name, contentType: "image/png", content: page },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return app.inject({
    method: "POST",
    url: "/api/v1/tools/image/multi-photo-extract",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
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

describe("multi-photo extract", () => {
  it("detects each photo and returns a ZIP of crops", async () => {
    const page = await albumPage([
      { left: 30, top: 40, width: 120, height: 100, grey: 30 },
      { left: 240, top: 120, width: 130, height: 140, grey: 50 },
    ]);

    const res = await run(page, {});

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body) as { downloadUrl: string; count: number };
    expect(envelope.count).toBe(2);

    const zip = new AdmZip(await download(envelope.downloadUrl));
    const entries = zip.getEntries().sort((a, b) => a.entryName.localeCompare(b.entryName));
    expect(entries.map((entry) => entry.entryName)).toEqual([
      "album_photo_1.png",
      "album_photo_2.png",
    ]);

    const first = await sharp(entries[0].getData()).metadata();
    expect(first.format).toBe("png");
    expect(first.width).toBe(120);
    expect(first.height).toBe(100);
    const second = await sharp(entries[1].getData()).metadata();
    expect(second.width).toBe(130);
    expect(second.height).toBe(140);
  });

  it("applies padding and encodes the chosen format", async () => {
    const page = await albumPage([{ left: 50, top: 60, width: 100, height: 80, grey: 40 }]);

    const res = await run(page, { padding: 10, outputFormat: "jpg", quality: 80 });

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body) as { downloadUrl: string };
    const zip = new AdmZip(await download(envelope.downloadUrl));
    const entry = zip.getEntry("album_photo_1.jpg");
    expect(entry).toBeDefined();
    const meta = await sharp(entry?.getData()).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(120);
    expect(meta.height).toBe(100);
  });

  it("honours the background threshold", async () => {
    const page = await albumPage([{ left: 50, top: 60, width: 100, height: 80, grey: 232 }]);

    const skipped = await run(page, { backgroundTolerance: 40 });
    expect(skipped.statusCode).toBe(400);
    expect(JSON.parse(skipped.body).error).toContain("No separate photos");

    const detected = await run(page, { backgroundTolerance: 12 });
    expect(detected.statusCode).toBe(200);
    expect(JSON.parse(detected.body).count).toBe(1);
  });

  it("says so when the page has no photos", async () => {
    const res = await run(await albumPage([]), {});
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain("No separate photos");
  });

  it("rejects an out-of-range threshold", async () => {
    const res = await run(await albumPage([]), { backgroundTolerance: 0 });
    expect(res.statusCode).toBe(400);
  });
});
