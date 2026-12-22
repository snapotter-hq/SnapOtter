import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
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

export interface ProbedWidget {
  name: string;
  value: unknown;
  /** PyMuPDF field_type_string: Text, CheckBox, RadioButton, ComboBox, ListBox, Signature, Button. */
  type: string;
  options: string[];
  onState: string | null;
  flags: number;
  tooltip: string;
  maxLength: number;
  rect: [number, number, number, number];
  xref: number;
  caption: string;
  /** The /A /S action name (URI, ResetForm), or null. */
  action: string | null;
  uri: string | null;
}

export interface ProbedPdf {
  needsPass: boolean;
  /** PyMuPDF doc.metadata: title, author, subject, keywords, producer, ... */
  metadata: Record<string, string | null>;
  /** The outline as PyMuPDF get_toc(): [level, title, 1-based page]. */
  toc: Array<[number, string, number]>;
  /** Each page's label as PyMuPDF reads it. */
  labels: string[];
  embfiles: Array<{ name: string; size: number; desc: string; text: string }>;
  ocgs: Array<{ name: string; on: boolean }>;
  pages: Array<{
    text: string;
    annots: string[];
    widgets: ProbedWidget[];
    images: number;
    /** Each placed image's box (unrotated page, y down), one per placement. */
    imageRects: Array<[number, number, number, number]>;
    rotation: number;
    /** The unrotated crop box and media box, y down; `rect` is the displayed page. */
    cropbox: [number, number, number, number];
    mediabox: [number, number, number, number];
    rect: [number, number, number, number];
    links: Array<{
      rect: [number, number, number, number];
      uri: string | null;
      page: number | null;
    }>;
  }>;
}

// Playwright loads specs as CommonJS, so tests/helpers/fitz-probe.ts (which
// uses import.meta) cannot be imported here; run the same Python probe directly.
const PROBE_SCRIPT = path.join(process.cwd(), "tests", "helpers", "fitz_probe.py");

export function probePython(): string {
  const venv = process.env.PYTHON_VENV_PATH || path.join(process.cwd(), ".venv");
  const bin = path.join(venv, process.platform === "win32" ? "Scripts/python.exe" : "bin/python3");
  return existsSync(bin) ? bin : "python3";
}

export interface FixturePage {
  /** `font` is a PyMuPDF font name: helv by default, "china-s" for built-in CJK. */
  words?: Array<{ text: string; x: number; y: number; size?: number; font?: string }>;
  rotation?: 0 | 90 | 180 | 270;
  cropbox?: [number, number, number, number];
  width?: number;
  height?: number;
  links?: Array<{ rect: [number, number, number, number]; uri: string }>;
  /** A solid-colour image (0..255 per channel) placed in unrotated page space. */
  image?: { rect: [number, number, number, number]; rgb: [number, number, number] };
  /** Annotations placed in unrotated page space; replies are linked to their parent by /IRT. */
  annots?: Array<{
    type:
      | "highlight"
      | "underline"
      | "strikeout"
      | "squiggly"
      | "note"
      | "ink"
      | "square"
      | "circle"
      | "line"
      | "polygon"
      | "freetext"
      | "stamp";
    rect?: [number, number, number, number];
    point?: [number, number];
    /** Line and polygon vertices. */
    points?: Array<[number, number]>;
    /** Ink strokes. */
    strokes?: Array<Array<[number, number]>>;
    /** A line with an open arrowhead at its second point. */
    arrow?: boolean;
    /** A polygon drawn as a revision cloud. */
    cloud?: boolean;
    /** FreeText text. */
    text?: string;
    /** PyMuPDF stamp preset index. */
    stamp?: number;
    /** Stroke colour, 0..1 per channel. */
    color?: [number, number, number];
    width?: number;
    contents?: string;
    author?: string;
    replies?: Array<{ contents: string; author?: string }>;
  }>;
  /** Form fields placed in unrotated page space. */
  widgets?: Array<{
    type: "text" | "checkbox" | "combo" | "list" | "signature";
    name: string;
    rect: [number, number, number, number];
    value?: string;
    options?: string[];
    flags?: number;
    fontSize?: number;
    /** A checkbox's on-state, when not "Yes". */
    export?: string;
  }>;
  /** Filled rectangles, in layer number `ocg` (see buildFixturePdf's `ocgs`) when given. */
  rects?: Array<{
    rect: [number, number, number, number];
    rgb: [number, number, number];
    ocg?: number;
  }>;
  /** Real radio groups: one parent field, each button's on-state its export value. */
  radioGroups?: Array<{
    name: string;
    buttons: Array<{ rect: [number, number, number, number]; export: string }>;
    selected?: string;
  }>;
}

