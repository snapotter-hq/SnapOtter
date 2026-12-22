import {
  basePage,
  draftDoc,
  expect,
  MULTIPAGE_PDF,
  openPdf,
  seedDraft,
  test,
  waitForPageRendered,
} from "./helpers";

/** Open the fixture with unsaved changes: restore a seeded draft (no editing tool exists yet). */
async function openDirty(page: import("@playwright/test").Page) {
  await seedDraft(page, {
    pdfPath: MULTIPAGE_PDF,
    doc: draftDoc([basePage(0, 90), ...[1, 2, 3, 4, 5].map((i) => basePage(i))]),
  });
  await openPdf(page, MULTIPAGE_PDF);
  await page.getByTestId("pe-draft-restore").click();
  await expect(page.getByTestId("pe-topbar-undo")).toBeEnabled();
}

test.describe("unsaved work guard", () => {
  test("asks before leaving with unsaved changes", async ({ pdfEditorPage: page }) => {
    await openDirty(page);

    await page.getByTestId("pe-topbar-back").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("You have unsaved edits");
    await dialog.getByRole("button", { name: "Stay here" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/pdf-editor$/);
    await expect(page.getByTestId("pe-shell")).toBeVisible();

    await page.getByTestId("pe-topbar-back").click();
    await page.getByRole("dialog").getByRole("button", { name: "Leave anyway" }).click();
    await expect(page).not.toHaveURL(/\/pdf-editor$/);
  });

  test("leaves without asking when nothing is unsaved", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);

    await page.getByTestId("pe-topbar-back").click();

    await expect(page).not.toHaveURL(/\/pdf-editor$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("closing the document with unsaved changes asks first", async ({ pdfEditorPage: page }) => {
    await openDirty(page);

    await page.getByTestId("pe-topbar-close").click();
    await expect(page.getByRole("dialog")).toContainText("Close this PDF?");
    await page.getByRole("button", { name: "Close without saving" }).click();

    await expect(page.getByTestId("pe-welcome")).toBeVisible();
  });

  test("the browser asks before unloading unsaved changes", async ({ pdfEditorPage: page }) => {
    await openDirty(page);

    const prompted = page.waitForEvent("dialog");
    void page.close({ runBeforeUnload: true });
    const dialog = await prompted;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.accept();
  });

  test("asks before leaving on the phone @mobile", async ({ pdfEditorPage: page }) => {
    await openDirty(page);

    await page.getByTestId("pe-topbar-back").click();
    await expect(page.getByRole("dialog")).toContainText("You have unsaved edits");
  });
});
