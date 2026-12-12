import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";

// Copy for a failed answer that carries no error code (t.errors.failedWithStatus).
const FAILED_COPY = "We couldn't complete that request";

const PDF_FIXTURE = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "document",
  "valid",
  "test-3page.pdf",
);

// Reuse an existing small PNG as the uploaded signature image. Any PNG works
// here; the pad's Upload tab accepts image/png,image/jpeg.
const SIGNATURE_PNG = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "image",
  "valid",
  "test-200x150.png",
);

// The PDF dropzone opens a native file chooser on click rather than exposing a
// persistent <input type="file">, so upload through the chooser event (matches
// pdf-to-image.spec.ts / document-mode.spec.ts).
async function uploadPdf(page: Page): Promise<void> {
  // The tool page mounts its dropzone when the lazy route chunk resolves, which
  // on a cold server can lag the goto by several seconds. Playwright's
  // isVisible() does not wait (its timeout option is ignored), so probing for
  // the button raced that mount and fell through to the dropzone <section>,
  // which has no click handler: no chooser ever opened and the first upload
  // timed out (#5961). Wait on the button itself, the element that owns the
  // picker trigger, before arming the chooser wait and clicking it.
  const uploadButton = page.getByRole("button", { name: /upload from computer/i }).first();
  await expect(uploadButton, "the sign-pdf dropzone never rendered its upload button").toBeVisible({
    timeout: 15_000,
  });
  const fileChooserPromise = page.waitForEvent("filechooser");
  await uploadButton.click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles(PDF_FIXTURE);
}

// Open the signature pad, upload a PNG on the Upload tab, and place it. The pad
// drops the signature at page center on "Save & place" (no Konva drag needed).
// This whole path is pure client-side until the user clicks Apply & Download.
async function placeUploadedSignature(page: Page): Promise<void> {
  await page.getByRole("button", { name: "+ New" }).click();
  const dialog = page.getByRole("dialog", { name: "Create signature" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Upload", exact: true }).click();
  // The hidden file input only mounts once the Upload tab is active. Scope it to
  // the dialog so it never collides with the tool dropzone's chooser.
  await dialog.locator('input[accept="image/png,image/jpeg"]').setInputFiles(SIGNATURE_PNG);
  const save = dialog.getByRole("button", { name: "Save & place" });
  // The image is read via FileReader, so the button enables a tick after upload.
  await expect(save).toBeEnabled();
  await save.click();
  // The pad closes once the signature is placed onto the canvas.
  await expect(dialog).toBeHidden();
}

// Where "Save & place" drops the signature: x 36% and y 45% of the page, 28% of
// the page wide, with the PNG's 200x150 aspect (sign-canvas.tsx addSignature).
// The page can be taller than the 390px landscape viewport, so the page's centre
// may sit below the fold, where a mouse press hits nothing. Scroll the
// signature into the preview area, then aim at its own centre. Right after a
// rotation the page re-centres and the Konva stage is rebuilt, so the point is
// only used once two reads agree and the stage is the element under it (#5347).
async function signatureCenter(page: Page): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId("sign-pdf-canvas");
  await canvas.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const sigCenterY = box.top + box.height * 0.45 + (box.width * 0.28 * (150 / 200)) / 2;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    scroller?.scrollBy({ top: sigCenterY - window.innerHeight / 2, behavior: "instant" });
  });
  let previous = "";
  let center = { x: 0, y: 0 };
  await expect
    .poll(async () => {
      const box = await canvas.boundingBox();
      if (!box) return false;
      center = {
        x: box.x + box.width * 0.5,
        y: box.y + box.height * 0.45 + (box.width * 0.28 * (150 / 200)) / 2,
      };
      const key = JSON.stringify(center);
      const settled = key === previous;
      previous = key;
      const onStage = await page.evaluate(
        ([px, py]) => document.elementFromPoint(px, py)?.closest("#sign-konva-container") != null,
        [center.x, center.y],
      );
      return settled && onStage;
    })
    .toBe(true);
  return center;
}

// A point on the page background (no signature under it), scrolled into view: the
// page's top-left corner, since "Save & place" drops the signature near its middle.
async function stageBackgroundPoint(page: Page): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId("sign-pdf-canvas");
  await canvas.evaluate((el) => {
    el.parentElement?.parentElement?.scrollTo({ top: 0, behavior: "instant" });
  });
  let point = { x: 0, y: 0 };
  await expect
    .poll(async () => {
      const box = await canvas.boundingBox();
      if (!box) return false;
      point = { x: box.x + box.width * 0.08, y: box.y + Math.min(40, box.height * 0.1) };
      return page.evaluate(
        ([px, py]) => document.elementFromPoint(px, py)?.closest("#sign-konva-container") != null,
        [point.x, point.y],
      );
    })
    .toBe(true);
  return point;
}

