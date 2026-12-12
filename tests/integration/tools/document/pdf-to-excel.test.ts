// PDF to Excel (#1067). Table detection needs PyMuPDF, which the PR
// Integration shards, the Docker test image and the fleet all install. The
// tool has executionHint "long", so a
// single file returns 202 and the result is read off the durable job row.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type ExcelJSType from "exceljs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hasFitz, pythonBin } from "../../../helpers/python-gate.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const API_DIR = join(__dirname, "../../../..", "apps/api");
// exceljs is an apps/api dependency, not a root one.
const ExcelJS = createRequire(join(API_DIR, "package.json"))("exceljs") as typeof ExcelJSType;

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

function multipart(files: Array<{ filename: string; content: Buffer }>, settings: object) {
  return createMultipartPayload([
    ...files.map((f) => ({
      name: "file",
      filename: f.filename,
      contentType: "application/pdf",
      content: f.content,
    })),
    { name: "settings", content: JSON.stringify(settings) },
  ]);
}

async function runTool(content: Buffer, filename: string, settings: object) {
  const { body, contentType } = multipart([{ filename, content }], settings);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/pdf-to-excel",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

/** Wait for the durable job row to reach a terminal status. */
async function settledJobRow(jobId: string) {
  const { db, schema } = await import("../../../../apps/api/src/db/index.js");
  const { eq } = await import("drizzle-orm");
  return vi.waitFor(
    async () => {
      const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
      if (!row || !["completed", "failed", "canceled"].includes(row.status)) {
        throw new Error(`job ${jobId} not settled: ${row?.status ?? "missing"}`);
      }
      return row;
    },
    { timeout: 60_000, interval: 250 },
  );
}

async function download(jobId: string, name: string) {
  const res = await testApp.app.inject({
    method: "GET",
    url: `/api/v1/download/${jobId}/${encodeURIComponent(name)}`,
  });
  expect(res.statusCode).toBe(200);
  return res;
}

/** Build a PDF from a PyMuPDF script body that draws onto `page`. */
function makePdf(draw: string[]): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "pdf-xlsx-"));
  try {
    const out = join(dir, "in.pdf");
    const script = [
      "import sys, fitz",
      "doc = fitz.open(); page = doc.new_page()",
      ...draw,
      "doc.save(sys.argv[-1]); doc.close()",
    ].join("\n");
    const res = spawnSync(pythonBin as string, ["-c", script, out], { encoding: "utf8" });
    if (res.status !== 0) throw new Error(`could not build PDF: ${res.stderr}`);
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A 3x3 ruled table: header row plus two data rows. */
const TABLE = [
  "cells = [['Name', 'Qty', 'Price'], ['Widget', '2', '9.99'], ['Gadget', '1', '24.50']]",
  // 60pt columns: a cell much wider than its text makes the finder read the
  // gap as extra empty columns, so keep the cells close to their content.
  "x0, y0, w, h = 72, 72, 60, 24",
  "for r in range(4): page.draw_line((x0, y0 + r * h), (x0 + 3 * w, y0 + r * h))",
  "for c in range(4): page.draw_line((x0 + c * w, y0), (x0 + c * w, y0 + 3 * h))",
  "for r, row in enumerate(cells):",
  "    for c, value in enumerate(row):",
  "        page.insert_text((x0 + c * w + 5, y0 + r * h + 16), value, fontsize=10)",
];

/** Prose with no ruling lines, so the table finder has nothing to find. */
const PROSE = ["page.insert_text((72, 72), 'Quarterly summary, no tables here.', fontsize=11)"];

/** One page that is only a rendered image: no text layer at all. */
const SCANNED = [
  "tmp = fitz.open(); tp = tmp.new_page(); tp.insert_text((50, 50), 'SCANNED PAGE')",
  "pix = tp.get_pixmap(dpi=100); tmp.close()",
  "page.insert_image(page.rect, pixmap=pix)",
];

describe.skipIf(!hasFitz)("pdf-to-excel (requires PyMuPDF)", () => {
  it("extracts a ruled table into an xlsx with one sheet per table", async () => {
    const res = await runTool(makePdf(TABLE), "invoice.pdf", {});
    expect(res.statusCode).toBe(202);
    const row = await settledJobRow(JSON.parse(res.body).jobId);
    expect(row.status).toBe("completed");

    const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
    expect(outName).toBe("invoice.xlsx");
    const dl = await download(row.id, outName);
    expect(dl.headers["content-type"]).toContain("spreadsheetml.sheet");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(dl.rawPayload as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((ws) => ws.name)).toEqual(["Page 1 Table 1"]);
    const sheet = workbook.worksheets[0];
    expect(sheet.getCell("A1").value).toBe("Name");
    expect(sheet.getCell("C2").value).toBe("9.99");
    expect(sheet.getCell("A3").value).toBe("Gadget");
  }, 90_000);

  it("lays a page's text out line by line in text mode", async () => {
    const res = await runTool(makePdf(PROSE), "report.pdf", { mode: "text" });
    expect(res.statusCode).toBe(202);
    const row = await settledJobRow(JSON.parse(res.body).jobId);
    expect(row.status).toBe("completed");

    const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
    const dl = await download(row.id, outName);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(dl.rawPayload as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((ws) => ws.name)).toEqual(["Page 1"]);
    expect(workbook.worksheets[0].getCell("A1").value).toContain("Quarterly summary");
  }, 90_000);

  it("fails the job with NO_TEXT_LAYER instead of writing an empty workbook", async () => {
    const res = await runTool(makePdf(SCANNED), "scanned.pdf", {});
    expect(res.statusCode).toBe(202);
    const row = await settledJobRow(JSON.parse(res.body).jobId);
    expect(row.status).toBe("failed");
    const error = row.error as { message?: string; code?: string } | null;
    expect(error?.code).toBe("NO_TEXT_LAYER");
    expect(error?.message).toMatch(/OCR/);
  }, 90_000);

  it("says no tables were found when a text page has no ruling lines", async () => {
    const res = await runTool(makePdf(PROSE), "report.pdf", {});
    expect(res.statusCode).toBe(202);
    const row = await settledJobRow(JSON.parse(res.body).jobId);
    expect(row.status).toBe("failed");
    const error = row.error as { message?: string } | null;
    expect(error?.message).toMatch(/No tables were found/);
    expect(error?.message).toMatch(/full text mode/);
  }, 90_000);

  it("writes one CSV per table into a zip when the output is csv", async () => {
    // Two ruled tables on one page, so the ZIP path is exercised.
    const twoTables = [
      ...TABLE,
      "cells = [['Item', 'Qty', 'Amount'], ['Total', '2', '34.48'], ['Fee', '1', '0.99']]",
      "x0, y0, w, h = 72, 220, 60, 24",
      "for r in range(4): page.draw_line((x0, y0 + r * h), (x0 + 3 * w, y0 + r * h))",
      "for c in range(4): page.draw_line((x0 + c * w, y0), (x0 + c * w, y0 + 3 * h))",
      "for r, row in enumerate(cells):",
      "    for c, value in enumerate(row):",
      "        page.insert_text((x0 + c * w + 5, y0 + r * h + 16), value, fontsize=10)",
    ];
    const res = await runTool(makePdf(twoTables), "invoice.pdf", { output: "csv" });
    expect(res.statusCode).toBe(202);
    const row = await settledJobRow(JSON.parse(res.body).jobId);
    expect(row.status).toBe("completed");

    const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
    expect(outName).toBe("invoice_csv.zip");
    const dl = await download(row.id, outName);
    expect(dl.headers["content-type"]).toContain("application/zip");
    expect(dl.rawPayload.subarray(0, 2).toString("latin1")).toBe("PK");
  }, 90_000);
});
