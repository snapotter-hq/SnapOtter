import path from "node:path";
import {
  buildFixturePdf,
  expect,
  openPdf,
  pageLocator,
  test,
  textAlignment,
  waitForPageRendered,
} from "./helpers";

// Page 1 carries /Rotate 90, page 2 none; each holds one word and nothing else.
function rotatedFixture(dir: string): string {
  return buildFixturePdf(path.join(dir, "rotated.pdf"), [
    {
      width: 612,
      height: 792,
      rotation: 90,
      words: [{ text: "SIDEWAYS", x: 90, y: 160, size: 40 }],
    },
    { width: 612, height: 792, words: [{ text: "UPRIGHT", x: 90, y: 160, size: 40 }] },
  ]);
}

async function expectAligned(page: import("@playwright/test").Page, n: number, word: string) {
  await expect
    .poll(async () => {
      const { coverage, areaRatio } = await textAlignment(page, n, word);
      return coverage > 0.85 && areaRatio < 3.5;
    })
    .toBe(true);
}

test.describe("text layer alignment", () => {
  test("text runs sit on their ink for a /Rotate 90 page and every view rotation", async ({
    pdfEditorPage: page,
  }, info) => {
    await openPdf(page, rotatedFixture(info.outputDir));
    await waitForPageRendered(page, 1);
    await waitForPageRendered(page, 2);
    await expectAligned(page, 1, "SIDEWAYS");
    await expectAligned(page, 2, "UPRIGHT");

    for (const turn of [90, 180, 270]) {
      await page.getByTestId("pe-view-rotate").click();
      await expect(pageLocator(page, 1).locator(".textLayer")).toHaveAttribute(
        "data-main-rotation",
        String((90 + turn) % 360),
      );
      await waitForPageRendered(page, 1);
      await expectAligned(page, 1, "SIDEWAYS");
      await expectAligned(page, 2, "UPRIGHT");
    }
  });

  test("the text layer follows a zoom in the same frame, before the canvas re-renders", async ({
    pdfEditorPage: page,
  }, info) => {
    await openPdf(page, rotatedFixture(info.outputDir));
    await waitForPageRendered(page, 2);
    await page.getByTestId("pe-pages-thumb-2").click();
    await expectAligned(page, 2, "UPRIGHT");

    const result = await pageLocator(page, 2).evaluate(async (root) => {
      const span = [...root.querySelectorAll(".textLayer span")].find((s) =>
        (s.textContent ?? "").includes("UPRIGHT"),
      ) as HTMLElement;
      const canvas = root.querySelector("canvas") as HTMLCanvasElement;
      const relative = () => {
        const p = root.getBoundingClientRect();
        const s = span.getBoundingClientRect();
        return {
          left: (s.left - p.left) / p.width,
          top: (s.top - p.top) / p.height,
          width: s.width / p.width,
        };
      };
      const before = relative();
      const backing = canvas.width;
      (document.querySelector('[data-testid="pe-zoom-in"]') as HTMLButtonElement).click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        before,
        after: relative(),
        rerendered: root.querySelector("canvas") !== canvas || canvas.width !== backing,
      };
    });

    expect(result.rerendered).toBe(false);
    expect(result.after.left).toBeCloseTo(result.before.left, 2);
    expect(result.after.top).toBeCloseTo(result.before.top, 2);
    expect(result.after.width).toBeCloseTo(result.before.width, 2);
  });
});
