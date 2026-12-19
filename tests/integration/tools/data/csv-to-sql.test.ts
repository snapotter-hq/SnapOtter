import { createRequire } from "node:module";
import { resolve } from "node:path";
import type ExcelJSType from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const CSV = readFixture(fixtures.data.csv);
// exceljs is an apps/api dependency, not a root one.
const ExcelJS = createRequire(resolve(__dirname, "../../../../apps/api/package.json"))(
  "exceljs",
) as typeof ExcelJSType;

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(filename: string, content: Buffer, settings: Record<string, unknown> = {}) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/octet-stream", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/csv-to-sql",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function runAndDownload(
  filename: string,
  content: Buffer,
  settings: Record<string, unknown> = {},
): Promise<string> {
  const res = await runTool(filename, content, settings);
  expect(res.statusCode).toBe(200);
  const envelope = JSON.parse(res.body);
  expect(envelope.downloadUrl).toBeDefined();
  const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
  expect(dl.statusCode).toBe(200);
  return dl.payload;
}

describe("csv-to-sql (pure JS, no skipIf)", () => {
  it("converts CSV to PostgreSQL CREATE TABLE and INSERT statements", async () => {
    const sql = await runAndDownload("people.csv", CSV, { tableName: "people" });
    expect(sql).toBe(
      [
        'CREATE TABLE "people" (',
        '  "name" TEXT,',
        '  "age" INTEGER',
        ");",
        "",
        'INSERT INTO "people" ("name", "age") VALUES',
        "  ('Ada', 36),",
        "  ('Grace', 45),",
        "  ('Alan', 41);",
        "",
      ].join("\n"),
    );
  }, 30_000);

  it("quotes MySQL identifiers and escapes single quotes in values", async () => {
    const csv = Buffer.from("name,note\nO'Brien,back\\slash\n");
    const sql = await runAndDownload("quotes.csv", csv, {
      dialect: "mysql",
      tableName: "people",
    });
    expect(sql).toContain("CREATE TABLE `people` (");
    expect(sql).toContain("`name` TEXT");
    expect(sql).toContain("('O''Brien',");
    expect(sql).toContain(String.raw`'back\\slash'`);
  }, 30_000);

  it("converts an XLSX worksheet, keeping ISO dates as TIMESTAMP", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Data");
    sheet.addRow(["name", "count", "when"]);
    sheet.addRow(["Ada", 3, new Date(Date.UTC(2024, 0, 2))]);
    const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());

    const sql = await runAndDownload("sheet.xlsx", xlsx, { tableName: "events" });
    expect(sql).toContain('"count" INTEGER');
    expect(sql).toContain('"when" TIMESTAMP');
    expect(sql).toContain("('Ada', 3, '2024-01-02T00:00:00.000Z')");
  }, 30_000);

  it("reads the requested worksheet of a multi-sheet workbook", async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("One").addRow(["sheet", "one"]);
    const two = workbook.addWorksheet("Two");
    two.addRow(["sheet", "two"]);
    two.addRow(["value", "two"]);
    const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());

    expect(await runAndDownload("two.xlsx", xlsx, { sheet: 2 })).toContain("'two'");

    const missing = await runTool("two.xlsx", xlsx, { sheet: 3 });
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toContain("Worksheet 3 not found (workbook has 2 sheets)");
  }, 30_000);

  it("omits CREATE TABLE and splits batches when asked", async () => {
    const sql = await runAndDownload("counts.csv", Buffer.from("n\n1\n2\n3\n"), {
      createTable: false,
      rowsPerInsert: 2,
    });
    expect(sql).not.toContain("CREATE TABLE");
    expect(sql.match(/INSERT INTO/g)).toHaveLength(2);
  }, 30_000);

  it("refuses duplicate headers with a 400", async () => {
    const res = await runTool("dup.csv", Buffer.from("a,a\n1,2\n"));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/duplicate column headers: a/i);
  }, 30_000);
});
