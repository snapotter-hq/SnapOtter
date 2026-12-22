import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  type FixturePage,
  openPdf,
  pageLocator,
  probeDownloaded,
  saveAndDownload,
  test,
  waitForPageRendered,
} from "./helpers";

const PAGE_WORDS = ["Alpha page", "Beta page", "Gamma page", "Delta page"];

function fixturePages(n: number): FixturePage[] {
  return Array.from({ length: n }, (_, i) => ({
    words: [{ text: PAGE_WORDS[i] ?? `Page ${i + 1}`, x: 72, y: 100 }],
  }));
}

async function openFixture(
  page: Page,
  pages: FixturePage[],
  options: Parameters<typeof buildFixturePdf>[2] = {},
  name = "document.pdf",
): Promise<void> {
  const file = buildFixturePdf(test.info().outputPath(name), pages, options);
  await openPdf(page, file);
  await waitForPageRendered(page, 1);
}

async function openPanel(page: Page, id: "outline" | "attachments" | "layers"): Promise<void> {
  const mobilePanels = page.getByTestId("pe-mobile-panels");
  if (await mobilePanels.isVisible()) {
    if (!(await page.getByTestId("pe-left-panel").isVisible())) await mobilePanels.click();
  } else if (!(await page.getByTestId("pe-left-panel").isVisible())) {
    await page.getByTestId("pe-topbar-panel-toggle").click();
  }
  await page.getByTestId(`pe-panel-tab-${id}`).click();
  await expect(page.getByTestId(`pe-panel-${id}`)).toBeVisible();
}

async function goToPage(page: Page, n: number): Promise<void> {
  const input = page.getByTestId("pe-status-page-input");
  await input.click();
  await input.fill(String(n));
  await input.press("Enter");
  await expect(input).toHaveValue(String(n));
}

async function openDocumentMenu(page: Page, item: string): Promise<void> {
  await page.getByTestId("pe-document-menu-toggle").click();
  await page.getByTestId(`pe-document-menu-${item}`).click();
}

const items = (page: Page) => page.getByTestId("pe-outline-item");

/** Titles of the visible bookmarks, indented with a dash per nesting level. */
async function outlineTitles(page: Page): Promise<string[]> {
  return items(page).evaluateAll((els) =>
    els.map(
      (el) =>
        `${"-".repeat(Number((el as HTMLElement).dataset.depth) - 1)}${
          el.querySelector("span")?.textContent ?? ""
        }`,
    ),
  );
}

/** Add a bookmark at the current page and name it. */
async function addBookmark(page: Page, title: string): Promise<void> {
  await page.getByTestId("pe-outline-add").click();
  const input = page.getByTestId("pe-outline-rename-input");
  await expect(input).toBeFocused();
  await input.fill(title);
  await input.press("Enter");
  await expect(input).toBeHidden();
}

test.describe("PDF editor: bookmarks", () => {
  test("adds, nests, renames, reorders and deletes bookmarks, then saves the outline", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, fixturePages(3));
    await openPanel(page, "outline");
    await expect(page.getByTestId("pe-panel-outline")).toContainText("no bookmarks");

    await addBookmark(page, "Intro");
    await goToPage(page, 2);
    await addBookmark(page, "Chapter");
    await page.getByTestId("pe-outline-indent").click();
    await goToPage(page, 3);
    await addBookmark(page, "Appendix");
    expect(await outlineTitles(page)).toEqual(["Intro", "-Chapter", "-Appendix"]);
    await page.getByTestId("pe-outline-outdent").click();
    expect(await outlineTitles(page)).toEqual(["Intro", "-Chapter", "Appendix"]);

    // Reorder: Appendix up past Intro and its child, then back down.
    await page.getByTestId("pe-outline-up").click();
    expect(await outlineTitles(page)).toEqual(["Appendix", "Intro", "-Chapter"]);
    await page.getByTestId("pe-outline-down").click();
    expect(await outlineTitles(page)).toEqual(["Intro", "-Chapter", "Appendix"]);

    // Rename in place by double click.
    await items(page).first().dblclick();
    const rename = page.getByTestId("pe-outline-rename-input");
    await rename.fill("Introduction");
    await rename.press("Enter");
    expect(await outlineTitles(page)).toEqual(["Introduction", "-Chapter", "Appendix"]);

    // Deleting a bookmark with children asks; keeping the children promotes them.
    await items(page).first().click();
    await page.getByTestId("pe-outline-delete").click();
    await expect(page.getByTestId("pe-outline-delete-confirm")).toBeVisible();
    await page.getByTestId("pe-outline-delete-promote").click();
    expect(await outlineTitles(page)).toEqual(["Chapter", "Appendix"]);
    await page.getByTestId("pe-topbar-undo").click();
    expect(await outlineTitles(page)).toEqual(["Introduction", "-Chapter", "Appendix"]);

    // A bookmark without children goes at once.
    await goToPage(page, 1);
    await addBookmark(page, "Temp");
    await expect(items(page)).toHaveCount(4);
    await page.getByTestId("pe-outline-delete").click();
    await expect(items(page)).toHaveCount(3);

    // Clicking a bookmark jumps to its page.
    await items(page).nth(2).click();
    await expect(page.getByTestId("pe-status-page-input")).toHaveValue("3");

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.toc).toEqual([
      [1, "Introduction", 1],
      [2, "Chapter", 2],
      [1, "Appendix", 3],
    ]);
  });

  test("keeps the PDF's own outline when editing it", async ({ pdfEditorPage: page }) => {
    await openFixture(page, fixturePages(3), {
      toc: [
        [1, "Alpha", 1],
        [2, "Beta", 2],
        [1, "Gamma", 3],
      ],
    });
    await openPanel(page, "outline");
    expect(await outlineTitles(page)).toEqual(["Alpha", "-Beta", "Gamma"]);
    await items(page).nth(2).click();
    await expect(page.getByTestId("pe-status-page-input")).toHaveValue("3");

    await items(page).first().dblclick();
    const rename = page.getByTestId("pe-outline-rename-input");
    await rename.fill("Alpha 2");
    await rename.press("Enter");

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.toc).toEqual([
      [1, "Alpha 2", 1],
      [2, "Beta", 2],
      [1, "Gamma", 3],
    ]);
  });

  test("a saved file with no edits keeps its outline untouched", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, fixturePages(2), { toc: [[1, "Only", 2]] });
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.toc).toEqual([[1, "Only", 2]]);
  });
});

