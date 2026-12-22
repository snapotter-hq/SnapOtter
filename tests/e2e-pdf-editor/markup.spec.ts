import type { Locator, Page } from "@playwright/test";
import {
  buildFixturePdf,
  dragSelectText,
  expect,
  openPdf,
  pageLocator,
  probeAnnots,
  saveAndDownload,
  selectTool,
  test,
  textRun,
  waitForPageRendered,
} from "./helpers";

// Lines of text, each one PyMuPDF insert_text call (one text-layer run), and
// a far-away word no markup may touch.
const LINES = ["Alpha Bravo", "Charlie Delta", "Echo Foxtrot", "Golf Hotel"];
const words = (line: string) => line.split(" ");

function fixture(rotation: 0 | 90 = 0): string {
  return buildFixturePdf(test.info().outputPath(`markup-${rotation}.pdf`), [
    {
      words: [
        ...LINES.map((text, i) => ({ text, x: 72, y: 100 + i * 60 })),
        { text: "Zulu", x: 360, y: 640 },
      ],
      rotation,
    },
  ]);
}

async function open(page: Page, rotation: 0 | 90 = 0) {
  await openPdf(page, fixture(rotation));
  await waitForPageRendered(page, 1);
  await expect(textRun(page, 1, LINES[0])).toBeAttached();
}

const markups = (page: Page) =>
  pageLocator(page, 1).locator('[data-testid="pe-object"][data-object-type="markup"]');

/** Select a run's text top to bottom: on a page shown turned a quarter, text reads downward. */
async function dragSelectDown(page: Page, run: Locator) {
  const box = await run.boundingBox();
  if (!box) throw new Error("text run has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1, { steps: 10 });
  await page.mouse.up();
}

/** Select a whole run's text through the DOM, as a long press and handle drag would. */
async function selectRunText(run: Locator) {
  await run.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
}

test.describe("text markup", () => {
  test("each markup tool marks the selected words and saves its annotation type", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    // Select first, then pick the tool.
    await dragSelectText(page, textRun(page, 1, LINES[0]));
    await selectTool(page, "highlight");
    await expect(markups(page)).toHaveCount(1);
    await selectTool(page, "select");
    await dragSelectText(page, textRun(page, 1, LINES[1]));
    await selectTool(page, "underline");
    await expect(markups(page)).toHaveCount(2);
    // Pick the tool, then select.
    await selectTool(page, "strikeout");
    await dragSelectText(page, textRun(page, 1, LINES[2]));
    await expect(markups(page)).toHaveCount(3);
    await selectTool(page, "squiggly");
    await dragSelectText(page, textRun(page, 1, LINES[3]));
    await expect(markups(page)).toHaveCount(4);
    await expect(pageLocator(page, 1).getByTestId("pe-markup-fill")).toHaveCount(1);

    const out = await saveAndDownload(page);
    const [first] = probeAnnots(out);
    const byType = new Map(first.annots.map((a) => [a.type, a]));
    expect([...byType.keys()].sort()).toEqual(["Highlight", "Squiggly", "StrikeOut", "Underline"]);
    const expected: Record<string, string> = {
      Highlight: LINES[0],
      Underline: LINES[1],
      StrikeOut: LINES[2],
      Squiggly: LINES[3],
    };
    for (const [type, line] of Object.entries(expected)) {
      const annot = byType.get(type);
      expect(annot?.quads, type).toHaveLength(1);
      expect(annot?.words.sort(), type).toEqual(words(line).sort());
    }
  });

  test("the selection popover highlights selected text", async ({ pdfEditorPage: page }) => {
    await open(page);
    await dragSelectText(page, textRun(page, 1, LINES[1]));
    const popover = page.getByTestId("pe-selection-popover");
    await expect(popover).toBeVisible();
    await popover.getByTestId("pe-selection-highlight").click();
    await expect(popover).toBeHidden();
    await expect(markups(page)).toHaveCount(1);
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "markup");

    const out = await saveAndDownload(page);
    const [annot] = probeAnnots(out)[0].annots;
    expect(annot.type).toBe("Highlight");
    expect(annot.words.sort()).toEqual(words(LINES[1]).sort());
  });

  test("a selection over two lines is one annotation with a quad per line", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    await selectTool(page, "highlight");
    await dragSelectText(page, textRun(page, 1, LINES[0]), textRun(page, 1, LINES[1]));
    await expect(markups(page)).toHaveCount(1);

    const out = await saveAndDownload(page);
    const annots = probeAnnots(out)[0].annots;
    expect(annots).toHaveLength(1);
    expect(annots[0].quads).toHaveLength(2);
    expect(annots[0].words.sort()).toEqual([...words(LINES[0]), ...words(LINES[1])].sort());
  });

  test("highlights text on a page with /Rotate 90 along the line", async ({
    pdfEditorPage: page,
  }) => {
    await open(page, 90);
    await selectTool(page, "highlight");
    await dragSelectDown(page, textRun(page, 1, LINES[0]));
    await expect(markups(page)).toHaveCount(1);

    const out = await saveAndDownload(page);
    const [probed] = probeAnnots(out);
    expect(probed.rotation).toBe(90);
    const [annot] = probed.annots;
    expect(annot.type).toBe("Highlight");
    expect(annot.words.sort()).toEqual(words(LINES[0]).sort());
    // On the unrotated page the line runs left to right: the quad is wide, not tall.
    const [x0, y0, x1, y1] = annot.quads[0];
    expect(x1 - x0).toBeGreaterThan(3 * (y1 - y0));
  });

  // Playwright cannot drive Chromium's native long-press text selection, so the
  // test selects the run through a DOM Range (what the long press leaves) and
  // then uses the popover with a tap.
  test("highlights a long-press selection from the popover on the phone @mobile", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    await selectRunText(textRun(page, 1, LINES[2]));
    const popover = page.getByTestId("pe-selection-popover");
    await expect(popover).toBeVisible();
    await popover.getByTestId("pe-selection-highlight").tap();
    await expect(markups(page)).toHaveCount(1);

    const out = await saveAndDownload(page);
    const [annot] = probeAnnots(out)[0].annots;
    expect(annot.type).toBe("Highlight");
    expect(annot.words.sort()).toEqual(words(LINES[2]).sort());
  });
});
