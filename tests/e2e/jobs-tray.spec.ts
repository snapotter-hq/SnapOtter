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
    const downloadHref = await page.getByTestId("resize-download").getAttribute("href");
    const jobId = downloadHref?.match(/\/api\/v1\/download\/([^/]+)\//)?.[1];
    expect(jobId).toBeTruthy();

    await page.goto("/");

    const trayButton = page.getByTestId("jobs-tray-button");
    await expect(trayButton).toBeVisible();
    await trayButton.click();

    const download = page.locator(`[data-testid="jobs-tray-download"][href*="/${jobId}/"]`).first();
    await expect(download).toBeVisible();
    expect(await download.getAttribute("href")).toContain(`/api/v1/download/${jobId}/`);

    const downloadPromise = page.waitForEvent("download");
    await download.click();
    const file = await downloadPromise;
    expect(file.suggestedFilename()).toBeTruthy();
  });

  test("clicking an operation in the tray reopens the tool with its result and settings", async ({
    page,
  }) => {
    await page.goto("/image/resize");
    await uploadTestImage(page);
    await page.locator("#resize-width").fill("42");
    await page.getByRole("button", { name: "Resize" }).click();
    await waitForProcessing(page);
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });
    const downloadHref = await page.getByTestId("resize-download").getAttribute("href");
    const jobId = downloadHref?.match(/\/api\/v1\/download\/([^/]+)\//)?.[1];
    expect(jobId).toBeTruthy();

    await page.goto("/");

    await page.getByTestId("jobs-tray-button").click();
    const openLink = page.locator(`[data-testid="jobs-tray-open"][href*="jobId=${jobId}"]`).first();
    await expect(openLink).toContainText("Resize Image");
    await openLink.click();

    await expect(page).toHaveURL(/\/image\/resize$/);
    await expect(page.locator("#resize-width")).toHaveValue("42", { timeout: 15_000 });
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });

    // Continue the workflow as if the user never left: adjust settings and rerun.
    await page.getByRole("button", { name: "Adjust settings" }).click();
    await page.locator("#resize-width").fill("36");
    await page.getByRole("button", { name: "Resize" }).click();
    await waitForProcessing(page);
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });
  });
});
