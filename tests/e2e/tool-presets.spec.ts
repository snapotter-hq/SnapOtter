import path from "node:path";
import { expect, test } from "./helpers";

function fixturePath(name: string): string {
  return path.join(process.cwd(), "tests", "fixtures", "image", "valid", name);
}

async function uploadFile(page: import("@playwright/test").Page, filePath: string) {
  const fileChooserPromise = page.waitForEvent("filechooser");
  const dropzone = page.locator("[class*='border-dashed']").first();
  await dropzone.click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles(filePath);
}

test.describe("Saved tool presets", () => {
  test("saves, loads, and deletes a preset on the tool page", async ({ loggedInPage: page }) => {
    const name = `E2E preset ${Date.now()}`;
    await page.goto("/image/compress");
    await uploadFile(page, fixturePath("test-200x150.png"));

    const bar = page.getByTestId("tool-presets-bar");
    await expect(bar).toBeVisible();
    await bar.getByText("Presets").click();

    // Save with a typed name; the item appears in the list.
    await page.getByTestId("tool-presets-name").fill(name);
    await page.getByTestId("tool-presets-save").click();

    const item = bar.getByTestId("tool-presets-item").filter({ hasText: name });
    await expect(item).toBeVisible();

    // Change the form, then load the preset and watch the form state follow.
    const quality = page.locator("#compress-quality");
    await quality.focus();
    await quality.press("ArrowLeft");
    await expect(quality).toHaveValue("74");

    await item.getByTestId("tool-presets-load").click();
    await expect(quality).toHaveValue("75");

    // Delete the preset so a rerun starts clean, after the confirm step.
    await item.getByTestId("tool-presets-delete").click();
    await page.getByTestId("tool-presets-delete-confirm").click();
    await expect(item).toHaveCount(0);
  });
});
