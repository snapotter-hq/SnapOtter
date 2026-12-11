import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { getStoredFilePath } from "../../../apps/api/src/lib/file-storage.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

/**
 * The office-document preview used to answer every failure in its staging and
 * conversion block with a 422 "Could not generate document preview" and no
 * report (#1404). A full disk, an unwritable preview dir, or a stored file
 * missing from disk is the server's fault: it has to be a 500 that reaches
 * error reporting. Only a document LibreOffice can't convert stays a 422.
 *
 * LibreOffice is faked so this runs without it; the point is how the route
 * classifies each failure.
 *
 * Both fault cases once made the preview directory itself read-only (#1538).
 * The directory has belonged to the fork since #1471, so the cache-write case
 * now blocks one file's cache path rather than the directory, and the staging
 * case restores the mode it found instead of a fixed 0o755.
 */
const mocks = vi.hoisted(() => ({
  reportError: vi.fn(),
  convert: vi.fn(),
}));

vi.mock("../../../apps/api/src/lib/error-report.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/error-report.js")>();
  return { ...actual, reportError: mocks.reportError };
});

vi.mock("@snapotter/doc-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/doc-engine")>();
  return { ...actual, sofficeAvailable: () => true, convertDocument: mocks.convert };
});

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp({ envelope: true });
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

beforeEach(() => {
  mocks.reportError.mockReset();
  mocks.convert.mockReset();
  // A successful conversion writes input.pdf next to the input copy.
  mocks.convert.mockImplementation(async (_input: string, outDir: string) => {
    await writeFile(join(outDir, "input.pdf"), "%PDF-1.4 converted");
  });
});

async function uploadDocx(): Promise<{ id: string; storedName: string }> {
  const payload = createMultipartPayload([
    { name: "file", filename: "report.docx", contentType: DOCX_MIME, content: Buffer.from("docx") },
  ]);
  const res = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/files/upload",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": payload.contentType },
    body: payload.body,
  });
  expect(res.statusCode, res.body).toBe(201);
  const { id } = JSON.parse(res.body).files[0] as { id: string };
  const [row] = await db.select().from(schema.userFiles).where(eq(schema.userFiles.id, id));
  expect(row?.mimeType).toBe(DOCX_MIME);
  return { id, storedName: row?.storedName ?? "" };
}

function getPreview(id: string) {
  return testApp.app.inject({
    method: "GET",
    url: `/api/v1/files/${id}/preview`,
    headers: { authorization: `Bearer ${adminToken}` },
  });
}

function previewReports() {
  return mocks.reportError.mock.calls.filter(
    ([, ctx]) => (ctx as { route?: string }).route === "/api/v1/files/:id/preview",
  );
}

function previewDirPath(): string {
  return join(env.FILES_STORAGE_PATH, ".previews");
}

/**
 * Run one request with the preview directory read-only, then put the directory
 * back exactly as it was found (#1538).
 *
 * Clearing the write bits on the whole directory is a blunt fault, so it has to
 * stay inside this file: the directory belongs to the fork since #1471, and
 * tests in a file run one at a time, so no other file's preview can land in the
 * window. Restoring the mode read here rather than a fixed 0o755 matters under
 * a restrictive umask, where mkdir leaves the directory 0o700 and a 0o755
 * restore would widen it behind the operator's back.
 */
async function whilePreviewDirReadOnly<T>(run: () => Promise<T>): Promise<T> {
  const dir = previewDirPath();
  const mode = (await stat(dir)).mode & 0o777;
  await chmod(dir, mode & ~0o222);
  try {
    return await run();
  } finally {
    await chmod(dir, mode);
  }
}