test.describe("PDF editor: page labels and metadata", () => {
  test("numbers front matter in roman numerals, then 1, 2", async ({ pdfEditorPage: page }) => {
    await openFixture(page, fixturePages(4));
    await openDocumentMenu(page, "pageLabels");
    const dialog = page.getByTestId("pe-labels-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("pe-labels-style").first().selectOption("r");
    await dialog.getByTestId("pe-labels-add").click();
    const second = dialog.getByTestId("pe-labels-rule").nth(1);
    await second.getByTestId("pe-labels-start").fill("3");
    await second.getByTestId("pe-labels-style").selectOption("D");
    await expect(dialog.getByTestId("pe-labels-preview-item")).toHaveText(["i", "ii", "1", "2"]);
    await dialog.getByTestId("pe-labels-save").click();
    await expect(dialog).toBeHidden();

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.labels).toEqual(["i", "ii", "1", "2"]);
  });

  test("prefills the PDF's labels and removes them all", async ({ pdfEditorPage: page }) => {
    await openFixture(page, fixturePages(3), {}, "labelled.pdf");
    await openDocumentMenu(page, "pageLabels");
    const dialog = page.getByTestId("pe-labels-dialog");
    await dialog.getByTestId("pe-labels-prefix").fill("A-");
    await expect(dialog.getByTestId("pe-labels-preview-item")).toHaveText(["A-1", "A-2", "A-3"]);
    await dialog.getByTestId("pe-labels-save").click();
    const labelled = probeDownloaded(await saveAndDownload(page));
    expect(labelled.labels).toEqual(["A-1", "A-2", "A-3"]);

    await openDocumentMenu(page, "pageLabels");
    await page.getByTestId("pe-labels-remove-all").click();
    const cleared = probeDownloaded(await saveAndDownload(page));
    expect(cleared.labels).toEqual(["", "", ""]);
  });

  test("edits the document properties, prefilled from the PDF", async ({ pdfEditorPage: page }) => {
    await openFixture(page, fixturePages(1), {
      metadata: { title: "Old title", author: "Ann Author" },
    });
    await openDocumentMenu(page, "metadata");
    const dialog = page.getByTestId("pe-metadata-dialog");
    await expect(dialog.getByTestId("pe-metadata-title")).toHaveValue("Old title");
    await expect(dialog.getByTestId("pe-metadata-author")).toHaveValue("Ann Author");
    await dialog.getByTestId("pe-metadata-title").fill("New title");
    await dialog.getByTestId("pe-metadata-subject").fill("Quarterly report");
    await dialog.getByTestId("pe-metadata-keywords").fill("q1, finance");
    await dialog.getByTestId("pe-metadata-save").click();
    await expect(dialog).toBeHidden();

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.metadata).toMatchObject({
      title: "New title",
      author: "Ann Author",
      subject: "Quarterly report",
      keywords: "q1, finance",
    });
  });

  test("closing the properties without changes does not touch the file's metadata", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, fixturePages(1), { metadata: { title: "Keep me" } });
    await openDocumentMenu(page, "metadata");
    await page.getByTestId("pe-metadata-save").click();
    await expect(page.getByTestId("pe-topbar-undo")).toBeDisabled();
  });
});

