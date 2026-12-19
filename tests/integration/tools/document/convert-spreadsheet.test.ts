// convert-spreadsheet integration suite.
// Requires LibreOffice (soffice). Skips locally (soffice absent on dev Macs);
// the Docker compose smoke is the real proof that this tool works end to end
// against the containerised LibreOffice install.

import { createRequire } from "node:module";
import { resolve } from "node:path";
import { sofficeAvailable } from "@snapotter/doc-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const requireFromApi = createRequire(resolve(__dirname, "../../../../apps/api/package.json"));
const ExcelJS = requireFromApi("exceljs") as typeof import("exceljs");

const XLSX = readFixture(fixtures.document.tiny("xlsx"));

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(filename: string, content: Buffer, settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/octet-stream", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/convert-spreadsheet",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function pollJob(jobId: string) {
  const { db, schema } = await import("../../../../apps/api/src/db/index.js");
  const { eq } = await import("drizzle-orm");
  let row: { status: string; outputRefs: unknown; error: unknown } | undefined;
  for (let i = 0; i < 120; i++) {
    [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    if (row && ["completed", "failed", "canceled"].includes(row.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return row;
}

describe.skipIf(!sofficeAvailable())("convert-spreadsheet (requires soffice)", () => {
  it("writes formula-looking text cells as text in the csv output (#6023)", async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("S").addRow(["=1+1", -3, "@SUM(A1)", "ok"]);
    const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());
    const res = await runTool("formulas.xlsx", xlsx, { format: "csv" });
    expect(res.statusCode).toBe(202);
    const row = await pollJob(JSON.parse(res.body).jobId);
    if (!row) throw new Error("job row not found after polling");
    expect(row.status).toBe("completed");
    const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
    const dl = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/download/${JSON.parse(res.body).jobId}/${encodeURIComponent(outName)}`,
    });
    expect(dl.payload.trim()).toBe(`"'=1+1",-3,"'@SUM(A1)",ok`);
  }, 90_000);

  it("converts xlsx to ods (PK magic)", async () => {
    const res = await runTool("tiny.xlsx", XLSX, { format: "ods" });
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    const row = await pollJob(jobId);
    if (!row) throw new Error("job row not found after polling");
    expect(row.status).toBe("completed");
    const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
    const dl = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/download/${jobId}/${encodeURIComponent(outName)}`,
    });
    expect(dl.statusCode).toBe(200);
    // ODS is a ZIP (PK magic)
    expect(dl.rawPayload.subarray(0, 2).toString()).toBe("PK");
  }, 90_000);

  it("converts csv to xlsx (PK magic)", async () => {
    const csvContent = Buffer.from("id,name\n1,alpha\n");
    const res = await runTool("data.csv", csvContent, { format: "xlsx" });
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    const row = await pollJob(jobId);
    if (!row) throw new Error("job row not found after polling");
    expect(row.status).toBe("completed");
    const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
    const dl = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/download/${jobId}/${encodeURIComponent(outName)}`,
    });
    expect(dl.statusCode).toBe(200);
    // XLSX is a ZIP (PK magic)
    expect(dl.rawPayload.subarray(0, 2).toString()).toBe("PK");
  }, 90_000);
});

it("rejects missing format with 400", async () => {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: "tiny.xlsx", contentType: "application/octet-stream", content: XLSX },
    { name: "settings", content: JSON.stringify({}) },
  ]);
  const res = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/convert-spreadsheet",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
  expect(res.statusCode).toBe(400);
});
