import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  openPdf,
  pageLocator,
  probeAnnots,
  saveAndDownload,
  test,
  waitForPageRendered,
} from "./helpers";

// One page holding one annotation of each common type, made by PyMuPDF the way
// another PDF tool would have left them. pdf.js paints pages without
// annotations, so everything seen on the page here is the editor's overlay.
const PAGE_WIDTH = 595;
const HIGHLIGHT: [number, number, number, number] = [70, 96, 270, 126];
const SQUARE: [number, number, number, number] = [300, 180, 400, 260];
const FREE_TEXT: [number, number, number, number] = [80, 450, 280, 490];
const STAMP: [number, number, number, number] = [320, 450, 520, 510];
const NOTE: [number, number] = [480, 320];
const ANNOT_COUNT = 9;

function fixture(): string {
  return buildFixturePdf(test.info().outputPath("existing-annots.pdf"), [
    {
      words: [{ text: "Quarterly totals", x: 72, y: 120 }],
      annots: [
        { type: "highlight", rect: HIGHLIGHT, author: "Reviewer" },
        {
          type: "ink",
          strokes: [
            [
              [80, 200],
              [120, 240],
              [160, 210],
            ],
          ],
          color: [0, 0, 1],
          width: 2,
        },
        { type: "square", rect: SQUARE, color: [1, 0, 0], width: 2 },
        { type: "circle", rect: [430, 180, 530, 260], color: [0, 0.6, 0] },
        {
          type: "line",
          points: [
            [80, 320],
            [260, 340],
          ],
          arrow: true,
          color: [0, 0, 0],
        },
        {
          type: "polygon",
          points: [
            [320, 300],
            [420, 300],
            [370, 380],
          ],
          cloud: true,
          color: [1, 0, 0],
        },
        {
          type: "note",
          point: NOTE,
          contents: "Check",
          author: "Alice",
          replies: [{ contents: "Done", author: "Bob" }],
        },
        { type: "freetext", rect: FREE_TEXT, text: "Free text note" },
        { type: "stamp", rect: STAMP, stamp: 0 },
      ],
    },
  ]);
}

const existing = (page: Page) => pageLocator(page, 1).getByTestId("pe-existing-annot");

async function open(page: Page) {
  await openPdf(page, fixture());
  await waitForPageRendered(page, 1);
  await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
  await expect(existing(page)).toHaveCount(ANNOT_COUNT);
}

/** Maps points of page 1 (shown unrotated) to client pixels. */
async function pageMapper(page: Page) {
  const box = await pageLocator(page, 1).boundingBox();
  if (!box) throw new Error("page 1 has no box");
  const scale = box.width / PAGE_WIDTH;
  return {
    scale,
    at: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale }),
  };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

const center = (r: [number, number, number, number]) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
const near = (actual: number, expected: number, tolerance = 2) =>
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);

type Annots = ReturnType<typeof probeAnnots>[number]["annots"];
const ofType = (annots: Annots, type: string) =>
  annots.filter((a) => a.type === type && a.irt === null);