// The `placements` form field of a submitted multipart body, as the settings
// panel builds it from the canvas.
function placementsFrom(body: string): Array<{ x: number; y: number; w: number; h: number }> {
  const match = body.match(/name="placements"\r\n\r\n([^\r\n]+)/);
  if (!match) throw new Error("the submitted body had no placements field");
  return JSON.parse(match[1]);
}

// The root's p-4, both sides (sign-canvas.tsx ROOT_PADDING).
const PREVIEW_PADDING = 32;

test.describe("Sign PDF tool", () => {
  test("places a signature on a PDF (interactive flow)", async ({ loggedInPage: page }) => {
    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);

    // pdf.js renders the uploaded page into the sign canvas.
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });

    // Apply is gated on at least one placement, so it starts disabled.
    const apply = page.getByRole("button", { name: /Apply & Download/ });
    await expect(apply).toBeDisabled();

    await placeUploadedSignature(page);

    // A placement now exists -> Apply becomes enabled. addSignature loads the
    // image asynchronously and only then bumps the count, so toBeEnabled
    // auto-retries until the count propagates to the settings panel.
    await expect(apply).toBeEnabled();
  });

  // #2248: rotating a phone across the 768px breakpoint swapped the mobile and
  // desktop branches of ToolPage with mismatched keys on the image-area div,
  // unmounting SignCanvas and destroying every placed signature.
  test("keeps the placed signature when rotating across 768px", async ({ loggedInPage: page }) => {
    let submittedBody = "";
    await page.route("**/api/v1/tools/pdf/sign-pdf", async (route) => {
      submittedBody = route.request().postData() ?? "";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          jobId: "job-rotate-2248",
          downloadUrl: "/api/v1/download/job-rotate-2248/test-3page_signed.pdf",
          originalSize: 1024,
          processedSize: 1280,
        }),
      });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);

    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Process", exact: true }).click();
    const apply = page.getByRole("button", { name: /Apply & Download/ });
    await expect(apply).toBeDisabled();

    await placeUploadedSignature(page);
    await expect(apply).toBeEnabled();

    // Rotate to landscape (>= 768px): desktop sidebar mounts, SignCanvas survives.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible();
    await expect(apply).toBeEnabled();

    // Rotate back to portrait (< 768px): mobile sheet still sees the placement and exports it.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible();
    await expect(apply).toBeEnabled();

    await apply.click();
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toBeVisible();
    expect(submittedBody).toContain('"page":0');

    // #2512: rotating across 768px after the sign finishes remounts SignPdfSettings;
    // the signed PDF download link must stay visible in the desktop sidebar.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toBeVisible();

    // #2535: dragging the placed signature on the Konva stage invalidates the
    // prior download link and swaps the panel back to Apply & Download.
    const signature = await signatureCenter(page);
    await page.mouse.move(signature.x, signature.y);
    await page.mouse.down();
    await page.mouse.move(signature.x + 40, signature.y + 20, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toHaveCount(0);
    await expect(apply).toBeEnabled();

    // Rotating across 768px after a placement edit keeps Apply & Download visible.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toHaveCount(0);
    await expect(apply).toBeEnabled();

    // Re-signing clears the stale state and shows Download signed PDF again.
    await apply.click();
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toBeVisible();
  });

  // #2250: Konva fires tap/click on touchend even after the finger panned the page
  // natively underneath it, so panning to reach the page buttons cleared the
  // signature selection. Only a gesture that stayed put should deselect.
  test("keeps the selection through a background drag and clears it on a click", async ({
    loggedInPage: page,
  }) => {
    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });
    await placeUploadedSignature(page);

    const remove = page.getByRole("button", { name: /✕ Delete/ });
    await expect(remove).toBeEnabled();

    // A pan-style drag over the page background: the selection must survive it.
    const background = await stageBackgroundPoint(page);
    await page.mouse.move(background.x, background.y);
    await page.mouse.down();
    await page.mouse.move(background.x + 70, background.y + 50, { steps: 10 });
    await page.mouse.up();
    await expect(remove).toBeEnabled();

    // A tap that doesn't move still clears the selection, on desktop as before.
    await page.mouse.click(background.x, background.y);
    await expect(remove).toBeDisabled();
  });

  // #2250: the page was fitted once and kept that scale, so turning an iPad from
  // landscape to portrait (1024 to 768px) left a 655px page in a 399px column.
  test("refits the page and moves its placements when the preview narrows", async ({
    loggedInPage: page,
  }) => {
    const submissions: string[] = [];
    await page.route("**/api/v1/tools/pdf/sign-pdf", async (route) => {
      submissions.push(route.request().postData() ?? "");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          jobId: `job-refit-2250-${submissions.length}`,
          downloadUrl: `/api/v1/download/job-refit-2250/test-3page_signed.pdf`,
          originalSize: 1024,
          processedSize: 1280,
        }),
      });
    });

    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);
    const canvas = page.getByTestId("sign-pdf-canvas");
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(500);
    const wideWidth = (await canvas.boundingBox())?.width ?? 0;

    await placeUploadedSignature(page);
    const apply = page.getByRole("button", { name: /Apply & Download/ });
    await apply.click();
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toBeVisible();

    // Rotate to portrait, staying in the desktop layout: the page shrinks to fit.
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect
      .poll(async () => (await canvas.boundingBox())?.width ?? Number.POSITIVE_INFINITY)
      .toBeLessThan(wideWidth - 40);
    const fitsTheColumn = await canvas.evaluate((el, padding) => {
      const root = el.parentElement?.parentElement;
      if (!root) return false;
      return el.getBoundingClientRect().width <= root.clientWidth - padding + 1;
    }, PREVIEW_PADDING);
    expect(fitsTheColumn).toBe(true);

    // The placed signature moved with the page: it still exports where it was put.
    await placeUploadedSignature(page);
    await apply.click();
    await expect.poll(() => submissions.length).toBe(2);
    const placements = placementsFrom(submissions[1]);
    expect(placements).toHaveLength(2);
    for (const placement of placements) {
      expect(placement.x).toBeCloseTo(0.36, 2);
      expect(placement.y).toBeCloseTo(0.45, 2);
    }
  });

  // #1969: a failed sign marks its entry failed, which turns on the page's
  // report-issue button. The page's failed-file card must not take the canvas
  // away with it, or the placed signatures would be lost and Apply would have
  // nothing to retry with. The request is answered here, so this runs without
  // PyMuPDF.
  test("keeps the canvas and the placed signature when the sign fails", async ({
    loggedInPage: page,
  }) => {
    await page.route("**/api/v1/tools/pdf/sign-pdf", (route) =>
      route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({ error: "Processing failed" }),
      }),
    );

    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });
    await placeUploadedSignature(page);

    const apply = page.getByRole("button", { name: /Apply & Download/ });
    await expect(apply).toBeEnabled();
    await apply.click();

    // The panel's own error line, in the app's copy for a failed answer with no
    // error code: the server's English text is never shown (#1445). The page's
    // live region announces the same text for screen readers, so match the
    // visible paragraph only.
    await expect(page.locator("p.text-destructive").filter({ hasText: FAILED_COPY })).toBeVisible();
    await expect(page.getByRole("button", { name: "Report issue" })).toBeVisible();
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible();
    await expect(page.getByRole("button", { name: /try again/i })).toHaveCount(0);
    // The placement survived, so the user can retry straight away.
    await expect(apply).toBeEnabled();

    // #2512: rotating across 768px after a failed sign remounts SignPdfSettings;
    // the error message must stay visible alongside Report issue.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Process", exact: true }).click();
    await expect(page.locator("p.text-destructive").filter({ hasText: FAILED_COPY })).toBeVisible();
    await expect(page.getByRole("button", { name: "Report issue" })).toBeVisible();
  });

  // Stamping calls the Python sidecar (doc_sign, which needs PyMuPDF). The e2e
  // webServer boots the API with the system Python, which has no PyMuPDF here
  // (and PyMuPDF-less CI shards exist too), so the actual stamp + signed-PDF
  // download cannot succeed in those environments. The integration test
  // (tests/integration/sign-pdf.test.ts) already covers stamping where PyMuPDF
  // is present. Gate this on an explicit flag so the default suite never depends
  // on PyMuPDF.
  test("stamps the PDF and offers a signed download", async ({ loggedInPage: page }) => {
    test.skip(
      !process.env.SIGN_PDF_E2E_STAMP,
      "requires PyMuPDF in the API (set SIGN_PDF_E2E_STAMP=1)",
    );

    await page.goto("/pdf/sign-pdf");
    await uploadPdf(page);
    await expect(page.getByTestId("sign-pdf-canvas")).toBeVisible({ timeout: 15_000 });
    await placeUploadedSignature(page);

    await page.getByRole("button", { name: /Apply & Download/ }).click();
    await expect(page.getByRole("link", { name: /Download signed PDF/ })).toBeVisible({
      timeout: 60_000,
    });
  });
});
