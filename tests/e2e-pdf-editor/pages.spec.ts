import type { Locator, Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  IMAGE_FIXTURE,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeDownloaded,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// The pages panel: every action changes the page list as one undoable step,
// and the saved file is read back with PyMuPDF.

const thumb = (page: Page, n: number) => page.getByTestId(`pe-pages-thumb-${n}`);
const thumbs = (page: Page) => page.getByTestId("pe-panel-pages").locator("li");

/** The "Page N" text of each saved page, in order. */
function pageTexts(file: string): string[] {
  return probeDownloaded(file).pages.map((p) => p.text.trim());
}

async function openMultipage(page: Page) {
  await openPdf(page, MULTIPAGE_PDF);
  await waitForPageRendered(page, 1);
  await expect(thumbs(page)).toHaveCount(6);
}

/** Run an action from the panel's "more" menu. */
async function menuAction(page: Page, id: string) {
  await page.getByTestId("pe-pages-more").click();
  await page.getByTestId(`pe-page-menu-${id}`).click();
}

/** A second PDF: two pages with their own text, to insert from. */
function extraPdf(name = "extra.pdf"): string {
  return buildFixturePdf(test.info().outputPath(name), [
    { words: [{ text: "Extra one", x: 72, y: 120, size: 18 }] },
    { words: [{ text: "Extra two", x: 72, y: 120, size: 18 }] },
  ]);
}

async function mouseDrag(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("thumbnail without a box");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  // Past the 5 px activation distance, then onto the target in steps.
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 10, { steps: 2 });
  await expect(from).toHaveAttribute("data-dragging", "true");
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.75, { steps: 12 });
  await page.mouse.up();
  await expect(from).toHaveAttribute("data-dragging", "false");
}

