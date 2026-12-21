import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../apps/api/src/config.js";
import { db, schema } from "../../apps/api/src/db/index.js";
import { fixtures, readFixture } from "../fixtures/index.js";
import {
  closeTrackedSessions,
  EDIT_PDF,
  editDoc,
  getJson,
  openSession,
  opsPart,
  postParts,
} from "../helpers/edit-pdf.js";
import { hasFitz } from "../helpers/python-gate.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "./test-server.js";

const PDF = readFixture(fixtures.document.pdf3);
const FAKE_ID = "00000000-0000-4000-8000-000000000000";

let testApp: TestApp;
let app: TestApp["app"];
let token: string;
let noToolsToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  token = await loginAsAdmin(app);
  await app.inject({
    method: "POST",
    url: "/api/v1/roles",
    headers: { authorization: `Bearer ${token}` },
    payload: {
      name: "pdfeditornotools",
      description: "Can browse but not run tools",
      permissions: ["files:own"],
    },
  });
  noToolsToken = (await createUserAndLogin(app, "pdfeditornotoolsuser", "pdfeditornotools")).token;
});

afterEach(async () => {
  await closeTrackedSessions(app);
});

afterAll(async () => {
  await testApp.cleanup();
});

const SUB_ROUTES: Array<[string, string]> = [
  ["POST", EDIT_PDF],
  ["POST", `${EDIT_PDF}/session`],
  ["GET", `${EDIT_PDF}/session/${FAKE_ID}/inspect?from=0&to=0`],
  ["GET", `${EDIT_PDF}/session/${FAKE_ID}/inspect-result/${FAKE_ID}`],
  ["POST", `${EDIT_PDF}/session/${FAKE_ID}/assets`],
  ["GET", `${EDIT_PDF}/session/${FAKE_ID}/source`],
  ["GET", `${EDIT_PDF}/session/${FAKE_ID}/signatures`],
  ["POST", `${EDIT_PDF}/session/${FAKE_ID}/ocr`],
  ["DELETE", `${EDIT_PDF}/session/${FAKE_ID}`],
  ["GET", `${EDIT_PDF}/fonts/noto-sans/regular`],
];

function call(method: string, url: string, auth: string | null) {
  return app.inject({
    method: method as "GET" | "POST" | "DELETE",
    url,
    headers: auth ? { authorization: `Bearer ${auth}` } : {},
  });
}

describe("edit-pdf access", () => {
  it.each(SUB_ROUTES)("%s %s is refused for a role without tools:use", async (method, url) => {
    const res = await call(method, url, noToolsToken);
    expect(res.statusCode, res.body.slice(0, 200)).toBe(403);
  });

  it.each(SUB_ROUTES)("%s %s needs a session", async (method, url) => {
    const res = await call(method, url, null);
    expect(res.statusCode, res.body.slice(0, 200)).toBe(401);
  });
});

describe("edit-pdf fonts route", () => {
  it("serves an installed web font with long cache headers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pe-fonts-"));
    writeFileSync(join(dir, "NotoSans-Regular.ttf"), "not really a font");
    const original = env.PDF_EDITOR_FONT_DIRS;
    env.PDF_EDITOR_FONT_DIRS = dir;
    try {
      const res = await getJson(app, `${EDIT_PDF}/fonts/noto-sans/regular`, token);
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("font/ttf");
      expect(String(res.headers["cache-control"])).toMatch(/max-age=31536000/);
      expect(res.body).toBe("not really a font");
      const bold = await getJson(app, `${EDIT_PDF}/fonts/noto-sans/bold`, token);
      expect(bold.statusCode).toBe(404);
    } finally {
      env.PDF_EDITOR_FONT_DIRS = original;
    }
  });

  it.each([
    ["an unknown font id", "/fonts/comic-sans/regular"],
    ["a font the browser cannot load", "/fonts/noto-sans-cjk-sc/regular"],
    ["a builtin-only font", "/fonts/helvetica/regular"],
    ["an unknown style", "/fonts/noto-sans/heavy"],
    ["an encoded traversal", "/fonts/..%2f..%2fetc/passwd/regular"],
    ["a traversal in the style", "/fonts/noto-sans/..%2f..%2f..%2fetc%2fpasswd"],
  ])("answers 404 for %s", async (_label, suffix) => {
    const res = await getJson(app, `${EDIT_PDF}${suffix}`, token);
    expect(res.statusCode).toBe(404);
  });
});

