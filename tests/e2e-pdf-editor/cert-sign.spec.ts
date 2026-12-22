import { spawnSync } from "node:child_process";
import path from "node:path";
import type { Download, Page } from "@playwright/test";
import {
  expect,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeDownloaded,
  probePython,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// Certificate signing end to end: a self-signed PKCS#12 made for the run,
// signed into the saved PDF by the server (pyHanko), then checked with the
// editor's own validation script, which never touches the network.
const CERT_PASSWORD = "e2e cert pass";
const SIGNER = "E2E Signer";
const LETTER_WIDTH = 612;

interface SigReport {
  field: string;
  signer: string | null;
  intact: boolean;
  coversWholeDocument: boolean;
  modifiedAfter: boolean;
}

function makeCert(): string {
  const out = test.info().outputPath("signer.p12");
  const script = path.join(process.cwd(), "tests", "e2e-pdf-editor", "fixtures", "make-cert.py");
  const res = spawnSync(probePython(), [script, out, CERT_PASSWORD, SIGNER], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`certificate build failed: ${res.stderr}`);
  return out;
}

function probeSignatures(pdf: string): SigReport[] {
  const script = path.join(process.cwd(), "packages", "ai", "python", "doc_editor_sigs.py");
  const res = spawnSync(probePython(), [script, JSON.stringify({ input: pdf, password: null })], {
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`signature check failed: ${res.stderr}`);
  const body = JSON.parse(res.stdout.trim().split("\n").pop() ?? "{}") as {
    signatures?: SigReport[];
    error?: string;
  };
  if (!body.signatures) throw new Error(`signature check failed: ${res.stdout}`);
  return body.signatures;
}

async function keep(download: Download): Promise<string> {
  const out = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(out);
  return out;
}

async function openCertDialog(page: Page, cert: string, password: string) {
  await selectTool(page, "signature");
  await page.getByTestId("pe-sign-certificate").click();
  const dialog = page.getByTestId("pe-cert-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("pe-cert-file").setInputFiles(cert);
  await dialog.getByTestId("pe-cert-password").fill(password);
  return dialog;
}

async function signAndDownload(page: Page): Promise<string> {
  const download = page.waitForEvent("download");
  await page.getByTestId("pe-cert-submit").click();
  const out = await keep(await download);
  await expect(page.getByTestId("pe-cert-done")).toBeVisible();
  return out;
}

function expectIntact(signatures: SigReport[]) {
  expect(signatures).toHaveLength(1);
  expect(signatures[0]).toMatchObject({
    signer: SIGNER,
    intact: true,
    coversWholeDocument: true,
    modifiedAfter: false,
  });
}

test.describe("certificate signing", () => {
  test("signs invisibly and the saved PDF carries an intact signature", async ({
    pdfEditorPage: page,
  }) => {
    const cert = makeCert();
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const dialog = await openCertDialog(page, cert, CERT_PASSWORD);
    await dialog.getByTestId("pe-cert-reason").fill("Approved");
    await expect(dialog.getByTestId("pe-cert-field-invisible")).toBeChecked();
    const out = await signAndDownload(page);
    expectIntact(probeSignatures(out));
  });

  test("signs into a new field drawn on the page", async ({ pdfEditorPage: page }) => {
    const cert = makeCert();
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const dialog = await openCertDialog(page, cert, CERT_PASSWORD);
    await dialog.getByTestId("pe-cert-field-new").check();
    await dialog.getByTestId("pe-cert-draw").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("pe-cert-draw-prompt")).toBeVisible();

    const box = await pageLocator(page, 1).boundingBox();
    if (!box) throw new Error("page 1 has no box");
    const scale = box.width / LETTER_WIDTH;
    const at = (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale });
    const from = at(300, 400);
    const to = at(500, 460);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();

    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("pe-cert-drawn")).toContainText("1");
    const out = await signAndDownload(page);
    expectIntact(probeSignatures(out));
    const fields = probeDownloaded(out).pages[0].widgets.filter((w) => w.type === "Signature");
    expect(fields).toHaveLength(1);
    const [x0, y0, x1, y1] = fields[0].rect;
    for (const [actual, expected] of [
      [x0, 300],
      [y0, 400],
      [x1, 500],
      [y1, 460],
    ]) {
      expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(2);
    }
  });

  test("a wrong password shows inline, then the signed copy opens with an intact signature", async ({
    pdfEditorPage: page,
  }) => {
    const cert = makeCert();
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const dialog = await openCertDialog(page, cert, "not the password");
    await dialog.getByTestId("pe-cert-submit").click();
    await expect(dialog.getByTestId("pe-cert-error")).toContainText(
      "The certificate password isn't correct",
    );
    await expect(dialog).toBeVisible();
    // The password is never kept between attempts.
    await expect(dialog.getByTestId("pe-cert-password")).toHaveValue("");

    await dialog.getByTestId("pe-cert-password").fill(CERT_PASSWORD);
    const out = await signAndDownload(page);
    expectIntact(probeSignatures(out));

    await page.getByTestId("pe-cert-open-signed").click();
    await expect(page.getByTestId("pe-cert-dialog")).toHaveCount(0);
    await expect(page.getByTestId("pe-topbar-filename")).toContainText("_edited");
    await page.getByTestId("pe-panel-tab-signatures").click();
    const row = page.getByTestId("pe-signature-row");
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-intact", "true");
    await expect(row).toContainText(SIGNER);
    await expect(page.getByTestId("pe-signatures-trust")).toBeVisible();

    // Saving the signed copy again would break its signature: the editor asks first.
    await page.getByTestId("pe-save").click();
    const warning = page.getByRole("dialog", { name: "This PDF is digitally signed" });
    await expect(warning).toBeVisible();
    await expect(warning.getByRole("button", { name: "Save anyway" })).toBeVisible();
    await warning.getByRole("button", { name: "Cancel" }).click();
    await expect(warning).toHaveCount(0);
  });
});