test.describe("PDF editor: attachments", () => {
  test("downloads, removes and adds attachments", async ({ pdfEditorPage: page }) => {
    await openFixture(page, fixturePages(1), {
      embfiles: [
        { name: "keep.txt", text: "kept" },
        { name: "old.txt", text: "old contents" },
      ],
    });
    await openPanel(page, "attachments");
    const rows = page.getByTestId("pe-attachment-row");
    await expect(rows).toHaveCount(2);

    const download = page.waitForEvent("download");
    await rows.filter({ hasText: "old.txt" }).getByTestId("pe-attachment-download").click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("old.txt");
    expect(readFileSync((await file.path()) as string, "utf8")).toBe("old contents");

    await rows.filter({ hasText: "old.txt" }).getByTestId("pe-attachment-remove").click();
    await expect(rows).toHaveCount(1);

    await page.getByTestId("pe-attachment-input").setInputFiles([
      { name: "new.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
      { name: "scratch.txt", mimeType: "text/plain", buffer: Buffer.from("tmp") },
    ]);
    await expect(rows).toHaveCount(3);
    await rows.filter({ hasText: "scratch.txt" }).getByTestId("pe-attachment-remove").click();
    await expect(rows).toHaveCount(2);

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.embfiles.map((f) => f.name).sort()).toEqual(["keep.txt", "new.txt"]);
    expect(probed.embfiles.find((f) => f.name === "new.txt")?.text).toBe("hello");
    expect(probed.embfiles.find((f) => f.name === "keep.txt")?.text).toBe("kept");
  });

  test("a file with no edits keeps its attachments", async ({ pdfEditorPage: page }) => {
    await openFixture(page, fixturePages(1), { embfiles: [{ name: "stay.txt", text: "x" }] });
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.embfiles.map((f) => f.name)).toEqual(["stay.txt"]);
  });
});

test.describe("PDF editor: layers", () => {
  /** The canvas pixel at a point of page 1 (PDF points, 595 pt wide page). */
  async function canvasPixel(page: Page, x: number, y: number): Promise<number[]> {
    return pageLocator(page, 1)
      .getByTestId("pe-page-canvas")
      .evaluate(
        (canvas, [px, py]) => {
          const c = canvas as HTMLCanvasElement;
          const ctx = c.getContext("2d");
          const k = c.width / 595;
          return ctx
            ? [...ctx.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data]
            : [];
        },
        [x, y],
      );
  }
  const isRed = (p: number[]) => p[0] > 200 && p[1] < 80 && p[2] < 80;
  const isWhite = (p: number[]) => p[0] > 240 && p[1] > 240 && p[2] > 240;

  test("hides and shows a layer in the view", async ({ pdfEditorPage: page }) => {
    await openFixture(
      page,
      [{ rects: [{ rect: [100, 100, 300, 300], rgb: [255, 0, 0], ocg: 0 }] }],
      { ocgs: [{ name: "Red box" }] },
    );
    await expect.poll(async () => isRed(await canvasPixel(page, 200, 200))).toBe(true);
    await openPanel(page, "layers");
    const toggle = page.getByTestId("pe-layer-toggle");
    await expect(toggle).toHaveCount(1);
    await expect(toggle).toContainText("Red box");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => isWhite(await canvasPixel(page, 200, 200))).toBe(true);

    await toggle.click();
    await expect.poll(async () => isRed(await canvasPixel(page, 200, 200))).toBe(true);

    // The layer's own setting is not part of the saved file.
    await toggle.click();
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.ocgs).toEqual([{ name: "Red box", on: true }]);
  });
});

test.describe("PDF editor: document tools on a phone", () => {
  test("labels, properties and bookmarks from the phone layout @mobile", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, fixturePages(3));
    await expect(page.getByTestId("pe-shell")).toHaveAttribute("data-layout", "mobile");

    await openDocumentMenu(page, "metadata");
    await page.getByTestId("pe-metadata-title").fill("Phone title");
    await page.getByTestId("pe-metadata-save").click();

    await openDocumentMenu(page, "pageLabels");
    await page.getByTestId("pe-labels-style").first().selectOption("R");
    await page.getByTestId("pe-labels-save").click();

    await openDocumentMenu(page, "outline");
    await expect(page.getByTestId("pe-panel-outline")).toBeVisible();
    await addBookmark(page, "Start");
    await page.getByTestId("pe-panel-close").click();
    await expect(page.getByTestId("pe-panel-outline")).toBeHidden();

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.metadata.title).toBe("Phone title");
    expect(probed.labels).toEqual(["I", "II", "III"]);
    expect(probed.toc).toEqual([[1, "Start", 1]]);
  });
});
