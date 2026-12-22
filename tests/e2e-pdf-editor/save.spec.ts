import { readFileSync } from "node:fs";
import path from "node:path";
import {
  expect,
  MULTIPAGE_PDF,
  openPdf,
  probeDownloaded,
  saveAndDownload,
  test,
  waitForPageRendered,
} from "./helpers";

const PAGE_TEXTS = ["Page 1", "Page 2", "Page 3", "Page 4", "Page 5", "Page 6"];

test.describe("save", () => {
  test("saving with no edits downloads a PDF with the same text", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await expect(page.getByTestId("pe-topbar-undo")).toBeDisabled();
    await expect(page.getByTestId("pe-topbar-redo")).toBeDisabled();

    const out = await saveAndDownload(page);

    expect(path.basename(out)).toBe("multipage-6_edited.pdf");
    const probed = probeDownloaded(out);
    expect(probed.pages).toHaveLength(6);
    probed.pages.forEach((p, i) => {
      expect(p.text).toContain(PAGE_TEXTS[i]);
    });
    await expect(page.getByTestId("pe-save-label")).toHaveText("Save");
    await expect(page.getByTestId("pe-topbar-undo")).toBeDisabled();
    await expect(page.getByTestId("pe-topbar-redo")).toBeDisabled();
    await expect(page.getByTestId("pe-topbar-dirty")).toHaveCount(0);
  });

  test("Download from the menu recreates an expired session", async ({ pdfEditorPage: page }) => {
    const isSessionCreate = (res: import("@playwright/test").Response) =>
      res.request().method() === "POST" && /\/edit-pdf\/session$/.test(res.url());
    const opened = page.waitForResponse(isSessionCreate);
    await openPdf(page, MULTIPAGE_PDF);
    const { sessionId } = (await (await opened).json()) as { sessionId: string };
    await waitForPageRendered(page, 1);

    // The server forgets the session (idle sweep, restart).
    const token = await page.evaluate(() => localStorage.getItem("snapotter-token") ?? "");
    const deleted = await page.request.delete(
      `/api/v1/tools/pdf/edit-pdf/session/${encodeURIComponent(sessionId)}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    expect(deleted.status()).toBe(204);

    const recreated = page.waitForResponse(isSessionCreate);
    const download = page.waitForEvent("download");
    await page.getByTestId("pe-save-menu-toggle").click();
    await page.getByTestId("pe-save-download").click();
    expect((await recreated).ok()).toBe(true);
    const file = await download;
    const out = test.info().outputPath(file.suggestedFilename());
    await file.saveAs(out);
    expect(probeDownloaded(out).pages[2].text).toContain("Page 3");
  });

  test("Print hands the saved PDF to a hidden frame", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);

    await page.getByTestId("pe-save-menu-toggle").click();
    await page.getByTestId("pe-save-print").click();

    const frame = page.getByTestId("pe-print-frame");
    await expect(frame).toBeAttached();
    await expect(frame).toHaveAttribute("src", /^blob:/);
    await expect(page.getByTestId("pe-save-label")).toHaveText("Save");
  });

  test("saves from the phone's save menu @mobile", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await expect(page.getByTestId("pe-topbar-undo")).toBeDisabled();

    const out = await saveAndDownload(page);

    expect(path.basename(out)).toBe("multipage-6_edited.pdf");
    expect(probeDownloaded(out).pages[0].text).toContain("Page 1");
  });
});

interface LibraryFile {
  id: string;
  originalName: string;
  version: number;
  parentId: string | null;
}

async function authHeader(page: import("@playwright/test").Page) {
  const token = await page.evaluate(() => localStorage.getItem("snapotter-token") ?? "");
  return { authorization: `Bearer ${token}` };
}

async function libraryFiles(page: import("@playwright/test").Page): Promise<LibraryFile[]> {
  const res = await page.request.get("/api/v1/files?limit=200", {
    headers: await authHeader(page),
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { files: LibraryFile[] }).files;
}

test.describe("save to library", () => {
  test("a PDF opened from the library is saved as a new version of it", async ({
    pdfEditorPage: page,
  }) => {
    const upload = await page.request.post("/api/v1/files/upload", {
      headers: await authHeader(page),
      multipart: {
        file: {
          name: "library-source.pdf",
          mimeType: "application/pdf",
          buffer: readFileSync(MULTIPAGE_PDF),
        },
      },
    });
    expect(upload.status()).toBe(201);
    const [source] = ((await upload.json()) as { files: LibraryFile[] }).files;

    await page.getByTestId("pe-welcome-library").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /library-source\.pdf/ }).click();
    await dialog.getByRole("button", { name: /^Import/ }).click();
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await waitForPageRendered(page, 1);

    const noDownload = page.waitForEvent("download", { timeout: 3_000 }).then(
      () => true,
      () => false,
    );
    await page.getByTestId("pe-save-menu-toggle").click();
    await page.getByTestId("pe-save-library").click();
    await expect(page.getByText("Saved to your library")).toBeVisible();
    expect(await noDownload).toBe(false);

    const files = await libraryFiles(page);
    const version = files.find((f) => f.parentId === source.id);
    expect(version).toMatchObject({ version: source.version + 1 });
    // The original stays in the version chain, not in the latest list.
    expect(files.some((f) => f.id === source.id)).toBe(false);
  });

  test("Save downloads without writing to the library", async ({ pdfEditorPage: page }) => {
    const before = (await libraryFiles(page)).length;
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);

    await saveAndDownload(page);

    expect((await libraryFiles(page)).length).toBe(before);
  });

  test("a local PDF is added to the library as a new file", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);

    await page.getByTestId("pe-save-menu-toggle").click();
    await page.getByTestId("pe-save-library").click();
    await expect(page.getByText("Saved to your library")).toBeVisible();

    const added = (await libraryFiles(page)).filter(
      (f) => f.originalName === "multipage-6_edited.pdf",
    );
    expect(added.length).toBeGreaterThan(0);
    expect(added[0].parentId).toBeNull();
  });
});