test.describe("pages panel", () => {
  test("drags a page to a new place with the mouse, and undo puts it back", async ({
    pdfEditorPage: page,
  }) => {
    await openMultipage(page);
    await mouseDrag(page, thumb(page, 1), thumb(page, 3));
    // Page 1 now sits third, in the panel and the viewport.
    await expect(pageLocator(page, 3).locator(".textLayer")).toContainText("Page 1");
    await page.getByTestId("pe-topbar-undo").click();
    await expect(pageLocator(page, 1).locator(".textLayer")).toContainText("Page 1");
    await page.getByTestId("pe-topbar-redo").click();
    const file = await saveAndDownload(page);
    expect(pageTexts(file)).toEqual(["Page 2", "Page 3", "Page 1", "Page 4", "Page 5", "Page 6"]);
  });

  test("moves a page with the keyboard", async ({ pdfEditorPage: page }) => {
    await openMultipage(page);
    await thumb(page, 2).focus();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(page.getByTestId("pe-pages-move-note")).toHaveText("Page 2 moved to position 3.");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(page.getByTestId("pe-pages-move-note")).toHaveText("Page 3 moved to position 4.");
    // Focus stays on the moved page, now fourth.
    await expect(thumb(page, 4)).toBeFocused();
    const file = await saveAndDownload(page);
    expect(pageTexts(file)).toEqual(["Page 1", "Page 3", "Page 4", "Page 2", "Page 5", "Page 6"]);
  });

  test("rotates, duplicates and deletes pages, with undo", async ({ pdfEditorPage: page }) => {
    await openMultipage(page);
    await thumb(page, 2).click();
    await page.getByTestId("pe-pages-rotateRight").click();
    await expect(thumb(page, 2)).toHaveAttribute("data-rotation", "90");

    await thumb(page, 3).click();
    await page.getByTestId("pe-pages-duplicate").click();
    await expect(thumbs(page)).toHaveCount(7);
    // The copy sits right after its page and becomes the selection.
    await expect(thumb(page, 4)).toHaveAttribute("data-selected", "true");

    await thumb(page, 6).click();
    await thumb(page, 7).click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("pe-pages-selected-count")).toContainText("2");
    await page.getByTestId("pe-pages-delete").click();
    await expect(thumbs(page)).toHaveCount(5);
    await page.getByTestId("pe-topbar-undo").click();
    await expect(thumbs(page)).toHaveCount(7);
    await page.getByTestId("pe-topbar-redo").click();
    await expect(thumbs(page)).toHaveCount(5);

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages.map((p) => p.text.trim())).toEqual([
      "Page 1",
      "Page 2",
      "Page 3",
      "Page 3",
      "Page 4",
    ]);
    expect(probed.pages.map((p) => p.rotation)).toEqual([0, 90, 0, 0, 0]);
  });

  test("asks before deleting a page that has edits", async ({ pdfEditorPage: page }) => {
    await openMultipage(page);
    await selectTool(page, "whiteout");
    const target = pageLocator(page, 1);
    const box = await target.boundingBox();
    if (!box) throw new Error("page 1 has no box");
    await page.mouse.move(box.x + 60, box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 120, { steps: 4 });
    await page.mouse.up();
    await expect(target.getByTestId("pe-whiteout")).toHaveCount(1);
    await thumb(page, 1).click();
    await page.getByTestId("pe-pages-delete").click();
    const dialog = page.getByTestId("confirm-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Delete pages" }).click();
    await expect(thumbs(page)).toHaveCount(5);
    await page.getByTestId("pe-topbar-undo").click();
    await expect(thumbs(page)).toHaveCount(6);
    await expect(pageLocator(page, 1).getByTestId("pe-whiteout")).toHaveCount(1);
  });

  test("inserts a blank A4 page after the current page", async ({ pdfEditorPage: page }) => {
    await openMultipage(page);
    await thumb(page, 2).click();
    await menuAction(page, "insertBlank");
    await page.getByTestId("pe-blank-size-a4").check();
    await page.getByTestId("confirm-dialog").getByRole("button", { name: "Insert" }).click();
    await expect(thumbs(page)).toHaveCount(7);
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages).toHaveLength(7);
    expect(probed.pages[2].text.trim()).toBe("");
    expect(probed.pages[2].rect[2] - probed.pages[2].rect[0]).toBeCloseTo(595.28, 1);
    expect(probed.pages[2].rect[3] - probed.pages[2].rect[1]).toBeCloseTo(841.89, 1);
  });

  test("inserts pages from another PDF and edits text on an inserted page", async ({
    pdfEditorPage: page,
  }) => {
    await openMultipage(page);
    await thumb(page, 1).click();
    await menuAction(page, "insertPdf");
    await page.getByTestId("pe-pages-pdf-input").setInputFiles(extraPdf());
    const picker = page.getByTestId("pe-page-picker");
    await expect(picker).toBeVisible();
    await expect(picker.locator("li")).toHaveCount(2);
    await page.getByTestId("pe-picker-after").check();
    await page.getByTestId("pe-picker-confirm").click();
    await expect(thumbs(page)).toHaveCount(8);

    // The inserted pages render from their own PDF and are inspected through
    // the asset inspect route, so their text can be edited.
    await waitForPageRendered(page, 3);
    const inserted = pageLocator(page, 3);
    await expect(inserted.locator(".textLayer")).toContainText("Extra two");
    await expect(inserted.locator('[data-inspected="true"]')).toBeAttached();
    await selectTool(page, "editText");
    const span = inserted.locator('[data-testid="pe-span"][data-text="Extra two"]');
    await span.click();
    const editor = page.getByTestId("pe-span-editor");
    await expect(editor).toBeFocused();
    await editor.fill("Extra changed");
    await editor.press("Enter");
    await expect(inserted.getByTestId("pe-text-edit")).toHaveAttribute(
      "data-text",
      "Extra changed",
    );

    const texts = pageTexts(await saveAndDownload(page));
    expect(texts.slice(0, 4)).toEqual(["Page 1", "Extra one", "Extra changed", "Page 2"]);
    expect(texts).toHaveLength(8);
  });

  test("inserts an image as a page at 150 dpi", async ({ pdfEditorPage: page }) => {
    await openMultipage(page);
    await thumb(page, 6).click();
    await menuAction(page, "insertImage");
    await page.getByTestId("pe-pages-image-input").setInputFiles(IMAGE_FIXTURE);
    await expect(page.getByTestId("pe-image-page-dialog")).toBeVisible();
    await page.getByTestId("pe-image-page-dpi").check();
    await page.getByTestId("confirm-dialog").getByRole("button", { name: "Insert" }).click();
    await expect(thumbs(page)).toHaveCount(7);
    await expect(thumb(page, 7).getByTestId("pe-pages-thumb-image")).toBeVisible();
    const probed = probeDownloaded(await saveAndDownload(page));
    const last = probed.pages[6];
    expect(last.images).toBe(1);
    // 200 x 150 px at 150 dpi.
    expect(last.rect[2] - last.rect[0]).toBeCloseTo(96, 1);
    expect(last.rect[3] - last.rect[1]).toBeCloseTo(72, 1);
  });

  test("extracts the selected pages to a download and leaves the document alone", async ({
    pdfEditorPage: page,
  }) => {
    await openMultipage(page);
    await thumb(page, 2).click();
    await thumb(page, 5).click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByTestId("pe-pages-selected-count")).toContainText("2");
    const download = page.waitForEvent("download");
    await menuAction(page, "extract");
    const file = await download;
    const out = test.info().outputPath(file.suggestedFilename());
    await file.saveAs(out);
    expect(pageTexts(out)).toEqual(["Page 2", "Page 5"]);
    await expect(thumbs(page)).toHaveCount(6);
    await expect(page.getByTestId("pe-topbar-undo")).toBeDisabled();
  });

  test("replaces a page with a page from another PDF", async ({ pdfEditorPage: page }) => {
    await openMultipage(page);
    await thumb(page, 3).click();
    await menuAction(page, "replace");
    await page.getByTestId("pe-pages-pdf-input").setInputFiles(extraPdf());
    const picker = page.getByTestId("pe-page-picker");
    await expect(picker).toBeVisible();
    await page.getByTestId("pe-picker-page-2").check();
    await page.getByTestId("pe-picker-confirm").click();
    await expect(thumbs(page)).toHaveCount(6);
    await expect(pageLocator(page, 3).locator(".textLayer")).toContainText("Extra two");
    expect(pageTexts(await saveAndDownload(page))).toEqual([
      "Page 1",
      "Page 2",
      "Extra two",
      "Page 4",
      "Page 5",
      "Page 6",
    ]);
  });

  test("reorders pages by a long press and drag on touch @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "CDP touch input is Chromium only");
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await page.getByTestId("pe-mobile-pages").click();
    await expect(thumbs(page)).toHaveCount(6);
    const from = thumb(page, 1);
    const to = thumb(page, 2);
    await to.scrollIntoViewIfNeeded();
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    if (!a || !b) throw new Error("thumbnail without a box");
    const start = { x: Math.round(a.x + a.width / 2), y: Math.round(a.y + a.height / 2) };
    const end = { x: Math.round(b.x + b.width * 0.75), y: Math.round(b.y + b.height / 2) };
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ ...start, id: 0 }],
      });
      // The press becomes a drag once it is held long enough.
      await expect(from).toHaveAttribute("data-dragging", "true");
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            {
              x: Math.round(start.x + ((end.x - start.x) * i) / steps),
              y: Math.round(start.y + ((end.y - start.y) * i) / steps),
              id: 0,
            },
          ],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
    await expect(page.locator('[data-dragging="true"]')).toHaveCount(0);
    await expect(thumb(page, 2)).toHaveAttribute("aria-label", "Page 2");
    await page.getByTestId("pe-panel-close").click();
    await expect(pageLocator(page, 2).locator(".textLayer")).toContainText("Page 1");
  });
});