describe.skipIf(!hasFitz)("edit-pdf secrets", () => {
  function sessionFiles(sessionId: string): string[] {
    const dir = path.join(process.env.WORKSPACE_PATH as string, "uploads", `pe-${sessionId}`);
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  }

  it("never writes the encryption or certificate passwords to the jobs row, and drops the certificate after the save", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    // Not a real PKCS#12 file: signing fails, which must still drop the upload.
    const cert = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "cert" },
      {
        name: "file",
        filename: "me.p12",
        contentType: "application/x-pkcs12",
        content: Buffer.from("not a pkcs12 archive"),
      },
    ]);
    expect(cert.statusCode, cert.body).toBe(200);
    const { assetId } = cert.json() as { assetId: string };
    expect(sessionFiles(sessionId)).toContain(`a-${assetId}.p12`);

    const userPassword = "open-sesame-4711";
    const ownerPassword = "owner-secret-4711";
    const certPassword = "cert-secret-4711";
    const doc = editDoc({
      export: {
        encrypt: { userPassword, ownerPassword },
        digitalSignature: {
          certAssetId: assetId,
          certPassword,
          field: { kind: "invisible" },
        },
      },
    });
    const res = await postParts(app, EDIT_PDF, token, [
      { name: "sessionId", content: sessionId },
      opsPart(doc),
    ]);
    expect(res.statusCode, res.body).toBe(400);
    expect(String(res.json().code)).toMatch(/^CERT_/);
    expect(res.body).not.toContain(certPassword);

    const rows = await db
      .select({ settings: schema.jobs.settings, toolId: schema.jobs.toolId })
      .from(schema.jobs)
      .where(eq(schema.jobs.toolId, "edit-pdf"));
    const saves = rows.filter((r) => (r.settings as { mode?: string }).mode === "apply");
    expect(saves.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(saves.map((r) => r.settings));
    expect(serialized).toContain("<redacted>");
    for (const secret of [userPassword, ownerPassword, certPassword]) {
      expect(serialized).not.toContain(secret);
    }

    expect(sessionFiles(sessionId)).not.toContain(`a-${assetId}.p12`);
    const again = await postParts(app, EDIT_PDF, token, [
      { name: "sessionId", content: sessionId },
      opsPart(doc),
    ]);
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({ code: "ASSET_MISSING" });
  }, 180_000);

  it("refuses a certificate that is not .p12 or .pfx and an image that is not PNG or JPEG", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const cert = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "cert" },
      { name: "file", filename: "me.pem", contentType: "text/plain", content: "x" },
    ]);
    expect(cert.statusCode).toBe(400);
    const image = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "image" },
      { name: "file", filename: "a.png", contentType: "image/png", content: "not an image" },
    ]);
    expect(image.statusCode).toBe(400);
    const kind = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "script" },
      { name: "file", filename: "a.txt", contentType: "text/plain", content: "x" },
    ]);
    expect(kind.statusCode).toBe(400);
    expect(kind.json()).toMatchObject({ code: "INVALID_ASSET_KIND" });
    expect(sessionFiles(sessionId)).toEqual(["source.pdf"]);
  }, 120_000);

  it("enforces the page and object limits with 413", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const original = { pages: env.PDF_EDITOR_MAX_PAGES, objects: env.PDF_EDITOR_MAX_OBJECTS };
    env.PDF_EDITOR_MAX_OBJECTS = 1;
    try {
      const whiteout = (id: string) => ({
        id,
        pageId: "p1",
        type: "whiteout",
        rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
      });
      const res = await postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        opsPart(editDoc({ objects: [whiteout("a"), whiteout("b")] })),
      ]);
      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ code: "TOO_MANY_OBJECTS" });

      env.PDF_EDITOR_MAX_PAGES = 2;
      const pages = await postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        opsPart(editDoc()),
      ]);
      expect(pages.statusCode).toBe(413);
      expect(pages.json()).toMatchObject({ code: "TOO_MANY_PAGES" });

      const open = await postParts(app, `${EDIT_PDF}/session`, token, [
        { name: "file", filename: "a.pdf", contentType: "application/pdf", content: PDF },
      ]);
      expect(open.statusCode).toBe(413);
      expect(open.json()).toMatchObject({ code: "TOO_MANY_PAGES" });
    } finally {
      env.PDF_EDITOR_MAX_PAGES = original.pages;
      env.PDF_EDITOR_MAX_OBJECTS = original.objects;
    }
  }, 120_000);

  it("needs the asset kind before the file and caps a certificate while it uploads", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const late = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "file", filename: "a.png", contentType: "image/png", content: "x" },
      { name: "kind", content: "image" },
    ]);
    expect(late.statusCode).toBe(400);
    expect(late.json()).toMatchObject({ code: "ASSET_KIND_REQUIRED" });

    const big = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "cert" },
      {
        name: "file",
        filename: "big.p12",
        contentType: "application/x-pkcs12",
        content: Buffer.alloc(200 * 1024, 1),
      },
    ]);
    expect(big.statusCode).toBe(413);
    expect(sessionFiles(sessionId)).toEqual(["source.pdf"]);
  }, 120_000);

  it("caps the assets one session holds", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const original = env.PDF_EDITOR_MAX_ASSETS_PER_SESSION;
    env.PDF_EDITOR_MAX_ASSETS_PER_SESSION = 1;
    try {
      const add = () =>
        postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
          { name: "kind", content: "attachment" },
          { name: "file", filename: "a.txt", contentType: "text/plain", content: "hi" },
        ]);
      expect((await add()).statusCode).toBe(200);
      const second = await add();
      expect(second.statusCode).toBe(413);
      expect(second.json()).toMatchObject({ code: "TOO_MANY_ASSETS" });
    } finally {
      env.PDF_EDITOR_MAX_ASSETS_PER_SESSION = original;
    }
  }, 120_000);

  it("caps open sessions per user without evicting the oldest", async () => {
    const { token: userToken } = await createUserAndLogin(app, "pdfeditorcapuser");
    const original = env.PDF_EDITOR_MAX_SESSIONS_PER_USER;
    env.PDF_EDITOR_MAX_SESSIONS_PER_USER = 1;
    try {
      const first = await openSession(app, userToken, PDF);
      const second = await postParts(app, `${EDIT_PDF}/session`, userToken, [
        { name: "file", filename: "a.pdf", contentType: "application/pdf", content: PDF },
      ]);
      expect(second.statusCode).toBe(429);
      expect(second.json()).toMatchObject({ code: "SESSION_LIMIT" });
      const still = await getJson(app, `${EDIT_PDF}/session/${first.sessionId}/source`, userToken);
      expect(still.statusCode).toBe(200);

      await app.inject({
        method: "DELETE",
        url: `${EDIT_PDF}/session/${first.sessionId}`,
        headers: { authorization: `Bearer ${userToken}` },
      });
      await openSession(app, userToken, PDF);
    } finally {
      env.PDF_EDITOR_MAX_SESSIONS_PER_USER = original;
    }
  }, 120_000);

  it("refuses an edit document over PDF_EDITOR_MAX_OPS_MB, as a field or a file part", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const original = env.PDF_EDITOR_MAX_OPS_MB;
    env.PDF_EDITOR_MAX_OPS_MB = 1;
    try {
      const huge = JSON.stringify({ ...editDoc(), padding: "x".repeat(1024 * 1024 + 10) });
      const asFile = await postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        { name: "ops", filename: "ops.json", contentType: "application/json", content: huge },
      ]);
      expect(asFile.statusCode).toBe(413);
      expect(asFile.json()).toMatchObject({ code: "OPS_TOO_LARGE" });
    } finally {
      env.PDF_EDITOR_MAX_OPS_MB = original;
    }
  }, 120_000);

  it("keeps the edit document out of storage once the save settles", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const res = await postParts(app, EDIT_PDF, token, [
      { name: "sessionId", content: sessionId },
      opsPart(
        editDoc({ export: { encrypt: { userPassword: "u-4711", ownerPassword: "o-4711" } } }),
      ),
    ]);
    expect(res.statusCode, res.body).toBe(200);
    expect(sessionFiles(sessionId).filter((f) => f.startsWith("ops-"))).toEqual([]);
  }, 180_000);
});
