import type { LightMyRequestResponse } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../fixtures/index.js";
import { buildPdf, inkBox, type ProbePage } from "../helpers/fitz-probe.js";
import { hasFitz } from "../helpers/python-gate.js";
import { expectOutcome } from "../helpers/response-oracle.js";
import { buildTestApp, createMultipartPayload, loginAsAdmin, type TestApp } from "./test-server.js";

const PDF = readFixture(fixtures.document.pdf3);
const SIG = readFixture(fixtures.image.base.png200);
const ENCRYPTED_PDF = readFixture(fixtures.document.encrypted);

// The stamping test invokes the docs profile's doc_sign script (PyMuPDF) and is
// gated on fitz so it skips where PyMuPDF is not installed, which a local run
// may be. The validation test returns 400 before any Python call, so it always
// runs (it needs only Postgres/Redis, which CI provides).
describe("sign-pdf", () => {
  let testApp: TestApp;
  let adminToken: string;

  beforeAll(async () => {
    testApp = await buildTestApp();
    adminToken = await loginAsAdmin(testApp.app);
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  function runTool(placements: unknown) {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "in.pdf", contentType: "application/pdf", content: PDF },
      { name: "sig0", filename: "sig0.png", contentType: "image/png", content: SIG },
      { name: "placements", content: JSON.stringify(placements) },
    ]);
    return testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/pdf/sign-pdf",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
  }

  function postFields(
    fields: Parameters<typeof createMultipartPayload>[0],
  ): Promise<LightMyRequestResponse> {
    const { body, contentType } = createMultipartPayload(fields);
    return testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/pdf/sign-pdf",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
  }

  (hasFitz ? it : it.skip)(
    "stamps a signature and returns a PDF",
    async () => {
      const res = await runTool([{ sig: 0, page: 0, x: 0.5, y: 0.5, w: 0.25, h: 0.05 }]);
      expectOutcome(res, [200, 202]);
      const body = JSON.parse(res.body);
      expect(body.jobId).toBeTruthy();
      if (res.statusCode === 200) {
        expect(body.downloadUrl).toContain("/api/v1/download/");
      }
    },
    60_000,
  );

  it.skipIf(!hasFitz)(
    "rejects a placement on a page the PDF does not have as a 400",
    async () => {
      const res = await runTool([{ sig: 0, page: 7, x: 0.5, y: 0.5, w: 0.25, h: 0.05 }]);
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body)).toMatchObject({ code: "PAGE_OUT_OF_RANGE" });
      expect(res.body).toMatch(/page index 7 out of range/);
    },
    60_000,
  );

  it("rejects when no placements are provided", async () => {
    const res = await runTool([]);
    expect(res.statusCode).toBe(400);
  });

  it("rejects when the PDF file part is missing", async () => {
    const res = await postFields([
      { name: "sig0", filename: "sig0.png", contentType: "image/png", content: SIG },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 0, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ error: "No PDF file provided" });
  });

  it("rejects when the placements field is missing", async () => {
    const res = await postFields([
      { name: "file", filename: "in.pdf", contentType: "application/pdf", content: PDF },
      { name: "sig0", filename: "sig0.png", contentType: "image/png", content: SIG },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ error: "No placements provided" });
  });

  it("rejects malformed placement JSON", async () => {
    const res = await postFields([
      { name: "file", filename: "in.pdf", contentType: "application/pdf", content: PDF },
      { name: "sig0", filename: "sig0.png", contentType: "image/png", content: SIG },
      { name: "placements", content: "[not-json" },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ error: "Invalid placements" });
  });

  it("rejects placements that reference an omitted signature image", async () => {
    const res = await postFields([
      { name: "file", filename: "in.pdf", contentType: "application/pdf", content: PDF },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 0, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({
      error: "Missing signature image for placement (sig 0)",
    });
  });

  it("rejects an invalid PDF before enqueueing work", async () => {
    const res = await postFields([
      {
        name: "file",
        filename: "not-a-pdf.pdf",
        contentType: "application/pdf",
        content: Buffer.from("not a pdf"),
      },
      { name: "sig0", filename: "sig0.png", contentType: "image/png", content: SIG },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 0, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ error: "Invalid PDF" });
  });

  it("rejects a password-protected PDF before enqueueing work", async () => {
    // A signature can't be stamped onto an encrypted PDF without the password;
    // reject it up front (before any Python call) with guidance to unlock first.
    const res = await postFields([
      {
        name: "file",
        filename: "encrypted.pdf",
        contentType: "application/pdf",
        content: ENCRYPTED_PDF,
      },
      { name: "sig0", filename: "sig0.png", contentType: "image/png", content: SIG },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 0, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.details || body.error).toMatch(/password-protected|unlock/i);
  });

  it("keeps a signature part named like the PDF separate from the PDF", async () => {
    const res = await postFields([
      { name: "file", filename: "doc.pdf", contentType: "application/pdf", content: PDF },
      {
        name: "sig0",
        filename: "doc.pdf",
        contentType: "image/png",
        content: Buffer.from("not an image"),
      },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 0, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/^Invalid signature image:/);
  });

  it("rejects an invalid signature image before enqueueing work", async () => {
    const res = await postFields([
      { name: "file", filename: "in.pdf", contentType: "application/pdf", content: PDF },
      {
        name: "sig0",
        filename: "sig0.png",
        contentType: "image/png",
        content: Buffer.from("not an image"),
      },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 0, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/^Invalid signature image:/);
  });

  // #4835: the placement fractions are of the page as displayed, so a signature
  // must land at the same displayed spot whatever /Rotate or CropBox the page has.
  const LAYOUTS: Array<[string, Partial<ProbePage>]> = [
    ["a plain page", {}],
    ["a page rotated 90", { rotation: 90 }],
    ["a page rotated 180", { rotation: 180 }],
    ["a page rotated 270", { rotation: 270 }],
    ["a rotated page with an offset CropBox", { rotation: 90, cropbox: [50, 60, 550, 760] }],
  ];
  it.skipIf(!hasFitz).each(LAYOUTS)(
    "stamps at the displayed spot on %s",
    async (_n, layout) => {
      const red = await sharp({
        create: { width: 40, height: 40, channels: 3, background: "#ff0000" },
      })
        .png()
        .toBuffer();
      const placement = { sig: 0, page: 0, x: 0.2, y: 0.3, w: 0.4, h: 0.1 };
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "in.pdf",
          contentType: "application/pdf",
          content: buildPdf([{ ...layout, words: [] }]),
        },
        { name: "sig0", filename: "sig0.png", contentType: "image/png", content: red },
        { name: "placements", content: JSON.stringify([placement]) },
      ]);
      const res = await testApp.app.inject({
        method: "POST",
        url: "/api/v1/tools/pdf/sign-pdf",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });
      expect(res.statusCode, res.body).toBe(200);
      const dl = await testApp.app.inject({ method: "GET", url: JSON.parse(res.body).downloadUrl });
      const { box, width, height } = inkBox(dl.rawPayload, 0, "red");
      expect(box).not.toBeNull();
      const [x0, y0, x1, y1] = box as [number, number, number, number];
      expect(Math.abs(x0 - 0.2 * width)).toBeLessThanOrEqual(3);
      expect(Math.abs(y0 - 0.3 * height)).toBeLessThanOrEqual(3);
      expect(Math.abs(x1 - 0.6 * width)).toBeLessThanOrEqual(3);
      expect(Math.abs(y1 - 0.4 * height)).toBeLessThanOrEqual(3);
    },
    60_000,
  );

  // #6460: `sig` in a placement is the number in an image's field name. The
  // worker receives the images by position, so numbering that does not start at
  // 0 or has gaps used to stamp a different image, or fail as out of range.
  function solidPng(background: string): Promise<Buffer> {
    return sharp({ create: { width: 40, height: 40, channels: 3, background } })
      .png()
      .toBuffer();
  }

  async function signBlankPage(
    sigs: Array<{ field: string; content: Buffer }>,
    placements: Array<{ sig: number; x: number; y: number }>,
  ): Promise<Buffer> {
    const res = await postFields([
      {
        name: "file",
        filename: "in.pdf",
        contentType: "application/pdf",
        content: buildPdf([{ words: [] }]),
      },
      ...sigs.map((s) => ({
        name: s.field,
        filename: `${s.field}.png`,
        contentType: "image/png",
        content: s.content,
      })),
      {
        name: "placements",
        content: JSON.stringify(placements.map((p) => ({ page: 0, w: 0.2, h: 0.1, ...p }))),
      },
    ]);
    expect(res.statusCode, res.body).toBe(200);
    const dl = await testApp.app.inject({ method: "GET", url: JSON.parse(res.body).downloadUrl });
    return dl.rawPayload;
  }

  function expectInkAt(pdf: Buffer, color: "red" | "blue", x: number, y: number) {
    const { box, width, height } = inkBox(pdf, 0, color);
    expect(box, `${color} ink`).not.toBeNull();
    const [x0, y0, x1, y1] = box as [number, number, number, number];
    expect(Math.abs(x0 - x * width)).toBeLessThanOrEqual(3);
    expect(Math.abs(y0 - y * height)).toBeLessThanOrEqual(3);
    expect(Math.abs(x1 - (x + 0.2) * width)).toBeLessThanOrEqual(3);
    expect(Math.abs(y1 - (y + 0.1) * height)).toBeLessThanOrEqual(3);
  }

  it.skipIf(!hasFitz)(
    "stamps a lone signature sent as sig1",
    async () => {
      const pdf = await signBlankPage(
        [{ field: "sig1", content: await solidPng("#ff0000") }],
        [{ sig: 1, x: 0.1, y: 0.2 }],
      );
      expectInkAt(pdf, "red", 0.1, 0.2);
    },
    60_000,
  );

  it.skipIf(!hasFitz)(
    "stamps the image named by a 1-based placement, not its neighbour",
    async () => {
      const pdf = await signBlankPage(
        [
          { field: "sig1", content: await solidPng("#ff0000") },
          { field: "sig2", content: await solidPng("#0000ff") },
        ],
        [{ sig: 1, x: 0.1, y: 0.2 }],
      );
      expectInkAt(pdf, "red", 0.1, 0.2);
      expect(inkBox(pdf, 0, "blue").box).toBeNull();
    },
    60_000,
  );

  it.skipIf(!hasFitz)(
    "stamps sparse signature fields sent out of order",
    async () => {
      const pdf = await signBlankPage(
        [
          { field: "sig5", content: await solidPng("#0000ff") },
          { field: "sig2", content: await solidPng("#ff0000") },
        ],
        [
          { sig: 5, x: 0.1, y: 0.2 },
          { sig: 2, x: 0.6, y: 0.7 },
        ],
      );
      expectInkAt(pdf, "blue", 0.1, 0.2);
      expectInkAt(pdf, "red", 0.6, 0.7);
    },
    60_000,
  );

  it("rejects a placement whose number falls in a gap between sparse fields", async () => {
    const res = await postFields([
      { name: "file", filename: "in.pdf", contentType: "application/pdf", content: PDF },
      { name: "sig2", filename: "sig2.png", contentType: "image/png", content: SIG },
      { name: "sig5", filename: "sig5.png", contentType: "image/png", content: SIG },
      {
        name: "placements",
        content: JSON.stringify([{ sig: 3, page: 0, x: 0, y: 0, w: 0.25, h: 0.1 }]),
      },
    ]);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({
      error: "Missing signature image for placement (sig 3)",
    });
  });
});
