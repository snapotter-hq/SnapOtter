import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { test as base, expect, type Locator, type Page } from "@playwright/test";

export const FIXTURES = path.join(process.cwd(), "tests", "fixtures", "document", "valid");

/** Six Letter pages, each carrying the text "Page N". */
export const MULTIPAGE_PDF = path.join(FIXTURES, "multipage-6.pdf");
/** AES-256 encrypted, open password below, three pages "Page 1".."Page 3". */
export const ENCRYPTED_PDF = path.join(FIXTURES, "encrypted.pdf");
export const ENCRYPTED_PASSWORD = "test123";

async function apiToken(page: Page): Promise<string> {
  const res = await page.request.post("/api/auth/login", {
    data: { username: "admin", password: "admin" },
  });
  expect(res.ok(), `login answered ${res.status()}`).toBe(true);
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error("login returned no token");
  return body.token;
}

/**
 * A page signed in as the seeded admin and sitting on the editor's welcome
 * screen. The token goes into localStorage before any app script runs, so the
 * app boots already signed in, without driving the login form.
 */
export const test = base.extend<{ pdfEditorPage: Page }>({
  pdfEditorPage: async ({ page }, use) => {
    const token = await apiToken(page);
    await page.addInitScript((value) => {
      localStorage.setItem("snapotter-token", value);
      localStorage.setItem("snapotter-starter-jobs-dismissed", "e2e");
    }, token);
    await page.goto("/pdf-editor");
    await expect(page.getByTestId("pe-welcome")).toBeVisible();
    await use(page);
  },
});

export { expect };

/** Pick a PDF through the welcome screen's file input and wait for the editor shell. */
export async function openPdf(page: Page, fixturePath: string): Promise<void> {
  await page.getByTestId("pe-open-input").setInputFiles(fixturePath);
  await expect(page.getByTestId("pe-shell")).toBeVisible();
}

export function pageLocator(page: Page, n: number): Locator {
  return page.getByTestId(`pe-page-${n}`);
}

/** Wait until page `n` (1-based) has a painted canvas. */
export async function waitForPageRendered(page: Page, n: number): Promise<void> {
  const target = pageLocator(page, n);
  await expect(target.locator('[data-rendered="true"]')).toBeAttached();
  await expect(target.getByTestId("pe-page-canvas")).toBeAttached();
}

/** Select a tool from the desktop rail, or through the phone's tool sheet. */
export async function selectTool(page: Page, id: string): Promise<void> {
  const mobileTools = page.getByTestId("pe-mobile-tools");
  if (await mobileTools.isVisible()) {
    await mobileTools.click();
    await page.getByTestId("pe-tool-sheet").locator(`[data-tool="${id}"]`).click();
    await expect(page.getByTestId("pe-tool-sheet")).toBeHidden();
    return;
  }
  const button = page.locator(`[data-tool="${id}"]`);
  await button.click();
  await expect(button).toHaveAttribute("data-active", "true");
}

export interface ProbedPdf {
  needsPass: boolean;
  pages: Array<{
    text: string;
    annots: string[];
    widgets: Array<{ name: string; value: unknown }>;
    images: number;
  }>;
}

// Playwright loads specs as CommonJS, so tests/helpers/fitz-probe.ts (which
// uses import.meta) cannot be imported here; run the same Python probe directly.
const PROBE_SCRIPT = path.join(process.cwd(), "tests", "helpers", "fitz_probe.py");

function probePython(): string {
  const venv = process.env.PYTHON_VENV_PATH || path.join(process.cwd(), ".venv");
  const bin = path.join(venv, process.platform === "win32" ? "Scripts/python.exe" : "bin/python3");
  return existsSync(bin) ? bin : "python3";
}

/** Texts, annotation types, widgets and image counts of a downloaded PDF, read with PyMuPDF. */
export function probeDownloaded(filePath: string, password?: string): ProbedPdf {
  const op = JSON.stringify({ op: "pdf", pdf: filePath, password: password ?? null });
  const res = spawnSync(probePython(), [PROBE_SCRIPT, op], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fitz probe failed: ${res.stderr}`);
  return JSON.parse(res.stdout) as ProbedPdf;
}

/** The viewport's scroll position, for asserting scroll-driven state. */
export async function scrollViewportTo(page: Page, top: number): Promise<void> {
  await page.getByTestId("pe-viewport").evaluate((el, y) => {
    el.scrollTop = y;
  }, top);
}