describe("document preview failure classification (#1404)", () => {
  it("still converts and caches a document when nothing goes wrong", async () => {
    const { id } = await uploadDocx();
    const res = await getPreview(id);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("converted");
    expect(previewReports()).toHaveLength(0);
  });

  it("keeps a failed conversion as a 422 bad document, unreported", async () => {
    mocks.convert.mockRejectedValueOnce(new Error("soffice: source file could not be loaded"));
    const { id } = await uploadDocx();
    const res = await getPreview(id);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: "Could not generate document preview" });
    expect(previewReports()).toHaveLength(0);
  });

  it("answers a conversion that couldn't start with a reported 500 (#1439)", async () => {
    // What convertDocument rejects with when the spawn itself fails: a Node
    // SystemError, not anything LibreOffice said about the document.
    mocks.convert.mockRejectedValueOnce(
      Object.assign(new Error("spawn soffice EMFILE"), {
        code: "EMFILE",
        errno: -24,
        syscall: "spawn soffice",
      }),
    );
    const { id } = await uploadDocx();
    const res = await getPreview(id);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: "Could not generate document preview" });
    expect(previewReports()).toHaveLength(1);
  });

  it("keeps a LibreOffice timeout as a 422 bad document, unreported (#1439)", async () => {
    mocks.convert.mockRejectedValueOnce(new Error("LibreOffice timed out after 120s"));
    const { id } = await uploadDocx();
    const res = await getPreview(id);
    expect(res.statusCode).toBe(422);
    expect(previewReports()).toHaveLength(0);
  });

  it("answers a stored file missing from disk with a reported 500", async () => {
    const { id, storedName } = await uploadDocx();
    await rm(getStoredFilePath(storedName), { force: true });

    const res = await getPreview(id);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: "Could not prepare document preview" });
    expect(mocks.convert).not.toHaveBeenCalled();
    expect(previewReports()).toHaveLength(1);
    // The temp dir mkdtemp made before the copy failed is removed. The route's
    // finally runs after the reply is sent, so inject can resolve first: wait.
    const previewDir = join(env.FILES_STORAGE_PATH, ".previews");
    await vi.waitFor(
      async () => {
        expect((await readdir(previewDir)).filter((n) => n.startsWith(`${id}-`))).toEqual([]);
      },
      { timeout: 5_000 },
    );
  });

  it("gives concurrent cold requests their own conversion and caches a complete PDF (#1319)", async () => {
    const outDirs: string[] = [];
    // Neither conversion finishes until both have started, so the second
    // request can't find the first one's result already cached. Capped so a
    // regression fails instead of hanging.
    let releaseBoth = () => {};
    const bothStarted = new Promise<void>((r) => {
      releaseBoth = r;
    });
    mocks.convert.mockImplementation(async (_input: string, outDir: string) => {
      outDirs.push(outDir);
      if (outDirs.length === 2) releaseBoth();
      await Promise.race([bothStarted, new Promise((r) => setTimeout(r, 5_000))]);
      await writeFile(join(outDir, "input.pdf"), `%PDF complete ${basename(outDir)}`);
    });
    const { id } = await uploadDocx();

    const [a, b] = await Promise.all([getPreview(id), getPreview(id)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(outDirs).toHaveLength(2);
    expect(new Set(outDirs).size, "each request converts in its own temp dir").toBe(2);

    const cached = await readFile(join(env.FILES_STORAGE_PATH, ".previews", `${id}.pdf`), "utf8");
    expect(outDirs.map((d) => `%PDF complete ${basename(d)}`)).toContain(cached);
  });

  it("answers a failed cache write with a reported 500, for that file alone (#1319, #1538)", async () => {
    const blocked = await uploadDocx();
    const other = await uploadDocx();
    mocks.reportError.mockReset();
    // A non-empty directory where the finished PDF has to land: the rename
    // fails for this id alone. A read-only preview directory would instead
    // take every preview in the fork down for the length of the window (#1538).
    const blockedCache = join(previewDirPath(), `${blocked.id}.pdf`);
    mocks.convert.mockImplementation(async (input: string, outDir: string) => {
      await writeFile(join(outDir, "input.pdf"), "%PDF-1.4 converted");
      if (input.includes(blocked.id)) await mkdir(join(blockedCache, "keep"), { recursive: true });
    });
    try {
      // Both convert at once: one file's blocked cache path must not cost the
      // other file its preview.
      const [blockedRes, otherRes] = await Promise.all([
        getPreview(blocked.id),
        getPreview(other.id),
      ]);
      expect(blockedRes.statusCode).toBe(500);
      expect(blockedRes.json()).toMatchObject({ error: "Could not store preview" });
      expect(previewReports()).toHaveLength(1);
      expect(otherRes.statusCode).toBe(200);
      expect(otherRes.body).toContain("converted");
    } finally {
      await rm(blockedCache, { recursive: true, force: true });
    }
  });

  // Root ignores directory permissions, so an unwritable dir can't be staged there.
  it.skipIf(process.getuid?.() === 0)(
    "answers an unwritable preview directory with a reported 500",
    async () => {
      const previewDir = previewDirPath();
      await getPreview((await uploadDocx()).id); // make sure the dir exists
      mocks.reportError.mockReset();
      // Deliberately not the 0o755 the old restore put back, so restoring a
      // fixed mode instead of the one found fails the assertion below.
      await chmod(previewDir, 0o700);
      const { id } = await uploadDocx();

      const res = await whilePreviewDirReadOnly(() => getPreview(id));
      expect(res.statusCode).toBe(500);
      expect(res.json()).toMatchObject({ error: "Could not prepare document preview" });
      expect(previewReports()).toHaveLength(1);
      expect((await stat(previewDir)).mode & 0o777, "restores the mode it found").toBe(0o700);
    },
  );
});
