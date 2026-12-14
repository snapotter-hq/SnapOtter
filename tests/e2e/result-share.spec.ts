import { expect, test, uploadTestImage, waitForProcessing } from "./helpers";

test.describe("shared result links", () => {
  test("creates a password link, opens it as a visitor, and downloads the file", async ({
    page,
    context,
  }) => {
    await page.goto("/image/resize");
    await uploadTestImage(page);
    await page.locator("#resize-width").fill("50");
    await page.getByRole("button", { name: "Resize" }).click();
    await waitForProcessing(page);
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });

    await page.getByTestId("share-result-button").click();
    const dialog = page.getByTestId("share-result-dialog");
    await expect(dialog).toBeVisible();
    await page.getByTestId("share-expiry").selectOption("1h");
    await page.getByTestId("share-password").fill("e2e-share-pass");
    await page.getByTestId("share-create").click();

    const linkInput = page.getByTestId("share-link");
    await expect(linkInput).toBeVisible({ timeout: 15_000 });
    const link = await linkInput.inputValue();
    expect(link).toContain("/s/");

    const visitor = await context.newPage();
    await visitor.goto(link);
    await expect(visitor.getByTestId("share-unlock-password")).toBeVisible();

    await visitor.getByTestId("share-unlock-password").fill("wrong-pass");
    await visitor.getByTestId("share-unlock").click();
    await expect(visitor.getByTestId("share-unlock-error")).toContainText("Wrong password");

    await visitor.getByTestId("share-unlock-password").fill("e2e-share-pass");
    await visitor.getByTestId("share-unlock").click();
    await expect(visitor.getByTestId("share-ready")).toBeVisible({ timeout: 15_000 });

    const downloadPromise = visitor.waitForEvent("download");
    await visitor.getByTestId("share-download").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBeTruthy();

    await visitor.close();
  });
});
