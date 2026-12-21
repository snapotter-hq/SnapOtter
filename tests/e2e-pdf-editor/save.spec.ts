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
