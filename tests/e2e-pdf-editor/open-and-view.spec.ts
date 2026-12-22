import {
  expect,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  scrollViewportTo,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

async function pageWidth(page: import("@playwright/test").Page, n: number): Promise<number> {
  const box = await pageLocator(page, n).boundingBox();
  if (!box) throw new Error(`page ${n} has no box`);
  return box.width;
}

test.describe("open and view", () => {
  test("opens a PDF and renders its first page with selectable text", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await expect(page.getByTestId("pe-topbar-filename")).toHaveText("multipage-6.pdf");
    await waitForPageRendered(page, 1);
    await expect(pageLocator(page, 1).locator(".textLayer")).toContainText("Page 1");
    await expect(page.getByTestId("pe-status-page-input")).toHaveValue("1");
    await expect(page.getByTestId("pe-status-page")).toContainText("6");
    await expect(page.getByTestId("pe-panel-pages").locator("li")).toHaveCount(6);

    // The overlay covers the displayed page exactly.
    const pageBox = await pageLocator(page, 1).boundingBox();
    const overlayBox = await pageLocator(page, 1).getByTestId("pe-page-overlay").boundingBox();
    expect(overlayBox?.width).toBeCloseTo(pageBox?.width ?? 0, 0);
    expect(overlayBox?.height).toBeCloseTo(pageBox?.height ?? 0, 0);
  });

  test("renders only the pages near the viewport", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    // Six full-width Letter pages: the last is far outside the render window.
    await expect(pageLocator(page, 6).getByTestId("pe-page-canvas")).toHaveCount(0);
    await page.keyboard.press("End");
    await waitForPageRendered(page, 6);
    await expect(pageLocator(page, 1).getByTestId("pe-page-canvas")).toHaveCount(0);
  });

  test("zoom buttons, the zoom menu and ctrl+wheel resize the pages", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const zoomValue = page.getByTestId("pe-zoom-value");

    await page.getByTestId("pe-zoom-value").click();
    await page.getByTestId("pe-zoom-actual").click();
    await expect(zoomValue).toHaveText(/^100%/);
    const actual = await pageWidth(page, 1);
    // Letter at 100% is 8.5 CSS inches.
    expect(actual).toBeCloseTo(816, 0);

    await page.getByTestId("pe-zoom-in").click();
    await expect(zoomValue).toHaveText(/^110%/);
    await expect.poll(() => pageWidth(page, 1)).toBeCloseTo(816 * 1.1, 0);

    await page.getByTestId("pe-zoom-out").click();
    await page.getByTestId("pe-zoom-out").click();
    await expect(zoomValue).toHaveText(/^90%/);
    await expect.poll(() => pageWidth(page, 1)).toBeCloseTo(816 * 0.9, 0);

    // The re-render settles into a canvas whose backing store matches the new size.
    await expect
      .poll(() =>
        pageLocator(page, 1)
          .getByTestId("pe-page-canvas")
          .evaluate(
            (c: HTMLCanvasElement) =>
              c.width / (c.getBoundingClientRect().width * devicePixelRatio),
          ),
      )
      .toBeCloseTo(1, 1);

    await page.getByTestId("pe-zoom-value").click();
    await page.getByTestId("pe-zoom-fit-page").click();
    const viewport = await page.getByTestId("pe-viewport").boundingBox();
    const box = await pageLocator(page, 1).boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual((viewport?.height ?? 0) - 40);

    const before = await pageWidth(page, 1);
    const center = {
      x: (viewport?.x ?? 0) + (viewport?.width ?? 0) / 2,
      y: (viewport?.y ?? 0) + (viewport?.height ?? 0) / 2,
    };
    await page.mouse.move(center.x, center.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await expect.poll(() => pageWidth(page, 1)).toBeGreaterThan(before * 1.2);
  });

  test("keeps the point under the cursor still while wheel-zooming", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const target = await pageLocator(page, 1).boundingBox();
    if (!target) throw new Error("no page box");
    // A point a third of the way into page 1.
    const point = { x: target.x + target.width / 3, y: target.y + target.height / 3 };
    const fraction = async () => {
      const box = await pageLocator(page, 1).boundingBox();
      if (!box) throw new Error("no page box");
      return { fx: (point.x - box.x) / box.width, fy: (point.y - box.y) / box.height };
    };
    const start = await fraction();
    await page.mouse.move(point.x, point.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -150);
    await page.keyboard.up("Control");
    await expect
      .poll(async () => (await pageLocator(page, 1).boundingBox())?.width ?? 0)
      .toBeGreaterThan(target.width * 1.1);
    const end = await fraction();
    expect(end.fx).toBeCloseTo(start.fx, 2);
    expect(end.fy).toBeCloseTo(start.fy, 2);
  });

  test("scrolling and the keyboard move the current page", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const pageInput = page.getByTestId("pe-status-page-input");

    const fourth = await pageLocator(page, 4).evaluate((el) => (el as HTMLElement).offsetTop);
    await scrollViewportTo(page, fourth);
    await expect(pageInput).toHaveValue("4");
    await expect(page.getByTestId("pe-pages-thumb-4")).toHaveAttribute("data-current", "true");
    await waitForPageRendered(page, 4);

    await page.getByTestId("pe-viewport").focus();
    await page.keyboard.press("PageDown");
    await expect(pageInput).toHaveValue("5");
    await page.keyboard.press("Home");
    await expect(pageInput).toHaveValue("1");

    await pageInput.fill("3");
    await pageInput.press("Enter");
    await expect(pageInput).toHaveValue("3");
    await waitForPageRendered(page, 3);

    await page.getByTestId("pe-pages-thumb-6").click();
    await expect(pageInput).toHaveValue("6");
  });

  test("rotating the view turns every page", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const before = await pageLocator(page, 1).boundingBox();
    await page.getByTestId("pe-view-rotate").click();
    await expect
      .poll(async () => {
        const box = await pageLocator(page, 1).boundingBox();
        return box ? box.width / box.height : 0;
      })
      .toBeCloseTo((before?.height ?? 1) / (before?.width ?? 1), 2);
  });

  test("tools, panels and close", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await selectTool(page, "highlight");
    await expect(page.locator('[data-tool="select"]')).toHaveAttribute("data-active", "false");

    await page.getByTestId("pe-panel-tab-outline").click();
    await expect(page.getByTestId("pe-panel-outline")).toBeVisible();
    await page.getByTestId("pe-panel-close").click();
    await expect(page.getByTestId("pe-left-panel")).toHaveCount(0);
    await page.getByTestId("pe-topbar-panel-toggle").click();
    await expect(page.getByTestId("pe-panel-pages")).toBeVisible();

    const deleted = page.waitForRequest(
      (req) => req.method() === "DELETE" && /\/edit-pdf\/session\//.test(req.url()),
    );
    await page.getByTestId("pe-topbar-close").click();
    await deleted;
    await expect(page.getByTestId("pe-welcome")).toBeVisible();
  });

  test("the nav item and the tool card both land in the editor", async ({
    pdfEditorPage: page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("link", { name: /PDF Editor/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/pdf-editor$/);
    await expect(page.getByTestId("pe-welcome")).toBeVisible();

    await page.goto("/pdf/edit-pdf");
    await expect(page).toHaveURL(/\/pdf-editor$/);
    await expect(page.getByTestId("pe-welcome")).toBeVisible();
  });

  test("opens and views on a phone @mobile", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await expect(page.getByTestId("pe-shell")).toHaveAttribute("data-layout", "mobile");
    await waitForPageRendered(page, 1);
    await expect(page.getByTestId("pe-mobile-page-indicator")).toHaveText("1 / 6");

    // Pages fit the phone's width.
    const viewport = await page.getByTestId("pe-viewport").boundingBox();
    const box = await pageLocator(page, 1).boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(viewport?.width ?? 0);
    expect(box?.width ?? 0).toBeGreaterThan((viewport?.width ?? 0) * 0.85);

    await page.getByTestId("pe-mobile-tools").click();
    const sheet = page.getByTestId("pe-tool-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("[data-tool]")).toHaveCount(21);
    await sheet.locator('[data-tool="ink"]').click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("pe-mobile-tools")).toContainText("Freehand");

    await page.getByTestId("pe-mobile-pages").click();
    await expect(page.getByTestId("pe-panel-pages")).toBeVisible();
    await page.getByTestId("pe-pages-thumb-3").click();
    await expect(page.getByTestId("pe-panel-pages")).toBeHidden();
    await expect(page.getByTestId("pe-mobile-page-indicator")).toHaveText("3 / 6");
    await waitForPageRendered(page, 3);
  });
});
