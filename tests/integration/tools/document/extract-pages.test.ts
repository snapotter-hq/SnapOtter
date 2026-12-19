import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { qpdfAvailable, qpdfMerge, qpdfPageCount } from "@snapotter/doc-engine";
import { MAX_PAGE_SPEC_LENGTH } from "@snapotter/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PDF = readFixture(fixtures.document.pdf3);

let testApp: TestApp;
let adminToken: string;
let bigPdfDir: string | undefined;
let bigPdfBuffer = Buffer.alloc(0);

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);

  // 3 -> 6 -> 12 -> 24 -> 48 -> 96 -> 192 pages, enough for the 70-page
  // selection the old 200-character cap refused (#4440).
  if (qpdfAvailable()) {
    bigPdfDir = mkdtempSync(join(tmpdir(), "extract-pages-big-"));
    let current = fixtures.document.pdf3;
    for (let step = 0; step < 6; step++) {
      const next = join(bigPdfDir, `big-step${step}.pdf`);
      await qpdfMerge([current, current], next);
      current = next;
    }
    bigPdfBuffer = readFileSync(current);
  }
}, 60_000);

afterAll(async () => {
  await testApp.cleanup();
  if (bigPdfDir) {
    rmSync(bigPdfDir, { recursive: true, force: true });
  }
});

async function runToolOn(content: Buffer, filename: string, settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/pdf", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/extract-pages",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function runTool(settings: Record<string, unknown>) {
  return runToolOn(PDF, "test-3page.pdf", settings);
}

describe.skipIf(!qpdfAvailable())("extract-pages (requires qpdf)", () => {
  it("extracts pages 1-2 from a 3-page pdf", async () => {
    const res = await runTool({ range: "1-2" });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);

    const dir = mkdtempSync(join(tmpdir(), "extract-pages-test-"));
    try {
      const outPath = join(dir, "extracted.pdf");
      writeFileSync(outPath, dl.rawPayload);
      const pages = await qpdfPageCount(outPath);
      expect(pages).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("rejects an invalid page range with 400", async () => {
    const res = await runTool({ range: "abc;x" });
    expect(res.statusCode).toBe(400);
  }, 60_000);

  // Sentry NODE-A4: a page past the end used to reach qpdf, exit 2, and come
  // back as a 422 "Processing failed" reported as our bug (#4415).
  it("rejects a page past the end with a coded 400 before qpdf runs", async () => {
    const res = await runTool({ range: "7" });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("PAGE_OUT_OF_RANGE");
    expect(body.error).toMatch(/out of range for a 3-page document/);
  }, 60_000);

  it("rejects page syntax qpdf can't parse with a coded 400", async () => {
    const res = await runTool({ range: "1z" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("INVALID_PAGE_RANGE");
  }, 60_000);

  // #4440: 70 single pages is 224 characters, which the old 200-character
  // schema cap refused even though qpdf extracted them without trouble.
  it("extracts 70 single pages from a large pdf", async () => {
    const range = Array.from({ length: 70 }, (_, i) => i * 2 + 1).join(",");
    expect(range.length).toBe(224);

    const res = await runToolOn(bigPdfBuffer, "big.pdf", { range });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);

    const dir = mkdtempSync(join(tmpdir(), "extract-pages-70-"));
    try {
      const outPath = join(dir, "extracted.pdf");
      writeFileSync(outPath, dl.rawPayload);
      expect(await qpdfPageCount(outPath)).toBe(70);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("still rejects a range longer than MAX_PAGE_SPEC_LENGTH with 400", async () => {
    const res = await runTool({ range: `1${",1".repeat(MAX_PAGE_SPEC_LENGTH / 2)}` });
    expect(res.statusCode).toBe(400);
  }, 60_000);
});
