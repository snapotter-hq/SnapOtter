import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  type FixturePage,
  openPdf,
  pageLocator,
  probeDownloaded,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// Each spec builds its PDF with PyMuPDF, edits the PDF's own text through the
// edit-text tool or find and replace, saves, and reads the result back.

const LEDGER: FixturePage = {
  words: [
    { text: "Header line", x: 72, y: 100, size: 14 },
    { text: "Total: 100", x: 72, y: 140, size: 14 },
    { text: "Footer line", x: 72, y: 180, size: 14 },
  ],
};

function invoicePages(): FixturePage[] {
  return [1, 2, 3].map((n) => ({
    words: [
      { text: `Invoice 100${n}`, x: 72, y: 100, size: 16 },
      { text: "Invoices archive", x: 72, y: 140, size: 16 },
    ],
  }));
}

async function openFixture(page: Page, name: string, pages: FixturePage[]) {
  const file = buildFixturePdf(test.info().outputPath(name), pages);
  await openPdf(page, file);
  await waitForPageRendered(page, 1);
}

/** Wait until page `n` has its spans from inspect, then pick the edit-text tool. */
async function useEditText(page: Page, n = 1) {
  await expect(pageLocator(page, n).locator('[data-inspected="true"]')).toBeAttached();
  await selectTool(page, "editText");
  await expect(pageLocator(page, n).getByTestId("pe-edit-text-layer")).toBeAttached();
}

function span(page: Page, text: string, n = 1) {
  return pageLocator(page, n).locator(`[data-testid="pe-span"][data-text="${text}"]`);
}

/**
 * Open the inline editor of the span whose original text is `from`, replace
 * its text (`current` when it was edited before), and commit with Enter.
 */
async function editSpan(page: Page, from: string, to: string, current = from) {
  await span(page, from).click();
  const editor = page.getByTestId("pe-span-editor");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(current);
  await editor.fill(to);
  await editor.press("Enter");
  await expect(editor).toHaveCount(0);
}

const edits = (page: Page, n = 1) => pageLocator(page, n).getByTestId("pe-text-edit");

test.describe("edit existing text", () => {
  test("a span's new text replaces the old and leaves its neighbours intact", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, "ledger.pdf", [LEDGER]);
    await useEditText(page);
    await editSpan(page, "Total: 100", "Total: 250");
    await expect(edits(page)).toHaveCount(1);
    await expect(edits(page)).toHaveAttribute("data-text", "Total: 250");
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "textEdit");

    // Editing the same span again changes its one edit.
    await editSpan(page, "Total: 100", "Total: 250.00", "Total: 250");
    await expect(edits(page)).toHaveCount(1);
    await expect(edits(page)).toHaveAttribute("data-text", "Total: 250.00");

    const text = probeDownloaded(await saveAndDownload(page)).pages[0].text;
    expect(text).toContain("Total: 250.00");
    expect(text).not.toContain("Total: 100");
    expect(text).toContain("Header line");
    expect(text).toContain("Footer line");
  });

  test("an emptied span is removed from the page", async ({ pdfEditorPage: page }) => {
    await openFixture(page, "ledger.pdf", [LEDGER]);
    await useEditText(page);
    await editSpan(page, "Total: 100", "");
    await expect(edits(page)).toHaveCount(1);

    const text = probeDownloaded(await saveAndDownload(page)).pages[0].text;
    expect(text).not.toContain("Total");
    expect(text).toContain("Header line");
    expect(text).toContain("Footer line");
  });

  test("Escape leaves the span as it was and undo takes an edit back", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, "ledger.pdf", [LEDGER]);
    await useEditText(page);
    await span(page, "Header line").click();
    const editor = page.getByTestId("pe-span-editor");
    await editor.fill("Discarded");
    await editor.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(edits(page)).toHaveCount(0);

    await editSpan(page, "Total: 100", "Total: 999");
    await expect(edits(page)).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(edits(page)).toHaveCount(0);

    const text = probeDownloaded(await saveAndDownload(page)).pages[0].text;
    expect(text).toContain("Total: 100");
    expect(text).not.toContain("999");
    expect(text).not.toContain("Discarded");
  });

  test("the keyboard reaches spans with Tab and edits them with Enter", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, "ledger.pdf", [LEDGER]);
    await useEditText(page);
    await expect(span(page, "Header line")).toHaveAttribute("aria-label", "Edit text: Header line");
    await span(page, "Header line").focus();
    await page.keyboard.press("Tab");
    await expect(span(page, "Total: 100")).toBeFocused();
    await page.keyboard.press("Enter");
    const editor = page.getByTestId("pe-span-editor");
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("Total: 100");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("0");
    await page.keyboard.press("Enter");
    await expect(editor).toHaveCount(0);
    await expect(edits(page)).toHaveAttribute("data-text", "Total: 1000");
    // Focus goes back to the span, so Tab carries on through the page.
    await expect(span(page, "Total: 100")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(span(page, "Footer line")).toBeFocused();
  });

  test("a span on a page turned a quarter is edited in place", async ({ pdfEditorPage: page }) => {
    await openFixture(page, "rotated.pdf", [
      { rotation: 90, words: [{ text: "Rotated total 7", x: 72, y: 120, size: 18 }] },
    ]);
    await useEditText(page);
    await editSpan(page, "Rotated total 7", "Rotated total 8");

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].rotation).toBe(90);
    expect(probed.pages[0].text).toContain("Rotated total 8");
    expect(probed.pages[0].text).not.toContain("Rotated total 7");
  });

  test("a CJK span takes new CJK text", async ({ pdfEditorPage: page }) => {
    await openFixture(page, "cjk.pdf", [
      {
        words: [
          { text: "合计金额", x: 72, y: 100, size: 20, font: "china-s" },
          { text: "Other line", x: 72, y: 150, size: 14 },
        ],
      },
    ]);
    await useEditText(page);
    await editSpan(page, "合计金额", "总计金额");

    const text = probeDownloaded(await saveAndDownload(page)).pages[0].text;
    expect(text).toContain("总计金额");
    expect(text).not.toContain("合计");
    expect(text).toContain("Other line");
  });

  test("@mobile a tapped span is edited through the inline editor", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, "ledger.pdf", [LEDGER]);
    await useEditText(page);
    await span(page, "Total: 100").tap();
    const editor = page.getByTestId("pe-span-editor");
    await expect(editor).toBeFocused();
    // 14 pt text: the field's own font stays at 16px or more so iOS does not
    // zoom the page, and a transform draws it at the span's size.
    const fontPx = await editor.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    expect(fontPx).toBeGreaterThanOrEqual(16);
    const box = await editor.boundingBox();
    const target = await page.locator('[data-testid="pe-span-mask"]').boundingBox();
    if (!box || !target) throw new Error("editor or mask not laid out");
    expect(Math.abs(box.y + box.height - (target.y + target.height))).toBeLessThan(target.height);
    await editor.fill("Total: 42");
    await editor.press("Enter");
    await expect(editor).toHaveCount(0);
    await expect(edits(page)).toHaveAttribute("data-text", "Total: 42");

    const text = probeDownloaded(await saveAndDownload(page)).pages[0].text;
    expect(text).toContain("Total: 42");
    expect(text).not.toContain("Total: 100");
  });
});

