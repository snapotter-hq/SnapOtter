import {
  ENCRYPTED_PASSWORD,
  ENCRYPTED_PDF,
  expect,
  pageLocator,
  test,
  waitForPageRendered,
} from "./helpers";

test.describe("password-protected PDFs", () => {
  test("asks for the password, re-prompts on a wrong one, opens with the right one", async ({
    pdfEditorPage: page,
  }) => {
    await page.getByTestId("pe-open-input").setInputFiles(ENCRYPTED_PDF);
    const dialog = page.getByTestId("pe-password-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("encrypted.pdf");
    await expect(page.getByTestId("pe-password-error")).toHaveCount(0);
    await expect(page.getByTestId("pe-password-submit")).toBeDisabled();

    await page.getByTestId("pe-password-input").fill("not-the-password");
    await page.getByTestId("pe-password-submit").click();
    await expect(page.getByTestId("pe-password-error")).toBeVisible();
    await expect(page.getByTestId("pe-password-input")).toBeFocused();

    await page.getByTestId("pe-password-input").fill(ENCRYPTED_PASSWORD);
    await page.getByTestId("pe-password-input").press("Enter");
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await waitForPageRendered(page, 1);
    // pdf.js reads the session's decrypted copy, so the text layer has the real text.
    await expect(pageLocator(page, 1).locator(".textLayer")).toContainText("Page 1");
    await expect(page.getByTestId("pe-properties-document")).toContainText("3");
  });

  test("cancelling the prompt returns to the welcome screen", async ({ pdfEditorPage: page }) => {
    await page.getByTestId("pe-open-input").setInputFiles(ENCRYPTED_PDF);
    await expect(page.getByTestId("pe-password-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pe-password-dialog")).toHaveCount(0);
    await expect(page.getByTestId("pe-welcome-open")).toBeVisible();
  });

  test("unlocks on a phone @mobile", async ({ pdfEditorPage: page }) => {
    await page.getByTestId("pe-open-input").setInputFiles(ENCRYPTED_PDF);
    await page.getByTestId("pe-password-input").fill(ENCRYPTED_PASSWORD);
    await page.getByTestId("pe-password-submit").click();
    await expect(page.getByTestId("pe-shell")).toHaveAttribute("data-layout", "mobile");
    await waitForPageRendered(page, 1);
  });
});
