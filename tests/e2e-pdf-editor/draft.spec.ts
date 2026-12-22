import {
  basePage,
  draftDoc,
  expect,
  IMAGE_FIXTURE,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeDownloaded,
  readDrafts,
  saveAndDownload,
  seedDraft,
  test,
  waitForPageRendered,
} from "./helpers";

// No editing tool exists yet, so each spec seeds the draft a crash would have
// left (page 1 turned a quarter) straight into IndexedDB and drives the
// recovery, autosave and cleanup through the real UI.
function rotatedFirstPage() {
  return draftDoc([basePage(0, 90), ...[1, 2, 3, 4, 5].map((i) => basePage(i))]);
}

async function isLandscape(page: import("@playwright/test").Page, n: number) {
  const box = await pageLocator(page, n).boundingBox();
  if (!box) throw new Error(`page ${n} has no box`);
  return box.width > box.height;
}

test.describe("drafts", () => {
  test("offers and restores unsaved work when the same file is opened", async ({
    pdfEditorPage: page,
  }) => {
    await seedDraft(page, { pdfPath: MULTIPAGE_PDF, doc: rotatedFirstPage() });

    await openPdf(page, MULTIPAGE_PDF);
    await expect(page.getByTestId("pe-draft-banner")).toBeVisible();
    await waitForPageRendered(page, 1);
    expect(await isLandscape(page, 1)).toBe(false);

    await page.getByTestId("pe-draft-restore").click();
    await waitForPageRendered(page, 1);
    await expect.poll(() => isLandscape(page, 1)).toBe(true);
    await expect(page.getByTestId("pe-draft-banner")).toHaveCount(0);
    await expect(page.getByTestId("pe-topbar-dirty")).toBeVisible();
    await expect(page.getByTestId("pe-topbar-undo")).toBeEnabled();

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].rotation).toBe(90);
    expect(probed.pages[1].rotation).toBe(0);
    await expect(page.getByTestId("pe-topbar-dirty")).toHaveCount(0);
  });

  test("autosave keeps the draft in step and the welcome screen lists it", async ({
    pdfEditorPage: page,
  }) => {
    await seedDraft(page, { pdfPath: MULTIPAGE_PDF, doc: rotatedFirstPage() });
    await openPdf(page, MULTIPAGE_PDF);
    await page.getByTestId("pe-draft-restore").click();
    await expect.poll(() => isLandscape(page, 1)).toBe(true);

    await page.getByTestId("pe-topbar-undo").click();
    await expect
      .poll(async () => (await readDrafts(page))[0]?.doc.pages[0].rotate, { timeout: 10_000 })
      .toBe(0);
    await page.getByTestId("pe-topbar-redo").click();
    await expect
      .poll(async () => (await readDrafts(page))[0]?.doc.pages[0].rotate, { timeout: 10_000 })
      .toBe(90);
    expect(await readDrafts(page)).toHaveLength(1);

    await page.reload();
    await expect(page.getByTestId("pe-welcome")).toBeVisible();
    const item = page.getByTestId("pe-draft-item");
    await expect(item).toHaveCount(1);
    await expect(item).toContainText("multipage-6.pdf");

    await item.getByTestId("pe-draft-item-restore").click();
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await waitForPageRendered(page, 1);
    await expect.poll(() => isLandscape(page, 1)).toBe(true);
    await expect(page.getByTestId("pe-draft-banner")).toHaveCount(0);
    await expect(page.getByTestId("pe-topbar-dirty")).toBeVisible();
  });

  test("discarding a listed draft deletes it", async ({ pdfEditorPage: page }) => {
    await seedDraft(page, { pdfPath: MULTIPAGE_PDF, doc: rotatedFirstPage() });
    await page.reload();
    await expect(page.getByTestId("pe-draft-item")).toHaveCount(1);

    await page.getByTestId("pe-draft-item-discard").click();

    await expect(page.getByTestId("pe-draft-list")).toHaveCount(0);
    await expect.poll(async () => (await readDrafts(page)).length).toBe(0);
  });

  test("closing a saved document deletes its draft", async ({ pdfEditorPage: page }) => {
    await seedDraft(page, { pdfPath: MULTIPAGE_PDF, doc: rotatedFirstPage() });
    await openPdf(page, MULTIPAGE_PDF);
    await page.getByTestId("pe-draft-restore").click();
    await expect(page.getByTestId("pe-topbar-dirty")).toBeVisible();
    await saveAndDownload(page);
    await expect(page.getByTestId("pe-topbar-dirty")).toHaveCount(0);
    // Saving keeps the draft; only a clean close ends it.
    expect(await readDrafts(page)).toHaveLength(1);

    await page.getByTestId("pe-topbar-close").click();

    await expect(page.getByTestId("pe-welcome")).toBeVisible();
    await expect.poll(async () => (await readDrafts(page)).length).toBe(0);
  });

  test("restores an image page from the draft's own bytes and saves it", async ({
    pdfEditorPage: page,
  }) => {
    const imagePage = {
      id: "seed-image",
      kind: "image",
      assetId: "seedImageAsset",
      width: 400,
      height: 300,
      rotate: 0,
      cropBox: null,
    };
    await seedDraft(page, {
      pdfPath: MULTIPAGE_PDF,
      doc: draftDoc([basePage(0), imagePage]),
      assets: { seedImageAsset: { path: IMAGE_FIXTURE, kind: "image", type: "image/png" } },
    });
    await page.reload();
    await page.getByTestId("pe-draft-item-restore").click();
    await expect(page.getByTestId("pe-shell")).toBeVisible();

    await waitForPageRendered(page, 2);
    const inked = await pageLocator(page, 2)
      .getByTestId("pe-page-canvas")
      .evaluate((canvas: HTMLCanvasElement) => {
        const ctx = canvas.getContext("2d");
        if (!ctx) return 0;
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 240 || data[i + 1] < 240 || data[i + 2] < 240) count++;
        }
        return count;
      });
    expect(inked).toBeGreaterThan(0);
    await expect(pageLocator(page, 2).getByTestId("pe-page-error")).toHaveCount(0);

    // The asset goes up to the new session under a new id at save time.
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages).toHaveLength(2);
    expect(probed.pages[0].text).toContain("Page 1");
    expect(probed.pages[1].images).toBeGreaterThan(0);
  });

  test("restores a draft on the phone @mobile", async ({ pdfEditorPage: page }) => {
    await seedDraft(page, { pdfPath: MULTIPAGE_PDF, doc: rotatedFirstPage() });
    await openPdf(page, MULTIPAGE_PDF);
    await page.getByTestId("pe-draft-restore").click();
    await waitForPageRendered(page, 1);
    await expect.poll(() => isLandscape(page, 1)).toBe(true);
    await expect(page.getByTestId("pe-topbar-undo")).toBeEnabled();
  });
});
