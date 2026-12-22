import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeDownloaded,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// Visual signatures are pictures on the page: each spec draws one in the
// signature pad, places it with the Sign tool or into a signature field,
// saves, and reads the image placements back with PyMuPDF.
const LETTER_WIDTH = 612;
const FIELD: [number, number, number, number] = [100, 600, 300, 660];

async function pageMapper(page: Page, width: number) {
  const box = await pageLocator(page, 1).boundingBox();
  if (!box) throw new Error("page 1 has no box");
  const scale = box.width / width;
  return (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale });
}

/** Two mouse strokes across the signature pad's drawing area. */
async function drawWithMouse(page: Page) {
  const canvas = page.getByTestId("signature-pad").locator("canvas");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("pad canvas has no box");
  const strokes = [
    [
      [0.1, 0.6],
      [0.3, 0.3],
      [0.5, 0.7],
      [0.7, 0.3],
    ],
    [
      [0.2, 0.8],
      [0.9, 0.5],
    ],
  ];
  for (const stroke of strokes) {
    const [first, ...rest] = stroke;
    await page.mouse.move(box.x + first[0] * box.width, box.y + first[1] * box.height);
    await page.mouse.down();
    for (const [x, y] of rest) {
      await page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 6 });
    }
    await page.mouse.up();
  }
}

async function savePad(page: Page) {
  const pad = page.getByTestId("signature-pad");
  await pad.getByRole("button", { name: "Save & place" }).click();
  await expect(pad).toHaveCount(0);
}

function center(rect: [number, number, number, number]) {
  return { x: (rect[0] + rect[2]) / 2, y: (rect[1] + rect[3]) / 2 };
}

function close(actual: number, expected: number, tolerance: number) {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);
}

const objects = (page: Page) => pageLocator(page, 1).getByTestId("pe-object");

test.describe("visual signatures", () => {
  test("a drawn signature is placed where the page is clicked", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const at = await pageMapper(page, LETTER_WIDTH);
    await selectTool(page, "signature");
    const click = at(300, 450);
    await page.mouse.click(click.x, click.y);
    await drawWithMouse(page);
    await savePad(page);
    await expect(objects(page)).toHaveCount(1);
    await expect(page.getByTestId("pe-image-visual-signature")).toBeVisible();

    const out = await saveAndDownload(page);
    const rects = probeDownloaded(out).pages[0].imageRects;
    expect(rects).toHaveLength(1);
    const c = center(rects[0]);
    close(c.x, 300, 3);
    close(c.y, 450, 3);
    expect(rects[0][2] - rects[0][0]).toBeLessThanOrEqual(200.5);
  });

  test("a saved signature is offered again and placed with one click", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const at = await pageMapper(page, LETTER_WIDTH);
    await selectTool(page, "signature");
    const first = at(200, 300);
    await page.mouse.click(first.x, first.y);
    await drawWithMouse(page);
    await savePad(page);
    await expect(objects(page)).toHaveCount(1);

    // Back to the Sign tool, pick the saved signature, then place it twice more.
    await selectTool(page, "signature");
    await page.getByTestId("pe-sign-choose").click();
    const dialog = page.getByTestId("pe-signature-dialog");
    await expect(dialog.getByTestId("pe-signature-saved")).toHaveCount(1);
    await dialog.getByTestId("pe-signature-saved").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("pe-sign-chosen")).toBeVisible();
    const second = at(450, 520);
    await page.mouse.click(second.x, second.y);
    await expect(objects(page)).toHaveCount(2);
    await expect(page.getByTestId("signature-pad")).toHaveCount(0);

    const out = await saveAndDownload(page);
    const rects = probeDownloaded(out).pages[0].imageRects;
    expect(rects).toHaveLength(2);
    const centers = rects.map(center).sort((a, b) => a.y - b.y);
    close(centers[0].x, 200, 3);
    close(centers[0].y, 300, 3);
    close(centers[1].x, 450, 3);
    close(centers[1].y, 520, 3);
  });

  test("clicking an empty signature field signs inside it", async ({ pdfEditorPage: page }) => {
    const pdf = buildFixturePdf(test.info().outputPath("signature-field.pdf"), [
      {
        words: [{ text: "Approved by", x: 100, y: 590, size: 12 }],
        widgets: [{ type: "signature", name: "Approver", rect: FIELD }],
      },
    ]);
    await openPdf(page, pdf);
    await waitForPageRendered(page, 1);
    await pageLocator(page, 1).getByTestId("pe-form-sign").click();
    await drawWithMouse(page);
    await savePad(page);
    await expect(objects(page)).toHaveCount(1);

    const out = await saveAndDownload(page);
    const rects = probeDownloaded(out).pages[0].imageRects;
    expect(rects).toHaveLength(1);
    const [x0, y0, x1, y1] = rects[0];
    expect(x0).toBeGreaterThanOrEqual(FIELD[0] - 0.5);
    expect(y0).toBeGreaterThanOrEqual(FIELD[1] - 0.5);
    expect(x1).toBeLessThanOrEqual(FIELD[2] + 0.5);
    expect(y1).toBeLessThanOrEqual(FIELD[3] + 0.5);
    const c = center(rects[0]);
    close(c.x, (FIELD[0] + FIELD[2]) / 2, 1);
    close(c.y, (FIELD[1] + FIELD[3]) / 2, 1);
    // Fitted: it touches two opposite sides of the field.
    expect(Math.max(x1 - x0 - (FIELD[2] - FIELD[0]), y1 - y0 - (FIELD[3] - FIELD[1]))).toBeCloseTo(
      0,
      0,
    );
  });

  test("draws a signature with a finger and places it on the phone @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch drags need CDP touch input");
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await selectTool(page, "signature");
    const at = await pageMapper(page, LETTER_WIDTH);
    const tap = at(306, 400);
    await page.touchscreen.tap(tap.x, tap.y);

    const canvas = page.getByTestId("signature-pad").locator("canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    if (!box) throw new Error("pad canvas has no box");
    const cdp = await page.context().newCDPSession(page);
    try {
      const point = (fx: number, fy: number) => [
        { x: Math.round(box.x + fx * box.width), y: Math.round(box.y + fy * box.height), id: 0 },
      ];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(0.1, 0.5),
      });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const f = i / steps;
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: point(0.1 + 0.8 * f, 0.5 + 0.3 * Math.sin(f * Math.PI * 2)),
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
    await savePad(page);
    await expect(objects(page)).toHaveCount(1);

    const out = await saveAndDownload(page);
    const rects = probeDownloaded(out).pages[0].imageRects;
    expect(rects).toHaveLength(1);
    const c = center(rects[0]);
    close(c.x, 306, 4);
    close(c.y, 400, 4);
  });
});
