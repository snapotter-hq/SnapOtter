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

// Crop sets a page's crop box. It never removes content, so every check reads
// the saved file's crop box (PyMuPDF's unrotated, y-down frame) and that a
// word inside the crop is still extractable.

const WIDTH = 595;
const HEIGHT = 842;

function words(label: string): FixturePage["words"] {
  return [
    { text: `${label} inside`, x: 120, y: 200, size: 16 },
    { text: `${label} outside`, x: 20, y: 40, size: 12 },
  ];
}

async function openFixture(page: Page, pages: FixturePage[]) {
  const file = buildFixturePdf(test.info().outputPath("crop.pdf"), pages);
  await openPdf(page, file);
  await waitForPageRendered(page, 1);
}

/** Maps points of page 1 (unrotated, whole page shown) to client pixels. */
async function pageMapper(page: Page, width = WIDTH) {
  const box = await pageLocator(page, 1).boundingBox();
  if (!box) throw new Error("page 1 has no box");
  const scale = box.width / width;
  return { scale, at: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale }) };
}

function expectBox(
  actual: readonly number[],
  expected: readonly [number, number, number, number],
  tolerance = 3,
) {
  expect(actual).toHaveLength(4);
  expected.forEach((value, i) => {
    expect(
      Math.abs(actual[i] - value),
      `edge ${i} of ${actual} vs ${expected}`,
    ).toBeLessThanOrEqual(tolerance);
  });
}

const margin = (page: Page, edge: "top" | "right" | "bottom" | "left") =>
  page.getByTestId(`pe-crop-margin-${edge}`);

async function setMargins(
  page: Page,
  values: Partial<Record<"top" | "right" | "bottom" | "left", number>>,
) {
  for (const [edge, value] of Object.entries(values)) {
    await margin(page, edge as "top").fill(String(value));
  }
}

async function useCrop(page: Page) {
  await selectTool(page, "crop");
  await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "crop");
  await page.getByTestId("pe-crop-unit-pt").click();
}

async function apply(page: Page) {
  await page.getByTestId("pe-crop-apply").click();
  await expect(page.getByTestId("pe-crop-rect").first()).toHaveAttribute("data-draft", "false");
}