test.describe("annotations already in the PDF", () => {
  test("every annotation shows, vector ones drawn and the rest from their appearance", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    const types = await existing(page).evaluateAll((els) =>
      els.map((el) => (el as HTMLElement).dataset.annotType),
    );
    // The reply to the note is part of its thread, not an annotation of its own.
    expect(types.sort()).toEqual(
      [
        "Circle",
        "FreeText",
        "Highlight",
        "Ink",
        "Line",
        "Polygon",
        "Square",
        "Stamp",
        "Text",
      ].sort(),
    );
    const root = pageLocator(page, 1);
    await expect(root.getByTestId("pe-markup")).toHaveCount(1);
    await expect(root.getByTestId("pe-note")).toHaveCount(1);
    await expect(root.getByTestId("pe-annot-appearance")).toHaveCount(2);
  });

  test("moving a highlight moves its quads and leaves one highlight", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = center(HIGHLIGHT);
    await page.mouse.click(map.at(x, y).x, map.at(x, y).y);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "markup");
    await drag(page, map.at(x, y), map.at(x, y + 50));
    // The original gives way to its edited copy.
    await expect(existing(page)).toHaveCount(ANNOT_COUNT - 1);

    const out = await saveAndDownload(page);
    const highlights = ofType(probeAnnots(out)[0].annots, "Highlight");
    expect(highlights).toHaveLength(1);
    const [quad] = highlights[0].quads;
    near(quad[0], HIGHLIGHT[0]);
    near(quad[1], HIGHLIGHT[1] + 50);
    near(quad[2], HIGHLIGHT[2]);
    near(quad[3], HIGHLIGHT[3] + 50);
    expect(highlights[0].author).toBe("Reviewer");
  });

  test("recolouring a square saves the new colour in place", async ({ pdfEditorPage: page }) => {
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = center(SQUARE);
    await page.mouse.click(map.at(x, y).x, map.at(x, y).y);
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "shape");
    await page.getByTestId("pe-shape-stroke-1d4ed8").click();

    const out = await saveAndDownload(page);
    const squares = ofType(probeAnnots(out)[0].annots, "Square");
    expect(squares).toHaveLength(1);
    const stroke = squares[0].stroke ?? [];
    near(stroke[0] * 255, 0x1d, 1);
    near(stroke[1] * 255, 0x4e, 1);
    near(stroke[2] * 255, 0xd8, 1);
    // Same box: the editor takes back the point PyMuPDF adds round a square.
    const rect = squares[0].rect;
    SQUARE.forEach((v, i) => {
      near(rect[i], v + (i < 2 ? -1 : 1), 1);
    });
  });

  test("deleting a stamp removes it; undo shows it again", async ({ pdfEditorPage: page }) => {
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = center(STAMP);
    await page.mouse.click(map.at(x, y).x, map.at(x, y).y);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    await page.keyboard.press("Delete");
    await expect(existing(page)).toHaveCount(ANNOT_COUNT - 1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(existing(page)).toHaveCount(ANNOT_COUNT);
    await expect(pageLocator(page, 1).getByTestId("pe-annot-appearance")).toHaveCount(2);

    await page.mouse.click(map.at(x, y).x, map.at(x, y).y);
    await page.keyboard.press("Delete");
    await expect(existing(page)).toHaveCount(ANNOT_COUNT - 1);
    const out = await saveAndDownload(page);
    const annots = probeAnnots(out)[0].annots;
    expect(ofType(annots, "Stamp")).toHaveLength(0);
    expect(ofType(annots, "FreeText")).toHaveLength(1);
  });

  test("moving a FreeText moves its rect", async ({ pdfEditorPage: page }) => {
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = center(FREE_TEXT);
    await drag(page, map.at(x, y), map.at(x + 40, y + 60));
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");

    const out = await saveAndDownload(page);
    const [freeText] = ofType(probeAnnots(out)[0].annots, "FreeText");
    near(freeText.rect[0], FREE_TEXT[0] + 40);
    near(freeText.rect[1], FREE_TEXT[1] + 60);
    near(freeText.rect[2], FREE_TEXT[2] + 40);
    near(freeText.rect[3], FREE_TEXT[3] + 60);
    expect(freeText.contents).toBe("Free text note");
  });

  test("duplicating a FreeText adds a picture of it and keeps the original", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = center(FREE_TEXT);
    await page.mouse.click(map.at(x, y).x, map.at(x, y).y);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    await page.keyboard.press("ControlOrMeta+d");
    await expect(pageLocator(page, 1).getByTestId("pe-object")).toHaveCount(1);
    await expect(existing(page)).toHaveCount(ANNOT_COUNT);

    const out = await saveAndDownload(page);
    const annots = probeAnnots(out)[0].annots;
    const [freeText] = ofType(annots, "FreeText");
    near(freeText.rect[0], FREE_TEXT[0]);
    const stamps = ofType(annots, "Stamp");
    // The PDF's own stamp, and the picture of the FreeText one step down and right.
    expect(stamps).toHaveLength(2);
    const copy = stamps.find((a) => Math.abs(a.rect[0] - (FREE_TEXT[0] + 10)) <= 2);
    expect(copy?.has_appearance).toBe(true);
  });

  test("moving the commented note keeps its reply", async ({ pdfEditorPage: page }) => {
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = [NOTE[0] + 8, NOTE[1] + 8];
    await drag(page, map.at(x, y), map.at(x, y + 80));
    await expect(existing(page)).toHaveCount(ANNOT_COUNT - 1);

    // The comments panel still shows the original author and the reply.
    await page.getByTestId("pe-panel-tab-comments").click();
    const item = page.getByTestId("pe-comment-item").filter({ hasText: "Check" });
    await expect(item).toContainText("Alice");
    await expect(item.getByTestId("pe-comment-reply-count")).toBeVisible();

    const out = await saveAndDownload(page);
    const annots = probeAnnots(out)[0].annots;
    const notes = ofType(annots, "Text");
    expect(notes).toHaveLength(1);
    expect(notes[0].contents).toBe("Check");
    expect(notes[0].author).toBe("Alice");
    near(notes[0].rect[1], NOTE[1] + 80);
    const replies = annots.filter((a) => a.irt === notes[0].xref);
    expect(replies.map((a) => [a.contents, a.author])).toEqual([["Done", "Bob"]]);
  });

  test("moves a FreeText with a finger on the phone @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch drags need CDP touch input");
    await open(page);
    const map = await pageMapper(page);
    const [x, y] = center(FREE_TEXT);
    const from = map.at(x, y);
    const to = map.at(x, y + 60);
    const cdp = await page.context().newCDPSession(page);
    try {
      const point = (px: number, py: number) => [{ x: Math.round(px), y: Math.round(py), id: 0 }];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(from.x, from.y),
      });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: point(from.x, from.y + ((to.y - from.y) * i) / steps),
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");

    const out = await saveAndDownload(page);
    const [freeText] = ofType(probeAnnots(out)[0].annots, "FreeText");
    near(freeText.rect[1], FREE_TEXT[1] + 60, 4);
    near(freeText.rect[0], FREE_TEXT[0], 4);
  });
});
