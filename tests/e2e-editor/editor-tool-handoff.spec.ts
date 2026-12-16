import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";

const FIXTURE_PNG = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "image",
  "valid",
  "test-200x150.png",
);

async function seedLibraryImage(page: Page, name: string): Promise<void> {
  const token = await page
    .evaluate(() => localStorage.getItem("snapotter-token"))
    .catch(() => null);
  const res = await page.request.post("/api/v1/files/upload", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    multipart: {
      file: { name, mimeType: "image/png", buffer: fs.readFileSync(FIXTURE_PNG) },
    },
  });
  expect(res.status(), await res.text()).toBe(201);
}

async function selectLibraryFile(page: Page, name: string): Promise<void> {
  await page.getByPlaceholder("Search files...").fill(name.replace(/\.png$/, ""));
  await page.getByText(name, { exact: true }).first().click();
}

function watchForPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function uploadFixtureToTool(page: Page, filePath = FIXTURE_PNG): Promise<void> {
  const uploadButton = page.getByRole("button", { name: /upload from computer/i }).first();
  await expect(uploadButton).toBeVisible({ timeout: 15_000 });
  const chooserPromise = page.waitForEvent("filechooser");
  await uploadButton.click();
  const chooser = await chooserPromise;
  await chooser.setFiles(filePath);
}

async function createCanvasDocument(page: Page): Promise<void> {
  await expect(page.getByTestId("editor-menu-bar")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "New Document" }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByTestId("status-dimensions")).toContainText("1920 x 1080 px");
}

async function drawDirtyBrushStroke(page: Page): Promise<void> {
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Editor canvas not found");
  await page.locator('[data-tool="brush"]').click();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.65, { steps: 6 });
  await page.mouse.up();
  await page.getByTestId("tab-history").click();
  await expect(page.getByText("Brush Stroke")).toBeVisible();
}

