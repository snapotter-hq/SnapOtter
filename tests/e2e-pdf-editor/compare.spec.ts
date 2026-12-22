import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  ENCRYPTED_PASSWORD,
  ENCRYPTED_PDF,
  expect,
  type FixturePage,
  openPdf,
  test,
  waitForPageRendered,
} from "./helpers";

function textPage(line: string, extra: string): FixturePage {
  return {
    words: [
      { text: line, x: 72, y: 120, size: 24 },
      { text: extra, x: 72, y: 200, size: 18 },
    ],
  };
}

/** Two documents that differ by one word on page 1 and agree on page 2. */
function buildPair(name: string) {
  const second = textPage("Second page stays the same", "Nothing moves here");
  const original = buildFixturePdf(test.info().outputPath(`${name}-a.pdf`), [
    textPage("The quick brown fox jumps", "Common footer words"),
    second,
  ]);
  const changed = buildFixturePdf(test.info().outputPath(`${name}-b.pdf`), [
    textPage("The slow brown fox jumps", "Common footer words"),
    second,
  ]);
  return { original, changed };
}

async function startCompare(page: Page, original: string, changed: string) {
  await openPdf(page, original);
  await waitForPageRendered(page, 1);
  await page.getByTestId("pe-compare-open").click();
  await expect(page.getByTestId("pe-compare")).toBeVisible();
  await page.getByTestId("pe-compare-input").setInputFiles(changed);
  await expect(page.getByTestId("pe-compare-scroller")).toBeVisible();
}

