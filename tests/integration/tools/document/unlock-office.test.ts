import { unzipSync, zipSync } from "@test/fflate";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../../../apps/api/src/db/index.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { hasMsoffcrypto } from "../../../helpers/python-gate.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function postOffice(filename: string, buffer: Buffer, settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    {
      name: "file",
      filename,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      content: buffer,
    },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/unlock-office",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

function parseEnvelope(body: string): { downloadUrl: string; jobId: string } {
  return JSON.parse(body);
}

async function fetchParts(downloadUrl: string): Promise<Record<string, string>> {
  const res = await testApp.app.inject({ method: "GET", url: downloadUrl });
  expect(res.statusCode).toBe(200);
  const files = unzipSync(new Uint8Array(res.rawPayload));
  const out: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) out[name] = new TextDecoder().decode(data);
  return out;
}

describe("unlock-office", () => {
  it("removes sheet and workbook protection from an xlsx without a password", async () => {
    const res = await postOffice("book.xlsx", readFixture(fixtures.document.protectedXlsx), {});
    expect(res.statusCode).toBe(200);
    const envelope = parseEnvelope(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const parts = await fetchParts(envelope.downloadUrl);
    expect(parts["xl/worksheets/sheet1.xml"]).not.toContain("sheetProtection");
    expect(parts["xl/workbook.xml"]).not.toContain("workbookProtection");
    expect(parts["xl/worksheets/sheet1.xml"]).toContain("SnapOtter");
  }, 60_000);

  it("removes document protection from a docx and modifyVerifier from a pptx", async () => {
    const docx = await postOffice("notes.docx", readFixture(fixtures.document.protectedDocx), {});
    expect(docx.statusCode).toBe(200);
    const docxParts = await fetchParts(parseEnvelope(docx.body).downloadUrl);
    expect(docxParts["word/settings.xml"]).not.toContain("documentProtection");

    const pptx = await postOffice("deck.pptx", readFixture(fixtures.document.protectedPptx), {});
    expect(pptx.statusCode).toBe(200);
    const pptxParts = await fetchParts(parseEnvelope(pptx.body).downloadUrl);
    expect(pptxParts["ppt/presentation.xml"]).not.toContain("modifyVerifier");
  }, 60_000);

  it("asks for a password when an encrypted package is uploaded without one", async () => {
    const res = await postOffice(
      "encrypted.xlsx",
      readFixture(fixtures.document.encryptedXlsx),
      {},
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("PASSWORD_REQUIRED");
  }, 60_000);

  it.skipIf(!hasMsoffcrypto)(
    "decrypts an encrypted package with the known password",
    async () => {
      const res = await postOffice("encrypted.xlsx", readFixture(fixtures.document.encryptedXlsx), {
        password: "test123",
      });
      expect(res.statusCode).toBe(200);

      const parts = await fetchParts(parseEnvelope(res.body).downloadUrl);
      expect(parts["[Content_Types].xml"]).toBeDefined();
      expect(parts["xl/workbook.xml"]).toContain("<workbook");
    },
    60_000,
  );

  it.skipIf(!hasMsoffcrypto)(
    "rejects a wrong password with a coded 400",
    async () => {
      const res = await postOffice("encrypted.xlsx", readFixture(fixtures.document.encryptedXlsx), {
        password: "wrongPassword",
      });
      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.code).toBe("INVALID_PASSWORD");
      expect(JSON.stringify(body)).not.toMatch(/msoffcrypto|Traceback/);
    },
    60_000,
  );

  it("rejects corrupt input", async () => {
    const res = await postOffice("book.xlsx", Buffer.from("not an office file"), {});
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/couldn't be opened as an Office/);
  });

  it("rejects a zip that is not an Office package", async () => {
    const notOffice = Buffer.from(zipSync({ "hello.txt": new TextEncoder().encode("hi") }));
    const res = await postOffice("book.xlsx", notOffice, {});
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("NOT_OFFICE_PACKAGE");
  }, 60_000);

  it("redacts the password in the jobs row", async () => {
    // The tool does not need msoffcrypto to reach the audit-redaction path when
    // the package is plain: the password is simply not used.
    const res = await postOffice("book.xlsx", readFixture(fixtures.document.protectedXlsx), {
      password: "doNotPersist",
    });
    expect(res.statusCode).toBe(200);
    const { jobId } = parseEnvelope(res.body);
    const [row] = await db
      .select({ settings: schema.jobs.settings })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId));
    expect(JSON.stringify(row?.settings)).not.toContain("doNotPersist");
    expect(JSON.stringify(row?.settings)).toContain("<redacted>");
  }, 60_000);
});
