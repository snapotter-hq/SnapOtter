import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { qpdfEncryptWithPermissions } from "@snapotter/doc-engine";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../fixtures/index.js";
import {
  closeTrackedSessions,
  download,
  EDIT_PDF,
  editDoc,
  getJson,
  openSession,
  opsPart,
  pdfPart,
  postParts,
  settleJson,
  settleSave,
} from "../helpers/edit-pdf.js";
import { inkBox, probePdf } from "../helpers/fitz-probe.js";
import { hasFitz } from "../helpers/python-gate.js";
import { buildTestApp, loginAsAdmin, type TestApp } from "./test-server.js";

const PDF = readFixture(fixtures.document.pdf3);
const ENCRYPTED = readFixture(fixtures.document.encrypted);
const ENCRYPTED_PASSWORD = "test123";

function sessionDirs(): string[] {
  const root = path.join(process.env.WORKSPACE_PATH as string, "uploads");
  try {
    return readdirSync(root).filter((d) => d.startsWith("pe-"));
  } catch {
    return [];
  }
}

describe.skipIf(!hasFitz)("edit-pdf", () => {
  let testApp: TestApp;
  let app: TestApp["app"];
  let token: string;

  beforeAll(async () => {
    testApp = await buildTestApp();
    app = testApp.app;
    token = await loginAsAdmin(app);
  });

  afterEach(async () => {
    await closeTrackedSessions(app);
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  it("opens a session and returns spans for the first page", async () => {
    const { sessionId, inspect } = await openSession(app, token, PDF);
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(inspect.document?.pageCount).toBe(3);
    expect(inspect.pages.map((p) => p.index)).toEqual([0, 1, 2]);
    expect(inspect.pages[0].spans.map((s) => s.text).join(" ")).toContain("Page 1");
  }, 120_000);

  it("inspects a page range without document facts", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const res = await getJson(app, `${EDIT_PDF}/session/${sessionId}/inspect?from=1&to=2`, token);
    const body = await settleJson(app, token, sessionId, res);
    const inspect = body.inspect as { document: unknown; pages: Array<{ index: number }> };
    expect(inspect.document).toBeNull();
    expect(inspect.pages.map((p) => p.index)).toEqual([1, 2]);
  }, 120_000);

  it("refuses a range past the last page or wider than 20 pages", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const past = await getJson(app, `${EDIT_PDF}/session/${sessionId}/inspect?from=0&to=3`, token);
    expect(past.statusCode).toBe(400);
    expect(past.json()).toMatchObject({ code: "PAGE_OUT_OF_RANGE" });
    const wide = await getJson(app, `${EDIT_PDF}/session/${sessionId}/inspect?from=0&to=20`, token);
    expect(wide.statusCode).toBe(400);
    expect(wide.json()).toMatchObject({ code: "INVALID_RANGE" });
  }, 120_000);

  it("asks for the password of an encrypted PDF and opens it with the right one", async () => {
    const missing = await postParts(app, `${EDIT_PDF}/session`, token, [pdfPart(ENCRYPTED)]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ code: "PASSWORD_REQUIRED" });

    const wrong = await postParts(app, `${EDIT_PDF}/session`, token, [
      pdfPart(ENCRYPTED),
      { name: "password", content: "not-it" },
    ]);
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ code: "WRONG_PASSWORD" });

    const { sessionId, inspect } = await openSession(app, token, ENCRYPTED, [
      { name: "password", content: ENCRYPTED_PASSWORD },
    ]);
    expect(inspect.document?.pageCount).toBe(3);

    // The session keeps a decrypted copy, so the password is never needed again.
    const source = await getJson(app, `${EDIT_PDF}/session/${sessionId}/source`, token);
    expect(source.statusCode).toBe(200);
    expect(source.headers["content-type"]).toContain("application/pdf");
    expect(source.headers["content-disposition"]).toBe('attachment; filename="source.pdf"');
    expect(probePdf(source.rawPayload).needsPass).toBe(false);
    expect(source.rawPayload.includes("/Encrypt")).toBe(false);
  }, 120_000);

  it("opens an owner-password-only PDF without a password and keeps no encryption", async () => {
    const dir = mkdtempSync(join(tmpdir(), "edit-pdf-owner-"));
    writeFileSync(join(dir, "in.pdf"), PDF);
    await qpdfEncryptWithPermissions(join(dir, "in.pdf"), join(dir, "owner.pdf"), {
      userPassword: "",
      ownerPassword: "owner-only-secret",
      permissions: { print: false, copy: false, modify: false, annotate: false, fillForms: false },
    });
    const ownerOnly = readFileSync(join(dir, "owner.pdf"));
    expect(ownerOnly.includes("/Encrypt")).toBe(true);

    const { sessionId, inspect } = await openSession(app, token, ownerOnly);
    expect(inspect.document?.pageCount).toBe(3);
    const source = await getJson(app, `${EDIT_PDF}/session/${sessionId}/source`, token);
    expect(source.statusCode).toBe(200);
    expect(source.rawPayload.includes("/Encrypt")).toBe(false);
    expect(probePdf(source.rawPayload).pages[0].text).toContain("Page 1");
  }, 120_000);

  it("answers a damaged PDF with 422 and the repair hint", async () => {
    const broken = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 9 0 R >>\ntrailer\n");
    const res = await postParts(app, `${EDIT_PDF}/session`, token, [pdfPart(broken)]);
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json()).toMatchObject({ code: "PDF_DAMAGED" });
    expect(res.json().error).toMatch(/Repair PDF/);
  }, 60_000);

  it("applies a whiteout, a text box, a highlight and a page reorder", async () => {
    const { sessionId, inspect } = await openSession(app, token, PDF);
    const page1 = inspect.pages[0];
    const page3 = inspect.pages[2];
    const span1 = page1.spans.find((s) => s.text.includes("Page 1"));
    const span3 = page3.spans.find((s) => s.text.includes("Page 3"));
    expect(span1 && span3).toBeTruthy();
    if (!span1 || !span3) return;
    const pad = 2;
    const doc = editDoc({
      pages: [
        { id: "p3", kind: "source", source: "base", index: 2, rotate: 0 },
        { id: "p2", kind: "source", source: "base", index: 1, rotate: 0 },
        { id: "p1", kind: "source", source: "base", index: 0, rotate: 0 },
      ],
      objects: [
        {
          id: "w1",
          pageId: "p1",
          type: "whiteout",
          rect: {
            x0: span1.bbox.x0 - pad,
            y0: span1.bbox.y0 - pad,
            x1: span1.bbox.x1 + pad,
            y1: span1.bbox.y1 + pad,
          },
        },
        {
          id: "t1",
          pageId: "p2",
          type: "textBox",
          rect: { x0: 40, y0: 300, x1: 380, y1: 340 },
          text: "Hello editor",
          font: { family: "helvetica" },
          size: 14,
          color: "#000000",
        },
        {
          id: "h1",
          pageId: "p3",
          type: "markup",
          subtype: "highlight",
          color: "#ffd400",
          quads: [
            [
              { x: span3.bbox.x0, y: span3.bbox.y0 },
              { x: span3.bbox.x1, y: span3.bbox.y0 },
              { x: span3.bbox.x0, y: span3.bbox.y1 },
              { x: span3.bbox.x1, y: span3.bbox.y1 },
            ],
          ],
        },
      ],
    });
    const res = await postParts(app, EDIT_PDF, token, [
      { name: "sessionId", content: sessionId },
      opsPart(doc),
    ]);
    const body = await settleSave(res);
    expect(body).toMatchObject({ replaceSkipped: 0, readOnlyFilled: [] });
    expect(Array.isArray(body.warnings)).toBe(true);
    expect(String(body.downloadUrl)).toMatch(/_edited\.pdf$/);

    const out = await download(app, body.downloadUrl);
    const probed = probePdf(out);
    expect(probed.pages).toHaveLength(3);
    expect(probed.pages[0].text).toContain("Page 3");
    expect(probed.pages[0].annots).toContain("Highlight");
    expect(probed.pages[1].text).toContain("Hello editor");
    // Page 1 held only its label, and the whiteout covers it.
    expect(inkBox(out, 2, "dark").box).toBeNull();
  }, 180_000);

  it("places an uploaded image and encrypts the export", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const png = await sharp({
      create: { width: 40, height: 40, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    const upload = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "image" },
      { name: "file", filename: "red.png", contentType: "image/png", content: png },
    ]);
    expect(upload.statusCode, upload.body).toBe(200);
    const { assetId } = upload.json() as { assetId: string };

    const doc = editDoc({
      objects: [
        {
          id: "i1",
          pageId: "p1",
          type: "image",
          rect: { x0: 50, y0: 50, x1: 150, y1: 150 },
          assetId,
        },
      ],
      export: { encrypt: { userPassword: "open-sesame", ownerPassword: "owner-secret" } },
    });
    const body = await settleSave(
      await postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        opsPart(doc),
      ]),
    );
    const out = await download(app, body.downloadUrl);
    expect(probePdf(out).needsPass).toBe(true);
    const opened = probePdf(out, "open-sesame");
    expect(opened.pages[0].images).toBeGreaterThanOrEqual(1);
  }, 180_000);

  it("accepts ops sent as a file part", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const doc = editDoc({
      pages: [{ id: "p1", kind: "source", source: "base", index: 0, rotate: 0 }],
    });
    const body = await settleSave(
      await postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        {
          name: "ops",
          filename: "ops.json",
          contentType: "application/json",
          content: JSON.stringify(doc),
        },
      ]),
    );
    expect(probePdf(await download(app, body.downloadUrl)).pages).toHaveLength(1);
  }, 180_000);

  it("inserts pages from an uploaded PDF and reports its page count on upload", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const upload = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "pdf" },
      pdfPart(readFixture(fixtures.document.pdf2), "extra.pdf"),
    ]);
    const asset = await settleJson(app, token, sessionId, upload);
    const assetId = String(asset.assetId ?? (upload.json() as { assetId?: string }).assetId ?? "");
    expect(assetId).not.toBe("");
    expect((asset.inspect as { document: { pageCount: number } }).document.pageCount).toBe(2);

    const doc = editDoc({
      pages: [
        { id: "p1", kind: "source", source: "base", index: 0, rotate: 0 },
        { id: "x1", kind: "source", source: assetId, index: 1, rotate: 0 },
      ],
    });
    const body = await settleSave(
      await postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        opsPart(doc),
      ]),
    );
    expect(probePdf(await download(app, body.downloadUrl)).pages).toHaveLength(2);
  }, 180_000);

  it("edits a file sent directly, without a session, and leaves no session behind", async () => {
    const before = new Set(sessionDirs());
    const doc = editDoc({
      objects: [
        {
          id: "t1",
          pageId: "p1",
          type: "textBox",
          rect: { x0: 40, y0: 300, x1: 380, y1: 340 },
          text: "One-off edit",
          font: { family: "helvetica" },
          size: 14,
          color: "#000000",
        },
      ],
    });
    const res = await postParts(app, EDIT_PDF, token, [pdfPart(PDF), opsPart(doc)]);
    const body = await settleSave(res);
    const out = await download(app, body.downloadUrl);
    expect(probePdf(out).pages[0].text).toContain("One-off edit");
    if (res.statusCode === 200) {
      expect(sessionDirs().filter((d) => !before.has(d))).toEqual([]);
    }
  }, 180_000);

  it("rejects ops that fail the schema and references to assets the session lacks", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const bad = await postParts(app, EDIT_PDF, token, [
      { name: "sessionId", content: sessionId },
      opsPart({ version: 1, pages: [], objects: [] }),
    ]);
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ code: "INVALID_OPS" });

    const missing = await postParts(app, EDIT_PDF, token, [
      { name: "sessionId", content: sessionId },
      opsPart(
        editDoc({
          objects: [
            {
              id: "i1",
              pageId: "p1",
              type: "image",
              rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
              assetId: "nope",
            },
          ],
        }),
      ),
    ]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ code: "ASSET_MISSING" });
  }, 120_000);

  it("lists signatures of the session source", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const res = await getJson(app, `${EDIT_PDF}/session/${sessionId}/signatures`, token);
    const body = await settleJson(app, token, sessionId, res);
    expect(body).toEqual({ signatures: [] });
  }, 120_000);

  it("ends a session on DELETE", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const del = await app.inject({
      method: "DELETE",
      url: `${EDIT_PDF}/session/${sessionId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(del.statusCode).toBe(204);
    expect(sessionDirs()).not.toContain(`pe-${sessionId}`);
    const again = await getJson(app, `${EDIT_PDF}/session/${sessionId}/source`, token);
    expect(again.statusCode).toBe(404);
  }, 120_000);

  it("makes a scanned PDF editable with OCR", async (ctx) => {
    const { sessionId } = await openSession(app, token, readFixture(fixtures.document.pdfScanned));
    const res = await app.inject({
      method: "POST",
      url: `${EDIT_PDF}/session/${sessionId}/ocr`,
      headers: { authorization: `Bearer ${token}` },
      payload: { language: "eng" },
    });
    if (res.statusCode === 400 && res.json().code === "OCR_UNAVAILABLE") {
      ctx.skip();
      return;
    }
    const body = await settleJson(app, token, sessionId, res);
    const ocr = body.ocr as { pagesProcessed: number; wordCount: number };
    expect(ocr.pagesProcessed).toBeGreaterThan(0);
    expect(ocr.wordCount).toBeGreaterThan(0);
    const inspect = body.inspect as { pages: Array<{ spans: unknown[] }> };
    expect(inspect.pages[0].spans.length).toBeGreaterThan(0);
    const source = await getJson(app, `${EDIT_PDF}/session/${sessionId}/source`, token);
    expect(probePdf(source.rawPayload).pages[0].text.trim().length).toBeGreaterThan(0);
  }, 300_000);
});
