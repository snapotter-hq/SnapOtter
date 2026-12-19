import { readFile } from "node:fs/promises";
import path from "node:path";
import { en } from "@snapotter/shared";
import { expect, test } from "./helpers";

const copy = en.toolSettings["sign-pdf"].handoff;

const PDF_FIXTURE = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "document",
  "valid",
  "test-3page.pdf",
);

const SIGNATURE_PNG = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "image",
  "valid",
  "test-200x150.png",
);

async function uploadPdf(page: import("@playwright/test").Page): Promise<void> {
  const uploadButton = page.getByRole("button", { name: /upload from computer/i }).first();
  await expect(uploadButton, "the sign-pdf dropzone never rendered").toBeVisible({
    timeout: 15_000,
  });
  const chooser = page.waitForEvent("filechooser");
  await uploadButton.click();
  await (await chooser).setFiles(PDF_FIXTURE);
}

/**
 * The phone cannot be a real device in CI, so the second browser page proves
 * the public route opens without a session and the upload that page would send
 * is what the desktop polls up. The capture itself is the same PNG the pad's
 * Upload tab accepts.
 */
test.describe("Sign PDF phone handoff", () => {
  test("places a signature captured on the phone", async ({ loggedInPage: page }) => {
    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });

    const apply = page.getByRole("button", { name: /Apply & Download/ });
    await expect(apply).toBeDisabled();

    const createdResponse = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        new URL(res.url()).pathname.endsWith("/api/v1/tools/pdf/sign-pdf/handoff"),
    );
    await page.getByRole("button", { name: copy.open }).click();
    await expect(page.getByTestId("sign-pdf-handoff")).toBeVisible();
    const created = (await (await createdResponse).json()) as {
      sessionId: string;
      token: string;
      mobilePath: string;
    };
    await expect(page.getByTestId("sign-pdf-handoff-qr").locator("canvas")).toBeVisible();

    const phone = await page.context().newPage();
    await phone.goto(created.mobilePath);
    await expect(phone.getByTestId("sign-on-phone")).toBeVisible();
    await expect(
      phone.getByText(en.toolSettings["sign-pdf"].phone.hint, { exact: false }),
    ).toBeVisible();
    // No login redirect: the token is the only credential the page needs.
    await expect(phone).not.toHaveURL(/\/login/);
    await phone.close();

    const upload = await page.request.post(`/api/v1/sign-pdf-handoff/${created.token}/signature`, {
      multipart: {
        signature: {
          name: "signature.png",
          mimeType: "image/png",
          buffer: await readFile(SIGNATURE_PNG),
        },
      },
    });
    expect(upload.status()).toBe(200);

    // The desktop polls every two seconds; the placement enables Apply.
    await expect(apply).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByTestId("sign-pdf-handoff")).toHaveCount(0);
  });
});