test.describe("Editor and tool handoffs", () => {
  test("tool result opens in /editor on desktop and suppresses stale autosave recovery", async ({
    editorPage: page,
  }) => {
    test.slow();
    const pageErrors = watchForPageErrors(page);

    await expect(page.getByTestId("editor-menu-bar")).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem(
        "snapotter-editor-autosave",
        JSON.stringify({
          version: 1,
          timestamp: Date.now() - 10_000,
          state: {
            canvasSize: { width: 640, height: 480 },
            objects: [],
          },
        }),
      );
    });

    await page.goto("/image/resize");
    await uploadFixtureToTool(page);
    await page.locator("#resize-width").fill("120");
    await page.getByRole("button", { name: /^resize$/i }).click();

    const openInEditorBtn = page.getByTestId("open-in-editor");
    await expect(openInEditorBtn).toBeVisible({ timeout: 20_000 });
    await openInEditorBtn.click();

    await expect(page).toHaveURL(/\/editor$/);
    await expect(page.getByTestId("status-dimensions")).toContainText("120 x 90 px");
    await expect(page.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
    await expect
      .poll(
        async () => await page.evaluate(() => localStorage.getItem("snapotter-editor-autosave")),
      )
      .toBeNull();
    expect(pageErrors).toEqual([]);
  });

  test("editor hands flattened canvas to a tool and guards replacing dirty canvas on return", async ({
    editorPage: page,
  }) => {
    test.slow();
    const pageErrors = watchForPageErrors(page);

    await createCanvasDocument(page);
    await drawDirtyBrushStroke(page);

    await page.getByTestId("menu-file").click();
    await page.getByTestId("menu-item-run-tool").hover();
    const compressItem = page.getByTestId("menu-item-run-tool-compress");
    await expect(compressItem).toBeVisible();
    await compressItem.click();

    await expect(page).toHaveURL(/\/image\/compress$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const submitBtn = page.getByTestId("compress-submit");
    await expect(submitBtn).toBeEnabled({ timeout: 15_000 });
    await submitBtn.click();

    const openInEditorBtn = page.getByTestId("open-in-editor");
    await expect(openInEditorBtn).toBeVisible({ timeout: 20_000 });

    // Unsaved editor guard: Cancel keeps the user on the tool result.
    await openInEditorBtn.click();
    const dialog = page.getByTestId("confirm-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/image\/compress$/);

    // Confirm replaces the dirty document cleanly in /editor.
    await openInEditorBtn.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Replace and open", exact: true }).click();

    await expect(page).toHaveURL(/\/editor$/);
    await expect(page.getByTestId("status-dimensions")).toContainText("1920 x 1080 px");
    expect(pageErrors).toEqual([]);
  });

  test("editor File > Run a tool on this converts an edited photo to WebP", async ({
    editorPage: page,
  }) => {
    test.slow();
    const pageErrors = watchForPageErrors(page);

    await expect(page.getByTestId("editor-menu-bar")).toBeVisible();
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByTestId("menu-file").click();
    await page.getByTestId("menu-item-open").click();
    const chooser = await chooserPromise;
    await chooser.setFiles(FIXTURE_PNG);
    await expect(page.getByTestId("status-dimensions")).toContainText("200 x 150 px");

    await drawDirtyBrushStroke(page);

    await page.getByTestId("menu-file").click();
    await page.getByTestId("menu-item-run-tool").hover();
    const convertItem = page.getByTestId("menu-item-run-tool-convert");
    await expect(convertItem).toBeVisible();
    await convertItem.click();

    await expect(page).toHaveURL(/\/image\/convert$/);
    await page.locator("#convert-target-format").selectOption("webp");
    await page.getByTestId("convert-submit").click();

    await expect(page.getByTestId("open-in-editor")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("[data-download-button]").first()).toContainText(/WEBP/i);
    expect(pageErrors).toEqual([]);
  });

  test.describe("File Library to Editor handoff", () => {
    test("opens a library image in /editor from File Details on desktop (#6308)", async ({
      editorPage: page,
    }) => {
      test.slow();
      const pageErrors = watchForPageErrors(page);
      const filename = `lib-open-${Date.now()}.png`;
      await seedLibraryImage(page, filename);

      await page.goto("/files");
      await selectLibraryFile(page, filename);
      const openInEditorBtn = page.getByTestId("open-in-editor");
      await expect(openInEditorBtn).toBeVisible({ timeout: 10_000 });
      await openInEditorBtn.click();

      await expect(page).toHaveURL(/\/editor$/);
      await expect(page.getByTestId("status-dimensions")).toContainText("200 x 150 px");
      await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    });

    test("asks before replacing unsaved editor edits when opening a library image (#6308)", async ({
      editorPage: page,
    }) => {
      test.slow();
      const pageErrors = watchForPageErrors(page);
      const filename = `lib-dirty-${Date.now()}.png`;
      await seedLibraryImage(page, filename);

      await createCanvasDocument(page);
      await drawDirtyBrushStroke(page);

      // Leave /editor in-app so the dirty document survives in the editor store.
      await page.getByRole("button", { name: "Back to SnapOtter" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /leave anyway/i })
        .click();
      await expect(page).toHaveURL(/\/$/);
      await page.getByRole("banner").getByRole("link", { name: "Files", exact: true }).click();
      await expect(page).toHaveURL(/\/files$/);

      await selectLibraryFile(page, filename);
      await page.getByTestId("open-in-editor").click();

      const dialog = page.getByTestId("confirm-dialog");
      await expect(dialog).toBeVisible();
      await expect(page).toHaveURL(/\/editor$/);
      await dialog.getByRole("button", { name: /^cancel$/i }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("status-dimensions")).toContainText("1920 x 1080 px");

      // Confirming replaces the dirty document with the library image.
      await page.getByRole("button", { name: "Back to SnapOtter" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /leave anyway/i })
        .click();
      await expect(page).toHaveURL(/\/$/);
      await page.getByRole("banner").getByRole("link", { name: "Files", exact: true }).click();
      await expect(page).toHaveURL(/\/files$/);
      await selectLibraryFile(page, filename);
      await page.getByTestId("open-in-editor").click();

      const replaceDialog = page.getByTestId("confirm-dialog");
      await expect(replaceDialog).toBeVisible();
      await replaceDialog.getByRole("button", { name: /replace and open/i }).click();
      await expect(replaceDialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/editor$/);
      await expect(page.getByTestId("status-dimensions")).toContainText("200 x 150 px");
      expect(pageErrors).toEqual([]);
    });
  });

  test.describe("Mobile viewport hiding", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("hides Open in Editor on mobile result review panel", async ({ page }) => {
      test.slow();

      await page.goto("/login");
      await page.getByLabel("Username").fill("admin");
      await page.getByLabel("Password").fill("admin");
      await page.getByRole("button", { name: /login/i }).click();
      await page.waitForURL("/", { timeout: 15_000 });

      await page.goto("/image/resize");
      await uploadFixtureToTool(page);

      const peekBar = page.getByRole("button", { name: "Process", exact: true });
      await expect(peekBar).toBeVisible();
      await peekBar.click();

      await page.locator("#resize-width").fill("80");
      await page
        .getByRole("button", { name: /^resize$/i })
        .last()
        .click();

      await expect(page.getByTestId("resize-download")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("open-in-editor")).toHaveCount(0);
    });

    test("hides Open in Editor in mobile File Library details (#6308)", async ({ page }) => {
      test.slow();

      await page.goto("/login");
      await page.getByLabel("Username").fill("admin");
      await page.getByLabel("Password").fill("admin");
      await page.getByRole("button", { name: /login/i }).click();
      await page.waitForURL("/", { timeout: 15_000 });

      const filename = `lib-mobile-${Date.now()}.png`;
      await seedLibraryImage(page, filename);
      await page.goto("/files");
      await selectLibraryFile(page, filename);

      const sheet = page.getByRole("dialog", { name: "File Details" });
      await expect(sheet).toBeVisible({ timeout: 10_000 });
      await expect(sheet.getByRole("button", { name: "Open File" })).toBeVisible();
      await expect(page.getByTestId("open-in-editor")).toHaveCount(0);
    });
  });
});
