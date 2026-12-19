import AdmZip from "adm-zip";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { hasFitz } from "../../../helpers/python-gate.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

// 300x200 JPEG on page 1 (reused on page 2) plus a 24x24 JPEG on page 2.
const PDF = readFixture(fixtures.document.pdfWithImages);
const TEXT_ONLY = readFixture(fixtures.document.pdf3);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(settings: Record<string, unknown> = {}) {
  const { body, contentType } = createMultipartPayload([
    {
      name: "file",
      filename: "pdf-with-images.pdf",
      contentType: "application/pdf",
      content: PDF,
    },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/extract-pdf-images",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function download(url: string): Promise<Buffer> {
  const res = await testApp.app.inject({ method: "GET", url });
  expect(res.statusCode).toBe(200);
  return res.rawPayload;
}

describe.skipIf(!hasFitz)("extract-pdf-images (requires PyMuPDF)", () => {
  it("packages every embedded image at its native size, once per object", async () => {
    const res = await runTool();
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body) as {
      downloadUrl: string;
      count: number;
      duplicates: number;
      skippedSmall: number;
      images: { name: string; width: number; height: number }[];
    };

    expect(envelope.count).toBe(2);
    // Page 2 draws the same 300x200 object again; it is one image, not two.
    expect(envelope.duplicates).toBe(1);
    expect(envelope.skippedSmall).toBe(0);
    expect(envelope.images.map((image) => [image.name, image.width, image.height])).toEqual([
      ["page-1-img-1.jpg", 300, 200],
      ["page-2-img-1.jpg", 24, 24],
    ]);

    const zip = new AdmZip(await download(envelope.downloadUrl));
    const entries = zip
      .getEntries()
      .map((entry) => entry.entryName)
      .sort();
    expect(entries).toEqual(["page-1-img-1.jpg", "page-2-img-1.jpg"]);

    const big = await sharp(zip.getEntry("page-1-img-1.jpg")?.getData()).metadata();
    expect(big.width).toBe(300);
    expect(big.height).toBe(200);
    const icon = await sharp(zip.getEntry("page-2-img-1.jpg")?.getData()).metadata();
    expect(icon.width).toBe(24);
    expect(icon.height).toBe(24);
  }, 60_000);

  it("returns one embedded image as that image, not a ZIP", async () => {
    const res = await runTool({ minSize: 32 });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body) as {
      downloadUrl: string;
      count: number;
      skippedSmall: number;
    };

    expect(envelope.count).toBe(1);
    expect(envelope.skippedSmall).toBe(1);
    expect(envelope.downloadUrl.endsWith("page-1-img-1.jpg")).toBe(true);

    const image = await download(envelope.downloadUrl);
    const meta = await sharp(image).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(300);
  }, 60_000);

  it("normalizes to PNG when asked", async () => {
    const res = await runTool({ format: "png" });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body) as { downloadUrl: string; images: { name: string }[] };

    expect(envelope.images.map((image) => image.name)).toEqual([
      "page-1-img-1.png",
      "page-2-img-1.png",
    ]);
    const zip = new AdmZip(await download(envelope.downloadUrl));
    const meta = await sharp(zip.getEntry("page-1-img-1.png")?.getData()).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(300);
  }, 60_000);

  it("honours a page selection", async () => {
    const res = await runTool({ pages: "2" });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body) as {
      images: { page: number; name: string }[];
    };
    expect(envelope.images.map((image) => [image.page, image.name])).toEqual([
      [2, "page-2-img-1.jpg"],
      [2, "page-2-img-2.jpg"],
    ]);
  }, 60_000);

  it("refuses a page past the end with the range code", async () => {
    const res = await runTool({ pages: "9" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: "PAGE_OUT_OF_RANGE" });
  }, 60_000);

  it("says so when the PDF has no embedded images", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "text.pdf", contentType: "application/pdf", content: TEXT_ONLY },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/pdf/extract-pdf-images",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain("no embedded images");
  }, 60_000);
});
