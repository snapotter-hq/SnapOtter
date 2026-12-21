import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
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
    // Each user may hold only a few editor sessions, and a test that ends
    // mid-document never unmounts the editor, so end every session it opened.
    const sessions = new Set<string>();
    page.on("response", async (res) => {
      if (res.request().method() !== "POST" || !/\/edit-pdf\/session$/.test(res.url())) return;
      const body = (await res.json().catch(() => null)) as { sessionId?: string } | null;
      if (body?.sessionId) sessions.add(body.sessionId);
    });
    await page.goto("/pdf-editor");
    await expect(page.getByTestId("pe-welcome")).toBeVisible();
    await use(page);
    for (const id of sessions) {
      await page.request
        .delete(`/api/v1/tools/pdf/edit-pdf/session/${encodeURIComponent(id)}`, {
          headers: { authorization: `Bearer ${token}` },
        })
        .catch(() => {});
    }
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

export interface FixturePage {
  words?: Array<{ text: string; x: number; y: number; size?: number }>;
  rotation?: 0 | 90 | 180 | 270;
  cropbox?: [number, number, number, number];
  width?: number;
  height?: number;
}

/**
 * Build a PDF with PyMuPDF: words placed in unrotated page space, then the
 * crop box and /Rotate applied, the way a scanner or producer writes them.
 */
export function buildFixturePdf(outPath: string, pages: FixturePage[]): string {
  mkdirSync(path.dirname(outPath), { recursive: true });
  const op = JSON.stringify({ op: "build", out: outPath, pages });
  const res = spawnSync(probePython(), [PROBE_SCRIPT, op], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fitz build failed: ${res.stderr}`);
  return outPath;
}

export interface TextAlignment {
  /** Share of the word's canvas ink covered by its text-layer span (1 = all). */
  coverage: number;
  /** Span area over ink area; a span turned the wrong way blows this up. */
  areaRatio: number;
}

/**
 * How well the text-layer span holding `word` sits on the word's ink in the
 * canvas of page `n`. The page must carry only that word's ink.
 */
export async function textAlignment(page: Page, n: number, word: string): Promise<TextAlignment> {
  return pageLocator(page, n).evaluate((root, needle) => {
    const span = [...root.querySelectorAll(".textLayer span")].find((s) =>
      (s.textContent ?? "").includes(needle),
    );
    const canvas = root.querySelector("canvas");
    if (!span || !canvas) return { coverage: 0, areaRatio: Number.POSITIVE_INFINITY };
    const ctx = canvas.getContext("2d");
    if (!ctx) return { coverage: 0, areaRatio: Number.POSITIVE_INFINITY };
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        if (data[i] < 128 && data[i + 1] < 128 && data[i + 2] < 128) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x + 1);
          y1 = Math.max(y1, y + 1);
        }
      }
    }
    if (x1 < 0) return { coverage: 0, areaRatio: Number.POSITIVE_INFINITY };
    const c = canvas.getBoundingClientRect();
    const sx = c.width / canvas.width;
    const sy = c.height / canvas.height;
    const ink = {
      l: c.left + x0 * sx,
      t: c.top + y0 * sy,
      r: c.left + x1 * sx,
      b: c.top + y1 * sy,
    };
    const s = span.getBoundingClientRect();
    const iw = Math.max(0, Math.min(ink.r, s.right) - Math.max(ink.l, s.left));
    const ih = Math.max(0, Math.min(ink.b, s.bottom) - Math.max(ink.t, s.top));
    const inkArea = (ink.r - ink.l) * (ink.b - ink.t);
    return { coverage: (iw * ih) / inkArea, areaRatio: (s.width * s.height) / inkArea };
  }, word);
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