test.describe("find and replace", () => {
  async function openReplace(page: Page) {
    await page.keyboard.press("ControlOrMeta+h");
    const dialog = page.getByTestId("pe-find-replace");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("pe-search-input")).toBeFocused();
    return dialog;
  }

  test("replace all swaps whole words on every page", async ({ pdfEditorPage: page }) => {
    await openFixture(page, "invoices.pdf", invoicePages());
    const dialog = await openReplace(page);
    await dialog.getByTestId("pe-search-input").fill("Invoice");
    await expect(dialog.getByTestId("pe-search-counter")).toHaveText("1 of 6");
    await dialog.getByTestId("pe-search-whole-word").click();
    await expect(dialog.getByTestId("pe-search-counter")).toHaveText("1 of 3");
    await expect(page.getByTestId("pe-search-hit")).not.toHaveCount(0);
    await dialog.getByTestId("pe-replace-input").fill("Receipt");
    await dialog.getByTestId("pe-replace-all").click();
    // The replaced matches are gone from the results and previewed on the pages.
    await expect(dialog.getByTestId("pe-search-counter")).toHaveText("No matches");
    await expect(
      pageLocator(page, 1).locator('[data-testid="pe-replace-preview"][data-text="Receipt 1001"]'),
    ).toBeAttached();

    const probed = probeDownloaded(await saveAndDownload(page));
    probed.pages.forEach((p, i) => {
      expect(p.text).toContain(`Receipt 100${i + 1}`);
      expect(p.text).not.toContain(`Invoice 100${i + 1}`);
      expect(p.text).toContain("Invoices archive");
    });
  });

  test("the search panel lists matches and Replace changes just one", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, "invoices.pdf", invoicePages());
    await page.keyboard.press("ControlOrMeta+f");
    const panel = page.getByTestId("pe-search-panel");
    await expect(panel.getByTestId("pe-search-input")).toBeFocused();
    await panel.getByTestId("pe-search-input").fill("invoice");
    await panel.getByTestId("pe-search-whole-word").click();
    await expect(panel.getByTestId("pe-search-result")).toHaveCount(3);
    await expect(panel.getByTestId("pe-search-result").first()).toContainText("Invoice 1001");

    await panel.getByTestId("pe-open-replace").click();
    const dialog = page.getByTestId("pe-find-replace");
    await dialog.getByTestId("pe-replace-input").fill("Receipt");
    await dialog.getByTestId("pe-replace-one").click();
    await expect(edits(page, 1)).toHaveAttribute("data-text", "Receipt 1001");
    await expect(dialog.getByTestId("pe-search-counter")).toHaveText("1 of 2");
    await expect(panel.getByTestId("pe-search-result")).toHaveCount(2);

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].text).toContain("Receipt 1001");
    expect(probed.pages[0].text).not.toContain("Invoice 1001");
    expect(probed.pages[1].text).toContain("Invoice 1002");
    expect(probed.pages[2].text).toContain("Invoice 1003");
  });
});
