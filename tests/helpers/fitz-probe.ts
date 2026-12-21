import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pythonBin } from "./python-gate.js";

const PROBE = join(dirname(fileURLToPath(import.meta.url)), "fitz_probe.py");

export interface ProbePage {
  words?: Array<{ text: string; x: number; y: number; size?: number }>;
  rotation?: 0 | 90 | 180 | 270;
  cropbox?: [number, number, number, number];
  image?: { rect: [number, number, number, number]; rgb: [number, number, number] };
  width?: number;
  height?: number;
}

function probe<T>(op: Record<string, unknown>): T {
  const res = spawnSync(pythonBin as string, [PROBE, JSON.stringify(op)], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fitz probe ${String(op.op)} failed: ${res.stderr}`);
  return JSON.parse(res.stdout) as T;
}

function toFile(pdf: Buffer): string {
  const path = join(mkdtempSync(join(tmpdir(), "fitz-probe-")), "doc.pdf");
  writeFileSync(path, pdf);
  return path;
}

/** Build a PDF with content in unrotated mediabox space, then the crop box and rotation applied. */
export function buildPdf(pages: ProbePage[]): Buffer {
  const out = join(mkdtempSync(join(tmpdir(), "fitz-build-")), "doc.pdf");
  probe({ op: "build", out, pages });
  return readFileSync(out);
}

/** Bounding box (px at 72 dpi, page as displayed) of one colour on a page. */
export function inkBox(pdf: Buffer, page: number, color: "dark" | "red" | "blue") {
  return probe<{ box: [number, number, number, number] | null; width: number; height: number }>({
    op: "ink",
    pdf: toFile(pdf),
    page,
    color,
  });
}

/** The extractable text of each page. */
export function pageTexts(pdf: Buffer): string[] {
  return probe<{ pages: string[] }>({ op: "text", pdf: toFile(pdf) }).pages;
}

export interface ProbedPdf {
  needsPass: boolean;
  pages: Array<{
    text: string;
    annots: string[];
    widgets: Array<{ name: string; value: unknown }>;
    images: number;
    rotation: number;
  }>;
}

/** Page texts, annotation types, widget values and image counts; `needsPass` without the right password. */
export function probePdf(pdf: Buffer, password?: string): ProbedPdf {
  return probe<ProbedPdf>({ op: "pdf", pdf: toFile(pdf), password: password ?? null });
}

/** The colour of one pixel of the page as displayed (72 dpi). */
export function pagePixel(pdf: Buffer, page: number, x: number, y: number): number[] {
  return probe<{ rgb: number[] }>({ op: "pixel", pdf: toFile(pdf), page, x, y }).rgb;
}

/** One pixel of one image on a page, plus how many images the page holds. */
export function imagePixel(pdf: Buffer, page: number, index: number, x: number, y: number) {
  return probe<{ rgb: number[]; count: number }>({
    op: "image",
    pdf: toFile(pdf),
    page,
    index,
    x,
    y,
  });
}

/** Where a word sits on the displayed page, as fractions, found by rendering a page that holds only that word. */
export function displayedWordRect(page: ProbePage, text: string) {
  const only = buildPdf([
    { ...page, words: (page.words ?? []).filter((w) => w.text === text), image: undefined },
  ]);
  const { box, width, height } = inkBox(only, 0, "dark");
  if (!box) throw new Error(`no ink for ${text}`);
  return {
    x: box[0] / width,
    y: box[1] / height,
    w: (box[2] - box[0]) / width,
    h: (box[3] - box[1]) / height,
  };
}
