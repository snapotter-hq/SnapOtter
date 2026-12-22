import type { Page } from "@playwright/test";
import {
  basePage,
  draftDoc,
  expect,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeColorBox,
  probeDownloaded,
  saveAndDownload,
  seedDraft,
  test,
  waitForPageRendered,
} from "./helpers";

// No creation tool exists yet, so each spec restores a draft holding a red
// whiteout, a blue-bordered text box and a black ink stroke on page 1, then
// drives the select tool through the real UI. Positions are checked in the
// saved PDF: the probe reports each colour's box in points (72 dpi).
const LETTER_WIDTH = 612;
const WHITEOUT = { x0: 100, y0: 300, x1: 200, y1: 350 };
const TEXT_BOX = { x0: 330, y0: 300, x1: 480, y1: 340 };
const INK = [
  { x: 100, y: 500 },
  { x: 200, y: 520 },
  { x: 300, y: 500 },
];

function seededDoc() {
  const doc = draftDoc([0, 1, 2, 3, 4, 5].map((i) => basePage(i)));
  doc.objects = [
    { id: "wo", pageId: "seed-0", type: "whiteout", rect: WHITEOUT, color: "#ff0000" },
    {
      id: "tb",
      pageId: "seed-0",
      type: "textBox",
      rect: TEXT_BOX,
      rotation: 0,
      text: "Seed",
      font: { family: "noto-sans", bold: false, italic: false },
      underline: false,
      size: 14,
      color: "#0000ff",
      align: "left",
      lineHeight: 1.2,
      background: null,
      border: { color: "#0000ff", width: 2 },
      opacity: 1,
      mode: "content",
    },
    {
      id: "ik",
      pageId: "seed-0",
      type: "ink",
      strokes: [INK],
      color: "#000000",
      width: 3,
      opacity: 1,
    },
  ] as never[];
  return doc;
}

async function openSeeded(page: Page) {
  await seedDraft(page, { pdfPath: MULTIPAGE_PDF, doc: seededDoc() });
  await openPdf(page, MULTIPAGE_PDF);
  await page.getByTestId("pe-draft-restore").click();
  await waitForPageRendered(page, 1);
  await expect(pageLocator(page, 1).getByTestId("pe-object")).toHaveCount(3);
}

/** Maps U-space points of page 1 (shown unrotated) to client pixels. */
async function pageMapper(page: Page) {
  const box = await pageLocator(page, 1).boundingBox();
  if (!box) throw new Error("page 1 has no box");
  const scale = box.width / LETTER_WIDTH;
  return {
    scale,
    at: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale }),
  };
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  modifiers: string[] = [],
) {
  await page.mouse.move(from.x, from.y);
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  for (const key of modifiers) await page.keyboard.up(key);
}

