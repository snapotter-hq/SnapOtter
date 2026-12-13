import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, zipSync } from "@test/fflate";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerUnlockOffice } from "../../../apps/api/src/routes/tools/unlock-office.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

const decryptOfficePy = vi.fn();

vi.mock("@snapotter/doc-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/doc-engine")>()),
  decryptOfficePy: (...args: unknown[]) => decryptOfficePy(...args),
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ get: () => null }),
        all: () => [],
      }),
    }),
    insert: () => ({ values: () => ({ run: vi.fn() }) }),
  },
  pool: {},
  closeDb: async () => {},
  schema: { settings: {}, userFiles: { id: {} }, jobs: { id: {}, status: {} } },
}));

vi.mock("../../../apps/api/src/config.js", () => ({
  env: {
    BASE_PATH: "",
    WORKSPACE_PATH: "/tmp/test",
    MAX_MEGAPIXELS: 100,
    MAX_SVG_SIZE_MB: 10,
    MAX_UPLOAD_SIZE_MB: 50,
    RATE_LIMIT_PER_MIN: 0,
    LIBREOFFICE_TIMEOUT_S: 120,
    GS_TIMEOUT_S: 120,
  },
}));

function createMockApp(): FastifyInstance {
  return { post: vi.fn() } as unknown as FastifyInstance;
}

async function withScratch<T>(fn: (scratchDir: string) => Promise<T>): Promise<T> {
  const scratchDir = await mkdtemp(join(tmpdir(), "snapotter-unlock-office-"));
  try {
    return await fn(scratchDir);
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
}

function createCtx(scratchDir: string, buffer: Buffer, filename = "book.xlsx") {
  return {
    inputs: [{ buffer, filename, ref: "uploads/job/book.xlsx" }],
    settings: {},
    scratchDir,
    signal: new AbortController().signal,
    report: vi.fn(),
  };
}

function parts(buffer: Buffer): Record<string, string> {
  const files = unzipSync(new Uint8Array(buffer));
  const out: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) out[name] = new TextDecoder().decode(data);
  return out;
}

const ENCRYPTED_HEADER = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00,
]);

afterEach(() => {
  vi.clearAllMocks();
});

describe("unlock-office route processor", () => {
  it("strips sheet and workbook protection from a plain xlsx without a password", async () => {
    registerUnlockOffice(createMockApp());
    const input = readFixture(fixtures.document.protectedXlsx);

    await withScratch(async (scratchDir) => {
      const result = await getToolConfig("unlock-office")?.processV2?.(
        createCtx(scratchDir, input),
      );
      expect(result?.filename).toBe("book_unlocked.xlsx");
      expect(result?.contentType).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      expect(result?.resultPayload).toEqual({
        decrypted: false,
        removed: ["workbookProtection", "sheetProtection"],
      });
      expect(decryptOfficePy).not.toHaveBeenCalled();

      const out = parts(await readFile(result?.scratchPath as string));
      expect(out["xl/worksheets/sheet1.xml"]).not.toContain("sheetProtection");
      expect(out["xl/workbook.xml"]).not.toContain("workbookProtection");
      expect(out["xl/worksheets/sheet1.xml"]).toContain("SnapOtter");
    });
  });

  it("strips document protection from a docx and modifyVerifier from a pptx", async () => {
    registerUnlockOffice(createMockApp());

    await withScratch(async (scratchDir) => {
      const docx = await getToolConfig("unlock-office")?.processV2?.(
        createCtx(scratchDir, readFixture(fixtures.document.protectedDocx), "notes.docx"),
      );
      expect(docx?.filename).toBe("notes_unlocked.docx");
      expect(parts(await readFile(docx?.scratchPath as string))["word/settings.xml"]).not.toContain(
        "documentProtection",
      );

      const pptx = await getToolConfig("unlock-office")?.processV2?.(
        createCtx(scratchDir, readFixture(fixtures.document.protectedPptx), "deck.pptx"),
      );
      expect(pptx?.filename).toBe("deck_unlocked.pptx");
      expect(
        parts(await readFile(pptx?.scratchPath as string))["ppt/presentation.xml"],
      ).not.toContain("modifyVerifier");
    });
  });

  it("asks for a password when the package is encrypted", async () => {
    registerUnlockOffice(createMockApp());
    await withScratch(async (scratchDir) => {
      await expect(
        getToolConfig("unlock-office")?.processV2?.(createCtx(scratchDir, ENCRYPTED_HEADER)),
      ).rejects.toMatchObject({ name: "ToolInputError", code: "PASSWORD_REQUIRED" });
      expect(decryptOfficePy).not.toHaveBeenCalled();
    });
  });

  it("decrypts with a known password, then strips protection from the result", async () => {
    registerUnlockOffice(createMockApp());
    decryptOfficePy.mockImplementationOnce(async (_in: string, out: string) => {
      await writeFile(out, readFixture(fixtures.document.protectedXlsx));
      return { decrypted: true };
    });

    await withScratch(async (scratchDir) => {
      const ctx = {
        ...createCtx(scratchDir, ENCRYPTED_HEADER),
        settings: { password: "test123" },
      };
      const result = await getToolConfig("unlock-office")?.processV2?.(ctx);
      expect(decryptOfficePy).toHaveBeenCalledWith(
        join(scratchDir, "in-book.xlsx"),
        join(scratchDir, "decrypted-book.xlsx"),
        "test123",
        { signal: ctx.signal },
      );
      expect(result?.resultPayload).toEqual({
        decrypted: true,
        removed: ["workbookProtection", "sheetProtection"],
      });
      expect(parts(await readFile(result?.scratchPath as string))["xl/workbook.xml"]).not.toContain(
        "workbookProtection",
      );
    });
  });

  it("warns when an unencrypted package has no protection to remove", async () => {
    registerUnlockOffice(createMockApp());
    await withScratch(async (scratchDir) => {
      const result = await getToolConfig("unlock-office")?.processV2?.(
        createCtx(scratchDir, readFixture(fixtures.document.tiny("xlsx"))),
      );
      expect(result?.resultPayload).toEqual({ decrypted: false, removed: [] });
      expect(result?.warnings).toEqual([
        "No sheet, workbook, document, or presentation protection was found.",
      ]);
    });
  });

  it("rejects a zip that is not an Office package", async () => {
    registerUnlockOffice(createMockApp());
    const notOffice = Buffer.from(zipSync({ "hello.txt": new TextEncoder().encode("hi") }));

    await withScratch(async (scratchDir) => {
      await expect(
        getToolConfig("unlock-office")?.processV2?.(createCtx(scratchDir, notOffice)),
      ).rejects.toMatchObject({ name: "ToolInputError", code: "NOT_OFFICE_PACKAGE" });
    });
  });

  it("redacts the password for the audit log", () => {
    registerUnlockOffice(createMockApp());
    const config = getToolConfig("unlock-office");
    expect(config?.redactSettingsForAudit?.({ password: "s3cret" })).toEqual({
      password: "<redacted>",
    });
    expect(config?.redactSettingsForAudit?.({})).toEqual({});
  });
});
