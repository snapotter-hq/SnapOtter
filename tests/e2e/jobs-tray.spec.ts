import { expect, test, uploadTestImage, waitForProcessing } from "./helpers";

// The tray's point is that a result outlives the page that started it. This
// test finishes a run, leaves the tool page by a document navigation (an
// in-app one would meet the navigation guard, #1119), and downloads the same
// file from the top-nav tray.
test.describe("jobs tray", () => {
  test("a finished run is downloadable from the tray after leaving its page", async ({ page }) => {
    await page.goto("/image/resize");
    await uploadTestImage(page);
    await page.locator("#resize-width").fill("50");
    await page.getByRole("button", { name: "Resize" }).click();
    await waitForProcessing(page);
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });

    await page.goto("/");

    const trayButton = page.getByTestId("jobs-tray-button");
    await expect(trayButton).toBeVisible();
    await trayButton.click();

    const row = page.getByTestId("jobs-tray-row").first();
    await expect(row).toContainText("Resize Image");
    const download = row.getByTestId("jobs-tray-download");
    await expect(download).toBeVisible();
    expect(await download.getAttribute("href")).toContain("/api/v1/download/");

    const downloadPromise = page.waitForEvent("download");
    await download.click();
    const file = await downloadPromise;
    expect(file.suggestedFilename()).toBeTruthy();
  });
});