test.describe("crop pages", () => {
  test("drag a crop on one page, adjust it with a handle, apply and save", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ words: words("One") }, { words: words("Two") }]);
    await useCrop(page);
    const map = await pageMapper(page);

    const from = map.at(60, 60);
    const to = map.at(360, 420);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByTestId("pe-crop-rect")).toHaveAttribute("data-draft", "true");
    await expect(page.getByTestId("pe-crop-apply")).toBeEnabled();
    expect(Number(await margin(page, "left").inputValue())).toBeCloseTo(60, -1);

    // Pull the right edge in by 60 pt.
    const handle = await page.getByTestId("pe-crop-handle-e").boundingBox();
    if (!handle) throw new Error("no east handle");
    const hx = handle.x + handle.width / 2;
    const hy = handle.y + handle.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx - 60 * map.scale, hy, { steps: 8 });
    await page.mouse.up();

    await apply(page);
    await selectTool(page, "select");
    // Page 1 now shows only the crop: about 240 x 360 points, so it is taller than wide.
    const shown = await pageLocator(page, 1).boundingBox();
    const full = await pageLocator(page, 2).boundingBox();
    if (!shown || !full) throw new Error("missing page boxes");
    expect(shown.width / shown.height).toBeCloseTo(240 / 360, 1);
    expect(full.width / full.height).toBeCloseTo(WIDTH / HEIGHT, 2);

    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expectBox(probed.pages[0].cropbox, [60, 60, 300, 420]);
    expectBox(probed.pages[0].rect, [0, 0, 240, 360]);
    expectBox(probed.pages[1].cropbox, [0, 0, WIDTH, HEIGHT]);
    expect(probed.pages[0].text).toContain("One inside");
    expect(probed.pages[1].text).toContain("Two outside");
  });

  test("crop all pages by margins, each relative to its own page size", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [
      { words: words("One") },
      { words: words("Two"), width: 400, height: 500 },
      { words: words("Three") },
    ]);
    await useCrop(page);
    await setMargins(page, { top: 30, right: 20, bottom: 50, left: 40 });
    await page.getByTestId("pe-crop-scope-all").check();
    await apply(page);

    await expect(page.getByTestId("pe-crop-reset")).toBeEnabled();
    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expectBox(probed.pages[0].cropbox, [40, 30, WIDTH - 20, HEIGHT - 50], 0.5);
    expectBox(probed.pages[1].cropbox, [40, 30, 400 - 20, 500 - 50], 0.5);
    expectBox(probed.pages[2].cropbox, [40, 30, WIDTH - 20, HEIGHT - 50], 0.5);
    expect(probed.pages[1].text).toContain("Two inside");
  });

  test("a page range crops only those pages, and a bad range blocks Apply", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ words: words("A") }, { words: words("B") }, { words: words("C") }]);
    await useCrop(page);
    await setMargins(page, { top: 10, left: 10 });
    await page.getByTestId("pe-crop-scope-range").check();
    await page.getByTestId("pe-crop-range").fill("2-9");
    await expect(page.getByTestId("pe-crop-range-error")).toBeVisible();
    await expect(page.getByTestId("pe-crop-apply")).toBeDisabled();
    await page.getByTestId("pe-crop-range").fill("1, 3");
    await expect(page.getByTestId("pe-crop-range-error")).toHaveCount(0);
    await apply(page);

    const probed = probeDownloaded(await saveAndDownload(page));
    expectBox(probed.pages[0].cropbox, [10, 10, WIDTH, HEIGHT], 0.5);
    expectBox(probed.pages[1].cropbox, [0, 0, WIDTH, HEIGHT], 0.5);
    expectBox(probed.pages[2].cropbox, [10, 10, WIDTH, HEIGHT], 0.5);
  });

  test("undo takes a crop back and reset crop removes it", async ({ pdfEditorPage: page }) => {
    await openFixture(page, [{ words: words("One") }]);
    await useCrop(page);
    await setMargins(page, { top: 100, bottom: 100 });
    await apply(page);
    await page.getByTestId("pe-topbar-undo").click();
    await expect(page.getByTestId("pe-crop-reset")).toBeDisabled();

    await page.getByTestId("pe-topbar-redo").click();
    await expect(page.getByTestId("pe-crop-reset")).toBeEnabled();
    await page.getByTestId("pe-crop-reset").click();
    await expect(page.getByTestId("pe-crop-reset")).toBeDisabled();
    await expect(page.getByTestId("pe-crop-rect")).toHaveCount(0);

    // Resetting a cropped page leaves the crop box at the full page.
    const probed = probeDownloaded(await saveAndDownload(page));
    expectBox(probed.pages[0].cropbox, [0, 0, WIDTH, HEIGHT], 0.5);
    expect(probed.pages[0].text).toContain("One inside");
  });

  test("a page turned 90 degrees is cropped by what you see", async ({ pdfEditorPage: page }) => {
    await openFixture(page, [{ words: words("Turned"), rotation: 90 }]);
    await useCrop(page);
    // Shown 842 wide and 595 tall: its displayed top is the unrotated left edge.
    await setMargins(page, { top: 100, left: 50 });
    await apply(page);
    await selectTool(page, "select");
    const shown = await pageLocator(page, 1).boundingBox();
    if (!shown) throw new Error("page 1 has no box");
    expect(shown.width / shown.height).toBeCloseTo((HEIGHT - 50) / (WIDTH - 100), 1);

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].rotation).toBe(90);
    // Displayed top 100 -> unrotated left 100; displayed left 50 -> unrotated bottom 50.
    expectBox(probed.pages[0].cropbox, [100, 0, WIDTH, HEIGHT - 50], 0.5);
    expect(probed.pages[0].text).toContain("Turned inside");
  });

  test("crops a page with a crop box of its own, offset from the media box", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ words: words("Boxed"), cropbox: [50, 100, 450, 600] }]);
    await useCrop(page);
    await setMargins(page, { top: 20, left: 30 });
    await apply(page);
    const probed = probeDownloaded(await saveAndDownload(page));
    expectBox(probed.pages[0].cropbox, [80, 120, 450, 600], 0.5);
  });

  test("switching tools keeps the content at the top of the view still", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ words: words("A") }, { words: words("B") }, { words: words("C") }]);
    await useCrop(page);
    await setMargins(page, { top: 300, bottom: 300 });
    await apply(page);

    // Park the top of the view 200 px into page 2, then leave the crop tool:
    // page 1 shrinks by 600 pt but page 2's content must stay put.
    const viewport = page.getByTestId("pe-viewport");
    const topOffsetInPage2 = async () => {
      const [v, p2] = await Promise.all([
        viewport.boundingBox(),
        pageLocator(page, 2).boundingBox(),
      ]);
      if (!v || !p2) throw new Error("missing boxes");
      return v.y - p2.y;
    };
    await viewport.evaluate((el) => {
      const second = el.querySelector('[data-testid="pe-page-2"]') as HTMLElement;
      el.scrollTop = second.offsetTop + 200;
    });
    const before = await topOffsetInPage2();
    expect(before).toBeGreaterThan(150);
    await selectTool(page, "select");
    await expect
      .poll(async () => Math.abs((await topOffsetInPage2()) - before), { timeout: 5000 })
      .toBeLessThan(4);

    await selectTool(page, "crop");
    await expect
      .poll(async () => Math.abs((await topOffsetInPage2()) - before), { timeout: 5000 })
      .toBeLessThan(4);
  });

  test("a cropped page says how many objects it hides", async ({ pdfEditorPage: page }) => {
    await openFixture(page, [{ words: words("One") }]);
    await selectTool(page, "whiteout");
    const map = await pageMapper(page);
    const drawBox = async (x0: number, y0: number, x1: number, y1: number) => {
      const a = map.at(x0, y0);
      const b = map.at(x1, y1);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 6 });
      await page.mouse.up();
    };
    await drawBox(20, 100, 80, 140);
    await drawBox(300, 300, 360, 340);

    await useCrop(page);
    await setMargins(page, { left: 200 });
    await apply(page);
    await expect(page.getByTestId("pe-crop-hidden-count")).toHaveCount(0);
    await selectTool(page, "select");
    await expect(page.getByTestId("pe-crop-hidden-count")).toHaveText(/\b1\b/);
  });

  test("leaving the crop tool with an unapplied crop asks what to do with it", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ words: words("One") }]);
    await useCrop(page);
    await setMargins(page, { top: 50 });
    await selectTool(page, "select");
    const prompt = page.getByTestId("pe-crop-prompt");
    await expect(prompt).toBeVisible();

    await page.getByTestId("pe-crop-prompt-discard").click();
    await expect(prompt).toHaveCount(0);
    expect(probeDownloaded(await saveAndDownload(page)).pages[0].cropbox).toEqual([
      0,
      0,
      WIDTH,
      HEIGHT,
    ]);

    await selectTool(page, "crop");
    await setMargins(page, { top: 50 });
    await selectTool(page, "select");
    await page.getByTestId("pe-crop-prompt-apply").click();
    await expect(prompt).toHaveCount(0);
    expectBox(
      probeDownloaded(await saveAndDownload(page)).pages[0].cropbox,
      [0, 50, WIDTH, HEIGHT],
      0.5,
    );
  });

  test("search skips matches outside the crop and lists them as hidden", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ words: words("Page") }]);
    await useCrop(page);
    await setMargins(page, { left: 100, top: 100 });
    await apply(page);
    await selectTool(page, "select");

    await page.keyboard.press("ControlOrMeta+f");
    const panel = page.getByTestId("pe-search-panel");
    await panel.getByTestId("pe-search-input").fill("Page");
    await expect(panel.getByTestId("pe-search-result")).toHaveCount(2);
    await expect(panel.getByTestId("pe-search-result-hidden")).toHaveCount(1);
    await expect(panel.getByTestId("pe-search-result").nth(1)).toBeDisabled();
    await panel.getByTestId("pe-search-next").click();
    await panel.getByTestId("pe-search-next").click();
    await expect(panel.getByTestId("pe-search-result").first()).toHaveAttribute(
      "data-active",
      "true",
    );
  });

  test("every handle and the crop rectangle are labelled", async ({ pdfEditorPage: page }) => {
    await openFixture(page, [{ words: words("One") }]);
    await useCrop(page);
    await setMargins(page, { top: 40 });
    await expect(page.getByTestId("pe-crop-rect")).toHaveAttribute("role", "group");
    await expect(page.getByTestId("pe-crop-rect")).toHaveAttribute("aria-label", "Crop area");
    const labels = await page
      .locator('[data-testid^="pe-crop-handle-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    expect(new Set(labels).size).toBe(8);
    expect(labels).toContain("Crop handle: top left corner");
    await expect(page.getByTestId("pe-properties-crop")).toContainText("beyond the original page");
  });

  test("crops with a finger drag on the phone @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch drags need CDP touch input");
    await openFixture(page, [{ words: words("Phone") }]);
    await selectTool(page, "crop");
    const map = await pageMapper(page);

    const from = map.at(80, 100);
    const to = map.at(480, 500);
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
    await expect(page.getByTestId("pe-crop-rect")).toHaveAttribute("data-draft", "true");

    await page.getByTestId("pe-mobile-properties").click();
    await page.getByTestId("pe-crop-apply").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pe-properties")).toBeHidden();

    const probed = probeDownloaded(await saveAndDownload(page));
    expectBox(probed.pages[0].cropbox, [80, 100, 480, 500], 5);
    expect(probed.pages[0].text).toContain("Phone inside");
  });
});
