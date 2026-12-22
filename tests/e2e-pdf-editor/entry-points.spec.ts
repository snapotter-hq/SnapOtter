import { readFileSync } from "node:fs";
import { expect, MULTIPAGE_PDF, test, waitForPageRendered } from "./helpers";

interface LibraryFile {
  id: string;
  originalName: string;
  version: number;
  parentId: string | null;
}

type PwPage = import("@playwright/test").Page;

async function authHeader(page: PwPage) {
  const token = await page.evaluate(() => localStorage.getItem("snapotter-token") ?? "");
  return { authorization: `Bearer ${token}` };
}

async function libraryFiles(page: PwPage): Promise<LibraryFile[]> {
  const res = await page.request.get("/api/v1/files?limit=200", {
    headers: await authHeader(page),
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { files: LibraryFile[] }).files;
}

async function uploadToLibrary(page: PwPage, name: string): Promise<LibraryFile> {
  const upload = await page.request.post("/api/v1/files/upload", {
    headers: await authHeader(page),
    multipart: {
      file: { name, mimeType: "application/pdf", buffer: readFileSync(MULTIPAGE_PDF) },
    },
  });
  expect(upload.status()).toBe(201);
  return ((await upload.json()) as { files: LibraryFile[] }).files[0];
}

async function saveToLibrary(page: PwPage) {
  await page.getByTestId("pe-save-menu-toggle").click();
  await page.getByTestId("pe-save-library").click();
  await expect(page.getByText("Saved to your library")).toBeVisible();
}

test.describe("entry points", () => {
  test("Open in PDF editor from the Files library, then Save to library adds a version", async ({
    pdfEditorPage: page,
  }) => {
    const name = `entry-files-${Date.now()}.pdf`;
    const source = await uploadToLibrary(page, name);

    await page.goto("/files");
    await page.getByPlaceholder("Search files...").fill(name);
    await page.getByText(name, { exact: true }).first().click();
    await page.getByTestId("open-in-pdf-editor").click();

    await expect(page).toHaveURL(/\/pdf-editor$/);
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await waitForPageRendered(page, 1);
    await saveToLibrary(page);

    const files = await libraryFiles(page);
    expect(files.find((f) => f.parentId === source.id)).toMatchObject({
      version: source.version + 1,
    });
  });

  test("the Files library offers no PDF editor action for an image", async ({
    pdfEditorPage: page,
  }) => {
    const name = `entry-image-${Date.now()}.png`;
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const res = await page.request.post("/api/v1/files/upload", {
      headers: await authHeader(page),
      multipart: { file: { name, mimeType: "image/png", buffer: png } },
    });
    expect(res.status()).toBe(201);

    await page.goto("/files");
    await page.getByPlaceholder("Search files...").fill(name);
    await page.getByText(name, { exact: true }).first().click();
    await expect(page.getByRole("button", { name: "Open File" }).first()).toBeVisible();
    await expect(page.getByTestId("open-in-pdf-editor")).toHaveCount(0);
  });

  test("Edit in PDF editor from a tool result opens that result", async ({
    pdfEditorPage: page,
  }) => {
    await page.goto("/pdf/rotate-pdf");
    const chooser = page.waitForEvent("filechooser");
    await page
      .getByRole("button", { name: /upload from computer/i })
      .first()
      .click();
    await (await chooser).setFiles(MULTIPAGE_PDF);
    await page.getByTestId("rotate-pdf-submit").click();

    const edit = page.getByTestId("open-in-pdf-editor");
    await expect(edit).toBeVisible({ timeout: 60_000 });
    await edit.click();

    await expect(page).toHaveURL(/\/pdf-editor$/);
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await waitForPageRendered(page, 1);
  });

  test("@mobile Open in PDF editor from the Files library on a phone", async ({
    pdfEditorPage: page,
  }) => {
    const name = `entry-mobile-${Date.now()}.pdf`;
    await uploadToLibrary(page, name);

    await page.goto("/files");
    await page.getByText(name, { exact: true }).first().click();
    await page.getByTestId("open-in-pdf-editor").click();

    await expect(page).toHaveURL(/\/pdf-editor$/);
    await expect(page.getByTestId("pe-shell")).toBeVisible();
    await waitForPageRendered(page, 1);
  });
});
