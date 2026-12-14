import { expect, type Page, test } from "@playwright/test";
import { buildCcittPdf } from "../helpers/ccitt-pdf.js";

// The only lane that renders behind the API's own Content-Security-Policy:
// playwright.config.ts serves the app through vite preview with /api proxied,
// so neither the page nor the pdf.js worker carries the production policy.
// pdf.js decodes CCITT fax, JBIG2 and JPEG 2000 images through modules at
// /pdfjs/wasm/, which the CSP, the static handler's content types, or a stale
// build can each break without any promise rejecting in a preloaded preview
// (#2082, #2106). This spec keeps that chain exercised end to end.

async function uploadPdf(page: Page): Promise<void> {
  const uploadButton = page.getByRole("button", { name: /upload from computer/i }).first();
  await expect(uploadButton, "the tool dropzone never rendered its upload button").toBeVisible({
    timeout: 30_000,
  });
  await uploadButton.scrollIntoViewIfNeeded();
  const fileChooserPromise = page.waitForEvent("filechooser");
  await uploadButton.click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: "scanned-ccitt.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(buildCcittPdf()),
  });
}

// The scanned page is 64x64 with black bands across it, so a decoded render
// has dark pixels and a blank one has none. An unpainted canvas is transparent
// black, so a pixel only counts once it is opaque.
function countDarkPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("[data-testid='document-canvas']");
    if (!canvas || canvas.width === 0 || canvas.height === 0) return 0;
    const context = canvas.getContext("2d");
    if (!context) return 0;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0 && data[i] < 128 && data[i + 1] < 128 && data[i + 2] < 128) dark++;
    }
    return dark;
  });
}

test.describe("scanned PDF preview behind the production CSP", () => {
  test("renders a CCITT Group 4 page from the shipped pdf.js decoders", async ({ page }) => {
    const consoleMessages: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "warning" || message.type() === "error") {
        consoleMessages.push(message.text());
      }
    });
    const decoderResponses: { url: string; status: number; contentType: string }[] = [];
    page.on("response", (response) => {
      if (/\/pdfjs\/wasm\/[^/]+\.js$/.test(response.url())) {
        decoderResponses.push({
          url: response.url(),
          status: response.status(),
          contentType: response.headers()["content-type"] ?? "",
        });
      }
    });

    const navigation = await page.goto("/pdf/rotate-pdf");
    expect(
      navigation?.headers()["content-security-policy"],
      "this spec proves the pdf.js decoder chain under the real policy, so it has to run against a server that sends one",
    ).toContain("script-src 'self'");

    await uploadPdf(page);

    const canvas = page.locator("[data-testid='document-canvas']");
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => countDarkPixels(page), {
        timeout: 30_000,
        message: "the PDF page never rendered its black bands, so pdf.js decoded nothing",
      })
      .toBeGreaterThan(200);

    const decoderFailures = consoleMessages.filter((text) =>
      /JBig2 failed to initialize/i.test(text),
    );
    expect(decoderFailures, "pdf.js could not load a decoder module").toEqual([]);

    // The fallbacks are ES modules imported by URL, so a content type other
    // than JavaScript makes the browser refuse them and the page goes blank.
    expect(decoderResponses.length, "pdf.js never fetched a decoder module").toBeGreaterThan(0);
    for (const response of decoderResponses) {
      expect(response.status, response.url).toBe(200);
      expect(response.contentType, response.url).toMatch(/javascript/i);
    }
  });
});
