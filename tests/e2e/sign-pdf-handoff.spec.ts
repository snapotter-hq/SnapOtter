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

/**
 * The phone button is hidden on a loopback address (#6709), which is where the
 * suite runs, so the handoff test opens the app at an address from the
 * documentation range that the browser resolves back to this machine.
 */
const LAN_HOST = "192.0.2.1";

test.use({ launchOptions: { args: [`--host-resolver-rules=MAP ${LAN_HOST} 127.0.0.1`] } });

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
  test("isn't offered on a loopback address (#6709)", async ({ loggedInPage: page }) => {
    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole("button", { name: copy.open })).toHaveCount(0);
  });

  test("places a signature captured on the phone", async ({ loggedInPage: page, baseURL }) => {
    const lan = new URL(baseURL ?? "");
    lan.hostname = LAN_HOST;
    // The session token is stored per origin, so carry it over to this one.
    const token = await page.evaluate(() => localStorage.getItem("snapotter-token"));
    await page.addInitScript((value) => {
      if (value) localStorage.setItem("snapotter-token", value);
    }, token);

    await page.goto(new URL("/pdf/sign-pdf", lan).href);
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
    await phone.goto(new URL(created.mobilePath, lan).href);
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