test.describe("compare", () => {
  test("lists a changed word, marks the changed page and shows the difference overlay", async ({
    pdfEditorPage: page,
  }) => {
    const { original, changed } = buildPair("one-word");
    // The second PDF never leaves the browser: no request body carries it.
    const leaked: string[] = [];
    page.on("request", (req) => {
      if (req.postDataBuffer()?.includes("one-word-b.pdf")) leaked.push(req.url());
    });
    await startCompare(page, original, changed);

    // Until Differences is on only the text is compared: page 2 has no text
    // changes but is not called identical before the pixel pass has run.
    await expect(page.getByTestId("pe-compare-summary")).toContainText("1 of 2");
    await expect(page.getByTestId("pe-compare-changed-1")).toBeVisible();
    await expect(page.getByTestId("pe-compare-text-same-2")).toBeVisible();
    await expect(page.getByTestId("pe-compare-same-2")).toHaveCount(0);
    await expect(page.getByTestId("pe-compare-changed-2")).toHaveCount(0);
    await expect(page.getByRole("img", { name: "Page 1, original" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Page 1, compared" })).toBeVisible();

    const hunks = page.getByTestId("pe-compare-list").locator("li");
    await expect(hunks).toHaveCount(1);
    await expect(page.getByTestId("pe-compare-hunk-deleted")).toHaveText("quick");
    await expect(page.getByTestId("pe-compare-hunk-inserted")).toHaveText("slow");

    // The overlay is absent until Differences is on, then red where the word changed.
    const overlay = page.getByTestId("pe-compare-b-1").getByTestId("pe-compare-overlay");
    await expect(overlay).toBeHidden();
    await page.getByTestId("pe-compare-diff-toggle").click();
    await expect(page.getByTestId("pe-compare-diff-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId("pe-compare-same-2")).toBeVisible();
    await expect(page.getByTestId("pe-compare-summary")).toContainText("1 of 2");
    await expect
      .poll(() =>
        overlay.evaluate((canvas: HTMLCanvasElement) => {
          const ctx = canvas.getContext("2d");
          if (!ctx || canvas.width === 0) return 0;
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          let red = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] > 150) red++;
          return red;
        }),
      )
      .toBeGreaterThan(20);
    // Identical page 2 has no marks.
    const clean = page.getByTestId("pe-compare-b-2").getByTestId("pe-compare-overlay");
    await page.getByTestId("pe-compare-row-2").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("pe-compare-b-2")).toHaveAttribute("data-rendered", "true");
    await expect
      .poll(() =>
        clean.evaluate((canvas: HTMLCanvasElement) => {
          const ctx = canvas.getContext("2d");
          if (!ctx || canvas.width === 0) return -1;
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          return data.some((v, i) => i % 4 === 3 && v > 0) ? 1 : 0;
        }),
      )
      .toBe(0);
    expect(leaked).toEqual([]);
  });

  test("clicking a change jumps to it and highlights both panes", async ({
    pdfEditorPage: page,
  }) => {
    const { original, changed } = buildPair("jump");
    await startCompare(page, original, changed);
    await page.getByTestId("pe-compare-hunk-0").click();
    await expect(page.getByTestId("pe-compare-hunk-0")).toHaveAttribute("aria-current", "true");
    const left = page.getByTestId("pe-compare-a-1").locator('[data-tone="delete"]');
    const right = page.getByTestId("pe-compare-b-1").locator('[data-tone="insert"]');
    await expect(left).toHaveCount(1);
    await expect(right).toHaveCount(1);
    // The mark sits over the word: left edge at the text origin, roughly.
    const pageBox = await page.getByTestId("pe-compare-a-1").boundingBox();
    const mark = await left.boundingBox();
    expect(mark && pageBox && mark.x > pageBox.x && mark.y > pageBox.y).toBe(true);
  });

  test("exiting returns to editing with the document intact", async ({ pdfEditorPage: page }) => {
    const { original, changed } = buildPair("exit");
    await startCompare(page, original, changed);
    // Focus is inside the dialog and Tab keeps it there.
    const dialog = page.getByTestId("pe-compare");
    const focusInside = () =>
      dialog.evaluate((el) => el.contains(document.activeElement) && el !== document.activeElement);
    await expect.poll(focusInside).toBe(true);
    for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
    expect(await focusInside()).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // Focus goes back to the button that opened compare.
    await expect(page.getByTestId("pe-compare-open")).toBeFocused();
    await page.getByTestId("pe-compare-open").click();
    await page.getByTestId("pe-compare-input").setInputFiles(changed);
    await page.getByTestId("pe-compare-close").click();
    await expect(page.getByTestId("pe-compare")).toHaveCount(0);
    await expect(page.getByTestId("pe-topbar-filename")).toHaveText("exit-a.pdf");
    await expect(page.getByTestId("pe-page-1").locator('[data-rendered="true"]')).toBeAttached();
  });

  test("notes a page count mismatch and counts the extra page as changed", async ({
    pdfEditorPage: page,
  }) => {
    const one = buildFixturePdf(test.info().outputPath("short.pdf"), [
      textPage("Only page", "Alone"),
    ]);
    const two = buildFixturePdf(test.info().outputPath("long.pdf"), [
      textPage("Only page", "Alone"),
      textPage("Extra page", "Added"),
    ]);
    await startCompare(page, one, two);
    await expect(page.getByTestId("pe-compare-count-note")).toContainText("1 and 2");
    await expect(page.getByTestId("pe-compare-changed-2")).toBeVisible();
    await expect(page.getByTestId("pe-compare-text-same-1")).toBeVisible();
  });

  test("asks for the password of an encrypted second PDF", async ({ pdfEditorPage: page }) => {
    const { original } = buildPair("password");
    await openPdf(page, original);
    await page.getByTestId("pe-compare-open").click();
    await page.getByTestId("pe-compare-input").setInputFiles(ENCRYPTED_PDF);
    await expect(page.getByTestId("pe-password-dialog")).toBeVisible();
    await page.getByTestId("pe-password-input").fill("wrong");
    await page.getByTestId("pe-password-submit").click();
    await expect(page.getByTestId("pe-password-error")).toBeVisible();
    await page.getByTestId("pe-password-input").fill(ENCRYPTED_PASSWORD);
    await page.getByTestId("pe-password-submit").click();
    await expect(page.getByTestId("pe-compare-scroller")).toBeVisible();
    await expect(page.getByTestId("pe-compare-count-note")).toBeVisible();
  });

  test("compares on a phone @mobile", async ({ pdfEditorPage: page }) => {
    const { original, changed } = buildPair("mobile");
    await openPdf(page, original);
    await waitForPageRendered(page, 1);
    await page.getByTestId("pe-compare-open").click();
    await page.getByTestId("pe-compare-input").setInputFiles(changed);
    await expect(page.getByTestId("pe-compare-scroller")).toBeVisible();
    await expect(page.getByTestId("pe-compare-changed-1")).toBeVisible();

    await page.getByTestId("pe-compare-list-toggle").click();
    await expect(page.getByTestId("pe-compare-hunk-deleted")).toHaveText("quick");
    await page.getByTestId("pe-compare-side-a").click();
    await expect(page.getByTestId("pe-compare-a-1")).toBeVisible();
    await expect(page.getByTestId("pe-compare-b-1")).toHaveCount(0);
    await page.getByTestId("pe-compare-side-b").click();
    await page.getByTestId("pe-compare-diff-toggle").click();
    await expect(
      page.getByTestId("pe-compare-b-1").getByTestId("pe-compare-overlay"),
    ).toBeVisible();

    await page.getByTestId("pe-compare-close").click();
    await expect(page.getByTestId("pe-compare")).toHaveCount(0);
  });
});
