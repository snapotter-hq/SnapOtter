import { spawnSync } from "node:child_process";
import path from "node:path";
import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  dragSelectText,
  expect,
  type FixturePage,
  openPdf,
  pageLocator,
  probeAnnots,
  probeDownloaded,
  probePixel,
  probePython,
  probeTextIn,
  selectTool,
  test,
  textRun,
  waitForPageRendered,
} from "./helpers";

const WIDTH = 595;

async function openFixture(
  page: Page,
  pages: FixturePage[],
  options: { metadata?: Record<string, string>; toc?: Array<[number, string, number]> } = {},
): Promise<void> {
  const file = buildFixturePdf(test.info().outputPath("redact.pdf"), pages, options);
  await openPdf(page, file);
  await waitForPageRendered(page, 1);
}

/** Maps points of page 1 (unrotated, whole page shown) to client pixels. */
async function pageMapper(page: Page, n = 1) {
  const box = await pageLocator(page, n).boundingBox();
  if (!box) throw new Error(`page ${n} has no box`);
  const scale = box.width / WIDTH;
  return { at: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale }) };
}

async function dragArea(page: Page, from: [number, number], to: [number, number], n = 1) {
  const map = await pageMapper(page, n);
  const a = map.at(...from);
  const b = map.at(...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await page.mouse.up();
}

const marks = (page: Page, n = 1) =>
  pageLocator(page, n).locator('[data-testid="pe-object"][data-object-type="redaction"]');

/**
 * Save, answer the redaction confirmation (setting its "remove document
 * metadata" box when `scrub` is given), and keep the downloaded file.
 */
async function saveRedacted(
  page: Page,
  expectBody?: RegExp,
  options: { scrub?: boolean } = {},
): Promise<string> {
  const download = page.waitForEvent("download");
  const desktopSave = page.getByTestId("pe-save");
  if (await desktopSave.isVisible()) {
    await desktopSave.click();
  } else {
    await page.getByTestId("pe-save-menu-toggle").click();
    await page.getByTestId("pe-save-save").click();
  }
  const dialog = page.getByTestId("confirm-dialog");
  await expect(dialog).toContainText(
    "Saving permanently removes the text, images and line art under each mark",
  );
  if (expectBody) await expect(dialog).toContainText(expectBody);
  if (options.scrub !== undefined) {
    await dialog.getByTestId("pe-redact-confirm-scrub").setChecked(options.scrub);
  }
  await dialog.getByRole("button", { name: "Save and redact" }).click();
  const file = await download;
  const out = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(out);
  return out;
}

/** RGB of pixel (x, y) of the first image on page `index`, in image pixels. */
function probeImagePixel(file: string, index: number, x: number, y: number): number[] {
  const probe = path.join(process.cwd(), "tests", "helpers", "fitz_probe.py");
  const op = JSON.stringify({ op: "image", pdf: file, page: index, index: 0, x, y });
  const res = spawnSync(probePython(), [probe, op], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fitz probe failed: ${res.stderr}`);
  return (JSON.parse(res.stdout) as { rgb: number[] }).rgb;
}

const isDark = ([r, g, b]: readonly number[]) => r < 60 && g < 60 && b < 60;
const isBlue = ([r, g, b]: readonly number[]) => b > 200 && r < 60 && g < 60;

test.describe("redaction", () => {
  test("redacts selected words with the tool and the popover, keeping their neighbours", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [
      {
        words: [
          { text: "Alpha", x: 72, y: 150 },
          { text: "SECRET", x: 220, y: 150 },
          { text: "Omega", x: 400, y: 150 },
          { text: "Hidden", x: 72, y: 320 },
          { text: "Visible", x: 300, y: 320 },
        ],
      },
    ]);
    await expect(textRun(page, 1, "SECRET")).toBeAttached();

    await selectTool(page, "redact");
    await page.getByTestId("pe-redact-mode-text").click();
    await page.getByTestId("pe-redact-overlay").fill("REDACTED");
    await expect(page.getByTestId("pe-tool-capture").first()).toHaveAttribute(
      "data-captures",
      "false",
    );
    await dragSelectText(page, textRun(page, 1, "SECRET"));
    await expect(marks(page)).toHaveCount(1);
    await expect(marks(page).getByTestId("pe-redaction-box")).toHaveAttribute(
      "data-preview",
      "false",
    );

    // The select tool's popover offers Redact for a selection too.
    await selectTool(page, "select");
    await dragSelectText(page, textRun(page, 1, "Hidden"));
    await page.getByTestId("pe-selection-redact").click();
    await expect(marks(page)).toHaveCount(2);

    const out = await saveRedacted(page, /Marked areas: 2/);
    const text = probeDownloaded(out).pages[0].text;
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("Hidden");
    for (const kept of ["Alpha", "Omega", "Visible"]) expect(text).toContain(kept);
    // The overlay label is written into the box.
    expect(text).toContain("REDACTED");
    // Black fill where SECRET was, at the left of the box below the overlay label.
    expect(isDark(probePixel(out, 0, 224, 148))).toBe(true);
    expect(probeTextIn(out, 0, [215, 125, 320, 160])).not.toContain("SECRET");
  });

  test("an area redaction blanks image pixels and deletes an annotation under it", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [
      {
        words: [{ text: "Caption", x: 72, y: 700 }],
        image: { rect: [100, 400, 300, 550], rgb: [0, 0, 255] },
        annots: [
          { type: "square", rect: [320, 420, 380, 480], contents: "covered" },
          { type: "note", point: [500, 100], contents: "elsewhere" },
        ],
      },
    ]);
    await selectTool(page, "redact");
    await page.getByTestId("pe-redact-fill-000000").click();
    await dragArea(page, [150, 410], [400, 520]);
    await expect(marks(page)).toHaveCount(1);

    const out = await saveRedacted(page);
    // On the page: black inside the area, the image still blue outside it.
    expect(isDark(probePixel(out, 0, 200, 470))).toBe(true);
    expect(isBlue(probePixel(out, 0, 110, 540))).toBe(true);
    // In the image itself: the pixels under the area are gone, not just covered.
    expect(isBlue(probeImagePixel(out, 0, 50, 46))).toBe(false);
    expect(isBlue(probeImagePixel(out, 0, 2, 95))).toBe(true);
    const annots = probeAnnots(out)[0].annots;
    expect(annots.map((a) => a.contents)).toEqual(["elsewhere"]);
    expect(probeDownloaded(out).pages[0].text).toContain("Caption");
  });

  test("redacts every match of a search term across pages, and a single match", async ({
    pdfEditorPage: page,
  }) => {
    const pageWith = (n: number): FixturePage => ({
      words: [
        { text: `Page ${n} Falcon`, x: 72, y: 150 },
        { text: n === 2 ? "Kestrel stays private" : "Nothing else", x: 72, y: 300 },
        { text: "Keep me", x: 72, y: 450 },
      ],
    });
    await openFixture(page, [pageWith(1), pageWith(2), pageWith(3)]);

    await page.getByTestId("pe-panel-tab-search").click();
    await page.getByTestId("pe-search-input").fill("Falcon");
    await expect(page.getByTestId("pe-search-result")).toHaveCount(3);
    await page.getByTestId("pe-redact-all").click();

    await page.getByTestId("pe-search-input").fill("Kestrel");
    await expect(page.getByTestId("pe-search-result")).toHaveCount(1);
    await page.getByTestId("pe-search-result-redact").click();
    await expect(marks(page, 2)).toHaveCount(1);

    await page.getByTestId("pe-panel-tab-redactions").click();
    await expect(page.getByTestId("pe-redact-search-item")).toHaveCount(1);
    await expect(page.getByTestId("pe-redact-search-count")).toHaveAttribute("data-count", "3");
    await expect(page.getByTestId("pe-redaction-item")).toHaveCount(1);
    await expect(pageLocator(page, 1).getByTestId("pe-redact-search-mark")).toHaveCount(1);

    // Undo and redo the pending search redaction.
    await page.getByTestId("pe-redact-search-remove").click();
    await expect(page.getByTestId("pe-redact-search-item")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("pe-redact-search-item")).toHaveCount(1);

    const out = await saveRedacted(page, /Search redactions: 1/);
    const probed = probeDownloaded(out);
    probed.pages.forEach((p, i) => {
      expect(p.text).not.toContain("Falcon");
      expect(p.text).not.toContain("Kestrel");
      expect(p.text).toContain(`Page ${i + 1}`);
      expect(p.text).toContain("Keep me");
    });
    expect(probed.pages[1].text).toContain("stays private");
  });

  test("the panel removes marks, previews them filled, scrubs metadata and reports no-match searches", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(
      page,
      [
        {
          words: [
            { text: "First box", x: 72, y: 150 },
            { text: "Second box", x: 72, y: 400 },
          ],
        },
      ],
      { metadata: { title: "Secret Report", author: "Agent Smith" } },
    );
    await selectTool(page, "redact");
    await dragArea(page, [60, 120], [250, 165]);
    await dragArea(page, [60, 370], [250, 415]);
    await expect(marks(page)).toHaveCount(2);

    await page.getByTestId("pe-panel-tab-redactions").click();
    await expect(page.getByTestId("pe-redactions-explainer")).toContainText(
      "removes the text, images and line art under each mark",
    );
    await expect(page.getByTestId("pe-redaction-item")).toHaveCount(2);
    await page.getByTestId("pe-redaction-remove").last().click();
    await expect(marks(page)).toHaveCount(1);

    await page.getByTestId("pe-redactions-preview").check();
    await expect(marks(page).getByTestId("pe-redaction-box")).toHaveAttribute(
      "data-preview",
      "true",
    );
    await page.getByTestId("pe-redactions-scrub").check();

    await page.getByTestId("pe-panel-tab-search").click();
    await page.getByTestId("pe-search-input").fill("Nowhere");
    await page.getByTestId("pe-redact-all").click();
    await page.getByTestId("pe-panel-tab-redactions").click();
    await expect(page.getByTestId("pe-redact-search-count")).toHaveAttribute("data-count", "0");
    await expect(page.getByTestId("pe-redact-search-estimate")).toBeVisible();

    // The confirmation follows the panel's metadata choice.
    const out = await saveRedacted(page, /Marked areas: 1\. Search redactions: 1/);
    const probed = probeDownloaded(out);
    expect(probed.pages[0].text).not.toContain("First box");
    expect(probed.pages[0].text).toContain("Second box");
    expect(probed.metadata.title ?? "").toBe("");
    expect(probed.metadata.author ?? "").toBe("");
    await expect(page.getByTestId("pe-save-warnings")).toContainText(
      "A redaction search found no matches.",
    );
  });

  test("redacts an area drawn with a finger on the phone @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch drags need CDP touch input");
    await openFixture(page, [
      {
        words: [
          { text: "Phone secret", x: 72, y: 150 },
          { text: "Phone public", x: 72, y: 500 },
        ],
      },
    ]);
    await selectTool(page, "redact");
    const map = await pageMapper(page);
    const from = map.at(60, 110);
    const to = map.at(300, 170);
    const cdp = await page.context().newCDPSession(page);
    try {
      const point = (x: number, y: number) => [{ x: Math.round(x), y: Math.round(y), id: 0 }];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(from.x, from.y),
      });
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: point(
            from.x + ((to.x - from.x) * i) / steps,
            from.y + ((to.y - from.y) * i) / steps,
          ),
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
    await expect(marks(page)).toHaveCount(1);

    const out = await saveRedacted(page);
    const text = probeDownloaded(out).pages[0].text;
    expect(text).not.toContain("Phone secret");
    expect(text).toContain("Phone public");
  });

  test("a search redaction removes the term from notes, bookmarks and the title too", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(
      page,
      [
        {
          words: [
            { text: "Project Nightjar launch", x: 72, y: 150 },
            { text: "Unrelated line", x: 72, y: 400 },
          ],
          annots: [{ type: "note", point: [450, 600], contents: "Ask about Nightjar budget" }],
        },
      ],
      {
        metadata: { title: "Nightjar quarterly report", author: "Ops" },
        toc: [
          [1, "Nightjar overview", 1],
          [1, "Appendix", 1],
        ],
      },
    );
    await page.getByTestId("pe-panel-tab-search").click();
    await page.getByTestId("pe-search-input").fill("Nightjar");
    await expect(page.getByTestId("pe-search-result")).toHaveCount(1);
    await page.getByTestId("pe-redact-all").click();

    // Metadata removal off, so the title proves the search pass itself.
    const out = await saveRedacted(page, /Search redactions: 1/, { scrub: false });
    const probed = probeDownloaded(out);
    expect(probed.pages[0].text).not.toContain("Nightjar");
    expect(probed.pages[0].text).toContain("Unrelated line");
    for (const annot of probeAnnots(out)[0].annots) {
      expect(annot.contents).not.toContain("Nightjar");
      expect(annot.author).not.toContain("Nightjar");
    }
    expect(probed.toc.map(([, title]) => title).join("|")).not.toContain("Nightjar");
    expect(probed.toc.map(([, title]) => title)).toContain("Appendix");
    expect(probed.metadata.title ?? "").not.toContain("Nightjar");
    expect(probed.metadata.author).toBe("Ops");

    const warnings = page.getByTestId("pe-save-warnings");
    await expect(warnings.locator('[data-code="REDACT_REMOVED_ANNOT"]')).toContainText(
      "Redaction removed or changed comments",
    );
    await expect(warnings.locator('[data-code="REDACT_SCRUBBED_DOCUMENT"]')).toContainText(
      "Redaction also changed bookmarks",
    );
  });
});