/**
 * Build a PDF with PyMuPDF: words placed in unrotated page space, then the
 * crop box and /Rotate applied, the way a scanner or producer writes them.
 */
export function buildFixturePdf(
  outPath: string,
  pages: FixturePage[],
  options: {
    xfa?: boolean;
    metadata?: Record<string, string>;
    toc?: Array<[number, string, number]>;
    embfiles?: Array<{ name: string; text: string; desc?: string }>;
    ocgs?: Array<{ name: string; on?: boolean }>;
  } = {},
): string {
  mkdirSync(path.dirname(outPath), { recursive: true });
  const op = JSON.stringify({
    op: "build",
    out: outPath,
    pages,
    xfa: options.xfa ?? false,
    metadata: options.metadata ?? null,
    toc: options.toc ?? null,
    embfiles: options.embfiles ?? null,
    ocgs: options.ocgs ?? null,
  });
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

export const IMAGE_FIXTURE = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "image",
  "valid",
  "test-200x150.png",
);

/**
 * Click Save (desktop button, or the phone's save menu) and keep the file the
 * browser downloads.
 */
export async function saveAndDownload(page: Page): Promise<string> {
  const download = page.waitForEvent("download");
  const desktopSave = page.getByTestId("pe-save");
  if (await desktopSave.isVisible()) {
    await desktopSave.click();
  } else {
    await page.getByTestId("pe-save-menu-toggle").click();
    await page.getByTestId("pe-save-save").click();
  }
  const file = await download;
  const out = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(out);
  return out;
}

export interface SeedDraft {
  /** The PDF the draft belongs to; its bytes are the draft key. */
  pdfPath: string;
  /** The edit document to restore. */
  doc: unknown;
  /** Asset id -> file on disk with its kind. */
  assets?: Record<string, { path: string; kind: "image" | "pdf"; type: string }>;
  savedAt?: number;
}

/**
 * Write a draft into the editor's IndexedDB the way the editor stores one, so
 * a spec can restore a document with edits before any editing tool exists.
 * The layout mirrors apps/web/src/lib/pdf-editor/draft.ts: a draft record per
 * `<owner>/<sha256>` key and the original file in its own store.
 */
