import type { DocumentOps, InspectDocument, PageRef } from "@snapotter/shared";

export type PageLabelStyle = "D" | "r" | "R" | "a" | "A" | "";
export const PAGE_LABEL_STYLES: readonly PageLabelStyle[] = ["D", "r", "R", "a", "A", ""];
export const MAX_LABEL_RULES = 1000;
export const MAX_LABEL_PREFIX = 50;

/** One numbering range: starts at a page's position in the document and runs to the next range. */
export interface LabelRule {
  /** 0-based position in doc.pages. */
  startIndex: number;
  style: PageLabelStyle;
  prefix: string;
  firstNumber: number;
}

export type PageLabelOps = NonNullable<DocumentOps["pageLabels"]>;

const ROMAN: ReadonlyArray<[number, string]> = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

function roman(n: number): string {
  let rest = n;
  let out = "";
  for (const [value, glyph] of ROMAN) {
    while (rest >= value) {
      out += glyph;
      rest -= value;
    }
  }
  return out;
}

/** a..z, then aa, bb, ... zz, then aaa (the PDF spec's letter numbering, not base 26). */
function letters(n: number): string {
  const glyph = String.fromCharCode(97 + ((n - 1) % 26));
  return glyph.repeat(Math.floor((n - 1) / 26) + 1);
}

export function formatPageNumber(style: PageLabelStyle, n: number): string {
  switch (style) {
    case "D":
      return String(n);
    case "r":
      return roman(n);
    case "R":
      return roman(n).toUpperCase();
    case "a":
      return letters(n);
    case "A":
      return letters(n).toUpperCase();
    default:
      return "";
  }
}

/** Sort by start page and keep the last rule when two start on the same page. */
export function normalizeRules(rules: LabelRule[]): LabelRule[] {
  const byStart = new Map<number, LabelRule>();
  for (const rule of rules) byStart.set(rule.startIndex, rule);
  return [...byStart.values()].sort((a, b) => a.startIndex - b.startIndex);
}

/** The label each page would show. Pages before the first range show their plain position. */
export function previewPageLabels(rules: LabelRule[], pageCount: number): string[] {
  const sorted = normalizeRules(rules);
  const labels: string[] = [];
  let current = -1;
  for (let i = 0; i < pageCount; i++) {
    while (current + 1 < sorted.length && sorted[current + 1].startIndex <= i) current++;
    const rule = sorted[current];
    labels.push(
      rule
        ? rule.prefix + formatPageNumber(rule.style, rule.firstNumber + (i - rule.startIndex))
        : String(i + 1),
    );
  }
  return labels;
}

/** Label ranges in effect: the document's own edits, else what the PDF already has. */
export function currentLabelRules(
  ops: DocumentOps,
  pages: PageRef[],
  inspect: InspectDocument["pageLabels"] | undefined,
): LabelRule[] {
  if (ops.pageLabels) {
    return ops.pageLabels.flatMap((label) => {
      const startIndex = pages.findIndex((p) => p.id === label.startPageId);
      return startIndex < 0 ? [] : [{ ...label, startIndex }];
    });
  }
  const rules: LabelRule[] = [];
  for (const label of inspect ?? []) {
    const startIndex = pages.findIndex(
      (p) => p.kind === "source" && p.source === "base" && p.index === label.startPage,
    );
    if (startIndex < 0) continue;
    rules.push({
      startIndex,
      style: (PAGE_LABEL_STYLES as readonly string[]).includes(label.style)
        ? (label.style as PageLabelStyle)
        : "D",
      prefix: label.prefix.slice(0, MAX_LABEL_PREFIX),
      firstNumber: Math.max(1, label.firstNumber),
    });
  }
  return rules;
}

/** Ranges as ops (page ids), or null for "no labels": the server then keeps the original ones. */
export function rulesToOps(rules: LabelRule[], pages: PageRef[]): PageLabelOps {
  return normalizeRules(rules)
    .filter((rule) => rule.startIndex >= 0 && rule.startIndex < pages.length)
    .slice(0, MAX_LABEL_RULES)
    .map((rule) => ({
      startPageId: pages[rule.startIndex].id,
      style: rule.style,
      prefix: rule.prefix.slice(0, MAX_LABEL_PREFIX),
      firstNumber: Math.max(1, Math.floor(rule.firstNumber)),
    }));
}
