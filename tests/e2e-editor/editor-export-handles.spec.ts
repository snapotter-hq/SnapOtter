import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { createNewDocument, expect, test } from "./helpers";

// The Transformer draws in #E07832. On a white document those pixels blend
// toward white at fractional coordinates, so match the family rather than one
// exact RGB value: black text and the white page never get close.
function isHandleOrange(r: number, g: number, b: number): boolean {
  return r > 200 && g < 210 && b < 180 && r - g > 30 && g - b > 20;
}

async function countHandlePixels(page: Page, source: "canvas" | "png", data?: string) {
  return page.evaluate(
    async ({ kind, payload }) => {
      let width = 0;
      let height = 0;
      let pixels: Uint8ClampedArray;
      if (kind === "canvas") {
        const el = document.querySelector("canvas");
        const ctx = el?.getContext("2d");
        if (!el || !ctx) return -1;
        width = el.width;
        height = el.height;
        pixels = ctx.getImageData(0, 0, width, height).data;
      } else {
        const img = new Image();
        img.src = `data:image/png;base64,${payload}`;
        await img.decode();
        const probe = document.createElement("canvas");
        probe.width = img.naturalWidth;
        probe.height = img.naturalHeight;
        const ctx = probe.getContext("2d");
        if (!ctx) return -1;
        ctx.drawImage(img, 0, 0);
        width = probe.width;
        height = probe.height;
        pixels = ctx.getImageData(0, 0, width, height).data;
      }
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 0 && isHandleOrange(pixels[i], pixels[i + 1], pixels[i + 2])) {
          count += 1;
        }
      }
      return count;
    },
    { kind: source, payload: data ?? "" },
  );
}

test.describe("Editor export with a selection", () => {
  test.beforeEach(async ({ editorPage: page }) => {
    await createNewDocument(page);
  });

  test("leaves the selection handles out of the exported file", async ({ editorPage: page }) => {
    const canvas = page.locator("canvas").first();
    const box = await canvas.boundingBox();
    if (!box) throw new Error("editor stage has no box");

    // Point text is black on the white document, so it adds no orange.
    await page.keyboard.press("t");
    await page.mouse.click(box.x + 300, box.y + 300);
    const editor = page.locator("textarea");
    await expect(editor).toBeVisible();
    await page.keyboard.type("HANDLES");
    await page.keyboard.press("Enter");
    await expect(editor).toHaveCount(0);

    await page.keyboard.press("v");
    await page.mouse.click(box.x + 305, box.y + 305);

    // The live canvas must show the transformer, or this test proves nothing.
    await expect.poll(() => countHandlePixels(page, "canvas")).toBeGreaterThan(0);

    await page.keyboard.press("Control+Shift+s");
    await expect(page.getByText("Export Image")).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const file = await (await download).path();
    expect(file).toBeTruthy();

    const png = readFileSync(file as string).toString("base64");
    expect(await countHandlePixels(page, "png", png)).toBe(0);
  });
});
