import { spawnSync } from "node:child_process";
import path from "node:path";
import type { Download, Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  MULTIPAGE_PDF,
  openPdf,
  probeDownloaded,
  probePython,
  saveAndDownload,
  test,
  waitForPageRendered,
} from "./helpers";

const OPEN_PASSWORD = "open-me-1";
const OWNER_PASSWORD = "owner-me-2";
const CERT_PASSWORD = "e2e cert pass";
const SIGNER = "E2E Signer";

const hasQpdf = spawnSync("qpdf", ["--version"]).status === 0;

async function keep(download: Download): Promise<string> {
  const out = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(out);
  return out;
}

async function openExportDialog(page: Page) {
  await page.getByTestId("pe-save-menu-toggle").click();
  await page.getByTestId("pe-save-export-options").click();
  const dialog = page.getByTestId("pe-export-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function submitExport(page: Page): Promise<string> {
  const download = page.waitForEvent("download");
  await page.getByTestId("pe-export-submit").click();
  const out = await keep(await download);
  await expect(page.getByTestId("pe-export-dialog")).toHaveCount(0);
  return out;
}

async function fillProtection(page: Page, opts: { open?: string; owner: string }) {
  await page.getByTestId("pe-export-protect").check();
  if (opts.open) {
    await page.getByTestId("pe-export-user-password").fill(opts.open);
    await page.getByTestId("pe-export-user-confirm").fill(opts.open);
  }
  await page.getByTestId("pe-export-owner-password").fill(opts.owner);
  await page.getByTestId("pe-export-owner-confirm").fill(opts.owner);
}

/** Run a short PyMuPDF/pikepdf script against a PDF and parse its JSON line. */
function pyJson<T>(code: string, ...args: string[]): T {
  const res = spawnSync(probePython(), ["-c", code, ...args], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`python probe failed: ${res.stderr}`);
  return JSON.parse(res.stdout.trim().split("\n").pop() ?? "null") as T;
}

interface Permissions {
  print: boolean;
  extract: boolean;
  modify: boolean;
  annotate: boolean;
  forms: boolean;
}

function permissionsOf(pdf: string, password: string): Permissions {
  return pyJson<Permissions>(
    `
import json, sys, pikepdf
with pikepdf.open(sys.argv[1], password=sys.argv[2]) as p:
    a = p.allow
    print(json.dumps({"print": a.print_highres, "extract": a.extract, "modify": a.modify_other, "annotate": a.modify_annotation, "forms": a.modify_form}))
`,
    pdf,
    password,
  );
}

function pixelAt(pdf: string, x: number, y: number): [number, number, number] {
  return pyJson<[number, number, number]>(
    `
import json, sys, pymupdf
d = pymupdf.open(sys.argv[1])
pix = d[0].get_pixmap(alpha=False)
print(json.dumps(list(pix.pixel(int(sys.argv[2]), int(sys.argv[3])))))
`,
    pdf,
    String(x),
    String(y),
  );
}

function makeCert(): string {
  const out = test.info().outputPath("signer.p12");
  const script = path.join(process.cwd(), "tests", "e2e-pdf-editor", "fixtures", "make-cert.py");
  const res = spawnSync(probePython(), [script, out, CERT_PASSWORD, SIGNER], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`certificate build failed: ${res.stderr}`);
  return out;
}

function annotatedFixture(): string {
  return buildFixturePdf(
    test.info().outputPath("annotated.pdf"),
    [
      {
        words: [{ text: "Flatten me", x: 72, y: 90 }],
        annots: [{ type: "highlight", rect: [72, 100, 200, 130], color: [1, 1, 0] }],
        widgets: [
          { type: "text", name: "name", rect: [72, 200, 250, 230], value: "Hello flatten" },
        ],
      },
    ],
    { metadata: { title: "Secret Title", author: "Secret Author" } },
  );
}

test.describe("export options", () => {
  test("protects the saved PDF with an open password and permissions", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const dialog = await openExportDialog(page);
    await fillProtection(page, { open: OPEN_PASSWORD, owner: OWNER_PASSWORD });
    await expect(dialog.getByTestId("pe-export-owner-password-strength")).toBeVisible();
    await dialog.getByTestId("pe-export-allowCopy").uncheck();
    const out = await submitExport(page);

    const locked = probeDownloaded(out);
    expect(locked.needsPass).toBe(true);
    const opened = probeDownloaded(out, OPEN_PASSWORD);
    expect(opened.pages).toHaveLength(6);
    expect(opened.pages[0].text).toContain("Page 1");
    expect(permissionsOf(out, OPEN_PASSWORD)).toEqual({
      print: true,
      extract: false,
      modify: false,
      annotate: true,
      forms: true,
    });

    // Protection is for that one save: the next plain save is not encrypted.
    const plain = await saveAndDownload(page);
    expect(probeDownloaded(plain).needsPass).toBe(false);
  });

  test("checks that the passwords match before saving", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await openExportDialog(page);
    await page.getByTestId("pe-export-protect").check();
    await page.getByTestId("pe-export-submit").click();
    await expect(page.getByTestId("pe-export-error")).toContainText("permissions password");
    await page.getByTestId("pe-export-owner-password").fill(OWNER_PASSWORD);
    await page.getByTestId("pe-export-owner-confirm").fill("different");
    await page.getByTestId("pe-export-submit").click();
    await expect(page.getByTestId("pe-export-error")).toContainText("don't match");
    await expect(page.getByTestId("pe-export-dialog")).toBeVisible();
    await expect(page.getByTestId("pe-export-pdfa-link")).toHaveAttribute(
      "href",
      /\/pdfa-convert$/,
    );
  });

  test("flattens annotations and form fields and keeps their pixels", async ({
    pdfEditorPage: page,
  }) => {
    const source = annotatedFixture();
    const before = probeDownloaded(source);
    expect(before.pages[0].annots).toContain("Highlight");
    expect(before.pages[0].widgets).toHaveLength(1);
    const yellow = pixelAt(source, 136, 115);

    await openPdf(page, source);
    await waitForPageRendered(page, 1);
    const dialog = await openExportDialog(page);
    await dialog.getByTestId("pe-export-flatten").check();
    const out = await submitExport(page);

    const after = probeDownloaded(out);
    expect(after.pages[0].annots).toEqual([]);
    expect(after.pages[0].widgets).toEqual([]);
    expect(after.pages[0].text).toContain("Hello flatten");
    const flatPixel = pixelAt(out, 136, 115);
    for (let i = 0; i < 3; i++) expect(Math.abs(flatPixel[i] - yellow[i])).toBeLessThanOrEqual(8);
    expect(flatPixel).not.toEqual([255, 255, 255]);

    // The choice lives in the document: reopening the dialog shows it.
    const again = await openExportDialog(page);
    await expect(again.getByTestId("pe-export-flatten")).toBeChecked();
  });

  test("removes document properties", async ({ pdfEditorPage: page }) => {
    const source = annotatedFixture();
    expect(probeDownloaded(source).metadata.title).toBe("Secret Title");
    await openPdf(page, source);
    await waitForPageRendered(page, 1);
    const dialog = await openExportDialog(page);
    await dialog.getByTestId("pe-export-scrub").check();
    const out = await submitExport(page);

    const metadata = probeDownloaded(out).metadata;
    expect(metadata.title ?? "").toBe("");
    expect(metadata.author ?? "").toBe("");
  });

  test("writes a linearized PDF for fast web view", async ({ pdfEditorPage: page }) => {
    test.skip(!hasQpdf, "qpdf is not installed here");
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    const dialog = await openExportDialog(page);
    await dialog.getByTestId("pe-export-linearize").check();
    const out = await submitExport(page);

    const check = spawnSync("qpdf", ["--check-linearization", out], { encoding: "utf8" });
    expect(check.status, check.stdout + check.stderr).toBe(0);
    expect(check.stdout).toContain("no linearization errors");
  });

  test("protects and signs in one save", async ({ pdfEditorPage: page }) => {
    const cert = makeCert();
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await openExportDialog(page);
    await fillProtection(page, { open: OPEN_PASSWORD, owner: OWNER_PASSWORD });
    await page.getByTestId("pe-export-sign").click();
    const cd = page.getByTestId("pe-cert-dialog");
    await expect(cd).toBeVisible();
    await expect(cd.getByTestId("pe-cert-protected")).toBeVisible();
    await cd.getByTestId("pe-cert-file").setInputFiles(cert);
    await cd.getByTestId("pe-cert-password").fill(CERT_PASSWORD);
    const download = page.waitForEvent("download");
    await page.getByTestId("pe-cert-submit").click();
    const out = await keep(await download);
    await expect(page.getByTestId("pe-cert-done")).toBeVisible();

    expect(probeDownloaded(out).needsPass).toBe(true);
    expect(probeDownloaded(out, OPEN_PASSWORD).pages[0].text).toContain("Page 1");
    const sigs = pyJson<{ signatures?: Array<{ signer: string; intact: boolean }> }>(
      `
import json, subprocess, sys
res = subprocess.run([sys.executable, sys.argv[1], json.dumps({"input": sys.argv[2], "password": sys.argv[3]})], capture_output=True, text=True)
print(res.stdout.strip().split("\\n")[-1])
`,
      path.join(process.cwd(), "packages", "ai", "python", "doc_editor_sigs.py"),
      out,
      OPEN_PASSWORD,
    );
    expect(sigs.signatures).toHaveLength(1);
    expect(sigs.signatures?.[0]).toMatchObject({ signer: SIGNER, intact: true });
  });

  test("opens from the phone's save menu and protects @mobile", async ({ pdfEditorPage: page }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await openExportDialog(page);
    await fillProtection(page, { owner: OWNER_PASSWORD });
    const out = await submitExport(page);

    // No open password: anyone can open it, the permissions password guards the rest.
    expect(probeDownloaded(out).needsPass).toBe(false);
    expect(permissionsOf(out, OWNER_PASSWORD).modify).toBe(false);
  });
});