export async function seedDraft(page: Page, seed: SeedDraft): Promise<string> {
  const pdf = readFileSync(seed.pdfPath).toString("base64");
  const assets = Object.fromEntries(
    Object.entries(seed.assets ?? {}).map(([id, a]) => [
      id,
      {
        data: readFileSync(a.path).toString("base64"),
        kind: a.kind,
        type: a.type,
        name: path.basename(a.path),
      },
    ]),
  );
  return page.evaluate(
    async ({ pdf, filename, doc, assets, savedAt }) => {
      const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const token = localStorage.getItem("snapotter-token") ?? "";
      const session = await fetch("/api/auth/session", {
        headers: { authorization: `Bearer ${token}` },
      }).then((r) => r.json());
      const owner = session?.user?.id ?? "local";
      const file = new Blob([bytes(pdf)], { type: "application/pdf" });
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const key = `${owner}/sha256:${hash}`;
      const storedAssets: Record<string, { blob: Blob; kind: string; filename: string }> = {};
      for (const [id, a] of Object.entries(assets)) {
        storedAssets[id] = {
          blob: new Blob([bytes(a.data)], { type: a.type }),
          kind: a.kind,
          filename: a.name,
        };
      }
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        // The app's v2 layout: drafts plus originals, both keyed by "key".
        const req = indexedDB.open("snapotter-pdf-editor", 2);
        req.onupgradeneeded = () => {
          for (const name of ["drafts", "originals"]) {
            if (!req.result.objectStoreNames.contains(name)) {
              req.result.createObjectStore(name, { keyPath: "key" });
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(["drafts", "originals"], "readwrite");
        tx.objectStore("originals").put({ key, file });
        tx.objectStore("drafts").put({
          key,
          version: 2,
          owner,
          filename,
          fileId: null,
          doc,
          assets: storedAssets,
          savedAt,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return key;
    },
    {
      pdf,
      filename: path.basename(seed.pdfPath),
      doc: seed.doc,
      assets,
      savedAt: seed.savedAt ?? Date.now() - 60_000,
    },
  );
}

/** The stored drafts' keys and documents, read straight from IndexedDB. */
export async function readDrafts(
  page: Page,
): Promise<Array<{ key: string; filename: string; doc: { pages: Array<{ rotate: number }> } }>> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      // The app's v2 layout: drafts plus originals, both keyed by "key".
      const req = indexedDB.open("snapotter-pdf-editor", 2);
      req.onupgradeneeded = () => {
        for (const name of ["drafts", "originals"]) {
          if (!req.result.objectStoreNames.contains(name)) {
            req.result.createObjectStore(name, { keyPath: "key" });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve) => {
      const all = db.transaction("drafts", "readonly").objectStore("drafts").getAll();
      all.onsuccess = () => {
        db.close();
        resolve(all.result);
      };
      all.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  });
}

/** A source page ref of the base PDF, for seeded draft documents. */
export function basePage(index: number, rotate: 0 | 90 | 180 | 270 = 0) {
  return { id: `seed-${index}`, kind: "source", source: "base", index, rotate, cropBox: null };
}

/** An edit document with every default filled, as emptyEditDocument() builds it. */
export function draftDoc(pages: unknown[]) {
  return {
    version: 1,
    pages,
    objects: [],
    document: {
      formValues: {},
      deleteFields: [],
      redactSearch: [],
      replaceAll: [],
      bookmarks: null,
      metadata: null,
      pageLabels: null,
      headerFooter: null,
      bates: null,
      watermark: null,
      attachments: { add: [], remove: [] },
    },
    export: {
      flatten: false,
      scrubMetadata: false,
      linearize: false,
      encrypt: null,
      digitalSignature: null,
    },
  };
}

/**
 * Bounding box, in points of the page as displayed (72 dpi), of the pixels of
 * one colour on page `index` (0-based) of a downloaded PDF.
 */
export function probeColorBox(
  filePath: string,
  index: number,
  color: "dark" | "red" | "blue",
): [number, number, number, number] | null {
  const op = JSON.stringify({ op: "ink", pdf: filePath, page: index, color });
  const res = spawnSync(probePython(), [PROBE_SCRIPT, op], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fitz probe failed: ${res.stderr}`);
  return (JSON.parse(res.stdout) as { box: [number, number, number, number] | null }).box;
}

function runProbe<T>(op: Record<string, unknown>): T {
  const res = spawnSync(probePython(), [PROBE_SCRIPT, JSON.stringify(op)], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fitz probe failed: ${res.stderr}`);
  return JSON.parse(res.stdout) as T;
}

/** Text inside a box (points, unrotated page) of page `index` of a downloaded PDF. */
export function probeTextIn(
  filePath: string,
  index: number,
  rect: [number, number, number, number],
): string {
  return runProbe<{ text: string }>({ op: "textin", pdf: filePath, page: index, rect }).text;
}

/** RGB of the pixel at (x, y) points of page `index` as displayed at 72 dpi. */
export function probePixel(
  filePath: string,
  index: number,
  x: number,
  y: number,
): [number, number, number] {
  return runProbe<{ rgb: [number, number, number] }>({
    op: "pixel",
    pdf: filePath,
    page: index,
    x: Math.round(x),
    y: Math.round(y),
  }).rgb;
}

export interface ProbedAnnot {
  xref: number;
  type: string;
  rect: [number, number, number, number];
  contents: string;
  author: string;
  irt: number | null;
  /** The /State name, e.g. "/Accepted", or null. */
  state: string | null;
  icon: string | null;
  /** Bounding boxes of a markup's quads, unrotated page space. */
  quads: Array<[number, number, number, number]>;
  /** The page's words that any quad touches. */
  words: string[];
  hidden: boolean;
  /** Ink strokes (lists of points), or a line, polyline or polygon's points. */
  vertices: Array<Array<[number, number]> | [number, number]>;
  /** Line end styles [start, end]: 0 none, 4 open arrow. */
  line_ends: [number, number] | null;
  /** The /BE border effect, e.g. "<</S/C/I 2>>" for a revision cloud. */
  border_effect: string | null;
  /** The /IT intent, e.g. "/LineDimension". */
  intent: string | null;
  stroke: number[] | null;
  fill: number[] | null;
  width: number | null;
  opacity: number;
  has_appearance: boolean;
  subject: string;
  name: string | null;
}

/** Every annotation of a downloaded PDF, per page, read with PyMuPDF. */
export function probeAnnots(filePath: string): Array<{ rotation: number; annots: ProbedAnnot[] }> {
  return runProbe<{ pages: Array<{ rotation: number; annots: ProbedAnnot[] }> }>({
    op: "annots",
    pdf: filePath,
  }).pages;
}

/** The text-layer run of page `n` whose text includes `needle`. */
export function textRun(page: Page, n: number, needle: string): Locator {
  return pageLocator(page, n).locator(".textLayer span", { hasText: needle }).first();
}

/**
 * Select text with the mouse: press just inside the start of one text run
 * and release just inside the end of another (or the same) run.
 */
export async function dragSelectText(page: Page, from: Locator, to: Locator = from): Promise<void> {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("text run has no box");
  await page.mouse.move(a.x + 1, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 10 });
  await page.mouse.up();
}