async function centerOf(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) throw new Error(`${testId} has no box`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function expectBox(
  actual: [number, number, number, number] | null,
  expected: [number, number, number, number],
  tolerance = 3,
) {
  expect(actual, "colour not found on the page").not.toBeNull();
  actual?.forEach((v, i) => {
    expect(Math.abs(v - expected[i]), `edge ${i}: ${v} vs ${expected[i]}`).toBeLessThanOrEqual(
      tolerance,
    );
  });
}

const objectCount = (page: Page) => pageLocator(page, 1).getByTestId("pe-object");

test.describe("select and transform", () => {
  test("click selects, drag moves, a handle resizes and the rotate handle turns", async ({
    pdfEditorPage: page,
  }) => {
    await openSeeded(page);
    const map = await pageMapper(page);

    // Click the whiteout to select it, then drag it 50 pt right and 30 pt down.
    const wo = map.at(150, 325);
    await page.mouse.click(wo.x, wo.y);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "whiteout");
    await drag(page, wo, map.at(200, 355));
    await expect(page.getByTestId("pe-topbar-undo")).toBeEnabled();

    // Select the text box and pull its bottom-right handle 30 pt right, 20 pt down.
    const tb = map.at(405, 320);
    await page.mouse.click(tb.x, tb.y);
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "textBox");
    const se = await centerOf(page, "pe-handle-se");
    await drag(page, se, { x: se.x + 30 * map.scale, y: se.y + 20 * map.scale });

    // Turn it a quarter clockwise: sweep the rotate handle from above the
    // centre to the right of it. The box is now 180 x 60 about (420, 330).
    const rotate = await centerOf(page, "pe-handle-rotate");
    await drag(page, rotate, map.at(560, 330), ["Shift"]);

    const out = await saveAndDownload(page);
    expectBox(probeColorBox(out, 0, "red"), [150, 330, 250, 380]);
    // Turned 90 degrees about (420, 330): 60 wide, 180 tall, plus the 2 pt border.
    expectBox(probeColorBox(out, 0, "blue"), [389, 239, 451, 421]);
  });

  test("a marquee from an empty area picks two objects; delete and undo", async ({
    pdfEditorPage: page,
  }) => {
    await openSeeded(page);
    const map = await pageMapper(page);

    await drag(page, map.at(80, 280), map.at(500, 360));
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "2");
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "multi");
    await expect(page.getByTestId("pe-align-left")).toBeEnabled();

    await page.keyboard.press("Delete");
    await expect(objectCount(page)).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(objectCount(page)).toHaveCount(3);

    // A click on empty page area clears the selection.
    const empty = map.at(500, 200);
    await page.mouse.click(empty.x, empty.y);
    await expect(page.getByTestId("pe-selection")).toHaveCount(0);
  });

  test("arrow keys nudge and copy then paste cascades a copy", async ({ pdfEditorPage: page }) => {
    await openSeeded(page);
    const map = await pageMapper(page);

    const wo = map.at(150, 325);
    await page.mouse.click(wo.x, wo.y);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ControlOrMeta+c");
    await page.keyboard.press("ControlOrMeta+v");
    await expect(objectCount(page)).toHaveCount(4);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");

    // Nudged to (120, 305); the copy sits 10 pt further right and down.
    const out = await saveAndDownload(page);
    expectBox(probeColorBox(out, 0, "red"), [120, 305, 230, 365]);
  });

  test("the context menu deletes an ink stroke", async ({ pdfEditorPage: page }) => {
    await openSeeded(page);
    const map = await pageMapper(page);

    const onStroke = map.at(INK[1].x, INK[1].y);
    await page.mouse.click(onStroke.x, onStroke.y, { button: "right" });
    await expect(page.getByTestId("pe-object-menu")).toBeVisible();
    await page.getByTestId("pe-object-menu-delete").click();
    await expect(page.getByTestId("pe-object-menu")).toHaveCount(0);
    await expect(objectCount(page)).toHaveCount(2);

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].annots).not.toContain("Ink");
  });

  test("Tab walks the page's objects and announces each one", async ({ pdfEditorPage: page }) => {
    await openSeeded(page);
    const map = await pageMapper(page);
    // A click on empty page area focuses the page without selecting anything.
    const empty = map.at(500, 200);
    await page.mouse.click(empty.x, empty.y);
    await expect(page.getByTestId("pe-viewport")).toBeFocused();

    const status = page.getByTestId("pe-selection-status");
    await page.keyboard.press("Tab");
    await expect(status).toHaveText("Whiteout selected");
    await page.keyboard.press("Tab");
    await expect(status).toHaveText("Text box selected");
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    await page.keyboard.press("Tab");
    await expect(status).toHaveText("Freehand drawing selected");
    await page.keyboard.press("Delete");
    await expect(objectCount(page)).toHaveCount(2);
  });

  test("tap selects, a finger drag moves and a long press opens the menu @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch drags need CDP touch input");
    await openSeeded(page);
    const map = await pageMapper(page);

    const wo = map.at(150, 325);
    await page.touchscreen.tap(wo.x, wo.y);
    await expect(page.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");

    const cdp = await page.context().newCDPSession(page);
    try {
      const to = map.at(200, 355);
      const point = (x: number, y: number) => [{ x: Math.round(x), y: Math.round(y), id: 0 }];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(wo.x, wo.y),
      });
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: point(
            wo.x + ((to.x - wo.x) * i) / steps,
            wo.y + ((to.y - wo.y) * i) / steps,
          ),
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

      // Hold a finger on the text box until the menu shows.
      const tb = map.at(405, 320);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(tb.x, tb.y),
      });
      await expect(page.getByTestId("pe-object-menu")).toBeVisible();
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
    await page.getByTestId("pe-object-menu-duplicate").click();
    await expect(objectCount(page)).toHaveCount(4);

    const out = await saveAndDownload(page);
    expectBox(probeColorBox(out, 0, "red"), [150, 330, 250, 380], 4);
  });
});
