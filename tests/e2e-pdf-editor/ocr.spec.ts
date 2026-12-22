import { spawnSync } from "node:child_process";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  expect,
  FIXTURES,
  openPdf,
  pageLocator,
  probeDownloaded,
  probePython,
  readDrafts,
  saveAndDownload,
  selectTool,
  test,
  textRun,
  waitForPageRendered,
} from "./helpers";

// "Make editable" OCRs a scanned PDF on the server into an invisible text
// layer, then the editor reloads the session source so Edit text, search and
// selection work on the scan. Each test skips when the server has no
// Tesseract data (OCR_UNAVAILABLE); CI and this Mac have it.

const SCANNED_PDF = path.join(FIXTURES, "ocr-scanned.pdf");
const LINES = ["Quarterly report draft", "Invoice total pending"];

/** A scanned-looking PDF built at test time: one page image of `LINES`, no text. */
function buildScan(name: string, rotate: 0 | 90): string {
  const out = test.info().outputPath(name);
  const script = path.join(process.cwd(), "tests", "e2e-pdf-editor", "fixtures", "make-scanned.py");
  const res = spawnSync(probePython(), [script, out, JSON.stringify({ rotate, lines: LINES })], {
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`scan build failed: ${res.stderr}`);
  return out;
}

/** Dark pixels inside a box (points of page `index` as displayed) of a PDF rendered at 72 dpi. */
function darkPixels(pdf: string, index: number, rect: [number, number, number, number]): number {
  const code = `
import json, sys, fitz
pdf, index, rect = sys.argv[1], int(sys.argv[2]), json.loads(sys.argv[3])
pix = fitz.open(pdf)[index].get_pixmap(dpi=72)
x0, y0, x1, y1 = (int(v) for v in rect)
n = 0
for y in range(max(0, y0), min(pix.height, y1)):
    for x in range(max(0, x0), min(pix.width, x1)):
        if sum(pix.pixel(x, y)[:3]) < 3 * 128:
            n += 1
print(n)
`;
  const res = spawnSync(probePython(), ["-c", code, pdf, String(index), JSON.stringify(rect)], {
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`pixel probe failed: ${res.stderr}`);
  return Number(res.stdout.trim());
}

/**
 * Confirm "Make editable" and wait for the text layer, or skip when the
 * server can't run OCR.
 */
async function makeEditable(page: Page) {
  const banner = page.getByTestId("pe-ocr-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("This PDF looks scanned. Make its text editable?");
  await expect(page.getByTestId("pe-ocr-language")).toHaveValue("eng");
  await page.getByTestId("pe-ocr-start").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Make the text editable?");
  await dialog.getByRole("button", { name: "Make editable" }).click();

  const failed = page.getByTestId("pe-ocr-error");
  await expect(banner.or(failed)).toBeVisible();
  await expect(async () => {
    if (await failed.isVisible()) return;
    await expect(banner).toBeHidden();
  }).toPass({ timeout: 180_000 });
  if (await failed.isVisible()) {
    const message = (await failed.textContent()) ?? "";
    // errors.codes.OCR_UNAVAILABLE
    test.skip(
      message.startsWith("Text recognition isn't available"),
      "the server has no Tesseract data",
    );
    throw new Error(`OCR failed: ${message}`);
  }
}

function span(page: Page, needle: string, n = 1): Locator {
  return pageLocator(page, n).locator(`[data-testid="pe-span"][data-text*="${needle}"]`);
}

/** Open the span holding `needle`, swap `needle` for `to` in its text, and commit. */
async function editWord(page: Page, needle: string, to: string) {
  await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
  await selectTool(page, "editText");
  await span(page, needle).first().click();
  const editor = page.getByTestId("pe-span-editor");
  await expect(editor).toBeFocused();
  const current = await editor.inputValue();
  expect(current).toContain(needle);
  await editor.fill(current.replace(needle, to));
  await editor.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(pageLocator(page, 1).getByTestId("pe-text-edit")).toHaveCount(1);
}

test.describe("make a scanned PDF editable", () => {
  test.setTimeout(300_000);

  test("the scan fixture becomes searchable and a word edits like real text", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, SCANNED_PDF);
    await waitForPageRendered(page, 1);
    // Nothing to select or search on a scan.
    await expect(pageLocator(page, 1).locator(".textLayer span")).toHaveCount(0);

    await makeEditable(page);
    await expect(textRun(page, 1, "Profile")).toBeAttached();

    await page.keyboard.press("ControlOrMeta+f");
    const panel = page.getByTestId("pe-search-panel");
    await panel.getByTestId("pe-search-input").fill("Profile");
    await expect(panel.getByTestId("pe-search-result")).not.toHaveCount(0);
    await page.keyboard.press("Escape");

    await editWord(page, "Profile", "Avatar");
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].text).toContain("Avatar");
    expect(probed.pages[0].text).not.toContain("Profile");
  });

  test("a scan turned a quarter: the new word shows, the old one is painted over", async ({
    pdfEditorPage: page,
  }) => {
    const scan = buildScan("scan-rotated.pdf", 90);
    await openPdf(page, scan);
    await waitForPageRendered(page, 1);
    await makeEditable(page);
    await expect(textRun(page, 1, "pending")).toBeAttached();

    await editWord(page, "pending", "ok");
    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expect(probed.pages[0].rotation).toBe(90);
    expect(probed.pages[0].text).toContain("Invoice total ok");
    expect(probed.pages[0].text).not.toContain("pending");
    expect(probed.pages[0].text).toContain("Quarterly report draft");

    // Displayed frame: line 1 sits around y 95..130, line 2 around y 155..192;
    // "pending" was drawn from about x 225 on. The repaint fills the whole old
    // line with the scan's white, and the new line is drawn visibly in it.
    const pendingBox: [number, number, number, number] = [228, 155, 330, 192];
    expect(darkPixels(scan, 0, pendingBox)).toBeGreaterThan(100);
    expect(darkPixels(out, 0, [295, 155, 330, 192])).toBe(0);
    expect(darkPixels(out, 0, [72, 155, 260, 192])).toBeGreaterThan(100);
    expect(darkPixels(out, 0, [72, 95, 400, 130])).toBeGreaterThan(100);
  });

  test("a draft after OCR reopens the OCR'd copy without asking again", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, buildScan("scan-draft.pdf", 0));
    await waitForPageRendered(page, 1);
    await makeEditable(page);
    await editWord(page, "pending", "paid");
    await expect
      .poll(async () => {
        const drafts = (await readDrafts(page)) as unknown as Array<{
          doc: { objects: unknown[] };
        }>;
        return drafts.map((draft) => draft.doc.objects.length);
      })
      .toEqual([1]);

    await page.reload();
    const item = page.getByTestId("pe-draft-item");
    await expect(item).toHaveCount(1);
    await item.getByTestId("pe-draft-item-restore").click();
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await expect(pageLocator(page, 1).getByTestId("pe-text-edit")).toHaveCount(1);
    await expect(textRun(page, 1, "pending")).toBeAttached();
    await expect(page.getByTestId("pe-ocr-banner")).toHaveCount(0);
  });

  test("the phone layout makes a scan editable @mobile", async ({ pdfEditorPage: page }) => {
    await openPdf(page, buildScan("scan-phone.pdf", 0));
    await waitForPageRendered(page, 1);
    await makeEditable(page);
    await expect(textRun(page, 1, "Quarterly")).toBeAttached();
    await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
    await selectTool(page, "editText");
    await expect(span(page, "pending")).toHaveCount(1);
  });
});
