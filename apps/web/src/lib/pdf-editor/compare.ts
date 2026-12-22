import { isCjkChar } from "./text-search";

/*
 * Word-level text comparison of two pages. Pure: the page text comes from
 * assemblePageText, the browser glue that turns ranges into boxes lives in
 * compare-pages.ts.
 */

export interface TextRun {
  str: string;
  /** Text space -> PDF user space, font size included. */
  transform: readonly [number, number, number, number, number, number];
  /** Advance of the whole run in user space. */
  width: number;
}

export interface RunSpan {
  /** Index into the runs passed to assemblePageText. */
  run: number;
  /** Character range of the run's text inside the page text. */
  start: number;
  end: number;
}

export interface PageText {
  text: string;
  spans: RunSpan[];
}

/** A gap wider than this share of the font size separates two words. */
const WORD_GAP = 0.15;

/**
 * Join pdf.js text runs into one string. pdf.js reports a space as its own
 * run only sometimes, and a word can arrive in several runs, so a space goes
 * in where the next run starts clear of where the previous one ended.
 */
export function assemblePageText(runs: readonly TextRun[]): PageText {
  let text = "";
  const spans: RunSpan[] = [];
  let prev: TextRun | null = null;
  runs.forEach((run, index) => {
    if (run.str === "") return;
    if (prev && text !== "" && !/\s$/.test(text) && !/^\s/.test(run.str)) {
      const [a, b, c, d, e, f] = prev.transform;
      const length = Math.hypot(a, b) || 1;
      const endX = e + (a / length) * prev.width;
      const endY = f + (b / length) * prev.width;
      const size = Math.hypot(c, d) || 1;
      const gap = Math.hypot(run.transform[4] - endX, run.transform[5] - endY);
      if (gap > WORD_GAP * size) text += " ";
    }
    const start = text.length;
    text += run.str;
    spans.push({ run: index, start, end: text.length });
    prev = run;
  });
  return { text, spans };
}

export interface Token {
  text: string;
  /** Character range in the source text. */
  start: number;
  end: number;
}

/**
 * Words are runs of non-space characters; every CJK, kana and Hangul
 * character is a token of its own because those scripts have no spaces.
 */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let wordStart = -1;
  const flush = (end: number) => {
    if (wordStart >= 0) tokens.push({ text: text.slice(wordStart, end), start: wordStart, end });
    wordStart = -1;
  };
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) ?? 0;
    const char = String.fromCodePoint(cp);
    const next = i + char.length;
    if (/\s/u.test(char)) {
      flush(i);
    } else if (isCjkChar(char)) {
      flush(i);
      tokens.push({ text: char, start: i, end: next });
    } else if (wordStart < 0) {
      wordStart = i;
    }
    i = next;
  }
  flush(text.length);
  return tokens;
}

/** Comparison key of a token: compatibility forms (ligatures, full-width) fold together. */
function tokenKey(token: Token): string {
  return token.text.normalize("NFKC");
}

export interface Segment {
  /** Token ranges, end exclusive. An empty range is a pure insertion or deletion. */
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

/** Past this many table cells the unmatched middle is reported as one replacement. */
export const MAX_LCS_CELLS = 6_000_000;

/**
 * Longest-common-subsequence diff of two token lists: the regions that differ,
 * in order. A shared prefix and suffix are trimmed first, which also keeps the
 * table small for the usual one-edit page.
 */
export function diffKeys(a: readonly string[], b: readonly string[]): Segment[] {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ha = a.length;
  let hb = b.length;
  while (ha > lo && hb > lo && a[ha - 1] === b[hb - 1]) {
    ha--;
    hb--;
  }
  const n = ha - lo;
  const m = hb - lo;
  if (n === 0 && m === 0) return [];
  if (n === 0 || m === 0 || (n + 1) * (m + 1) > MAX_LCS_CELLS) {
    return [{ aStart: lo, aEnd: ha, bStart: lo, bEnd: hb }];
  }

  // lcs[i][j] = length of the LCS of a[lo+i..ha) and b[lo+j..hb).
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[lo + i] === b[lo + j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  const segments: Segment[] = [];
  let open: Segment | null = null;
  let i = 0;
  let j = 0;
  const close = () => {
    if (open) segments.push(open);
    open = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[lo + i] === b[lo + j]) {
      close();
      i++;
      j++;
      continue;
    }
    open ??= { aStart: lo + i, aEnd: lo + i, bStart: lo + j, bEnd: lo + j };
    if (j >= m || (i < n && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
      i++;
      open.aEnd = lo + i;
    } else {
      j++;
      open.bEnd = lo + j;
    }
  }
  close();
  return segments;
}

export interface CharRange {
  start: number;
  end: number;
}

export type HunkKind = "insert" | "delete" | "replace";

export interface TextHunk {
  kind: HunkKind;
  /** Removed text and its place in page A; null for an insertion. */
  deleted: string;
  a: CharRange | null;
  /** Added text and its place in page B; null for a deletion. */
  inserted: string;
  b: CharRange | null;
  /** The word next to the change on the side that has no text for it, to point at. */
  aAnchor: CharRange | null;
  bAnchor: CharRange | null;
  /** Unchanged words around the change, for the list. */
  before: string;
  after: string;
}

const CONTEXT_WORDS = 4;

function range(tokens: readonly Token[], from: number, to: number): CharRange | null {
  if (from >= to) return null;
  return { start: tokens[from].start, end: tokens[to - 1].end };
}

function anchor(tokens: readonly Token[], at: number): CharRange | null {
  const token = tokens[at] ?? tokens[at - 1];
  return token ? { start: token.start, end: token.end } : null;
}

function slice(text: string, r: CharRange | null): string {
  return r ? text.slice(r.start, r.end).replace(/\s+/g, " ") : "";
}

/** The word-level differences between two page texts, in reading order. */
export function diffText(textA: string, textB: string): TextHunk[] {
  const ta = tokenize(textA);
  const tb = tokenize(textB);
  const segments = diffKeys(ta.map(tokenKey), tb.map(tokenKey));
  return segments.map((s) => {
    const a = range(ta, s.aStart, s.aEnd);
    const b = range(tb, s.bStart, s.bEnd);
    const before = range(ta, Math.max(0, s.aStart - CONTEXT_WORDS), s.aStart);
    const after = range(ta, s.aEnd, Math.min(ta.length, s.aEnd + CONTEXT_WORDS));
    return {
      kind: a && b ? "replace" : a ? "delete" : "insert",
      deleted: slice(textA, a),
      a,
      inserted: slice(textB, b),
      b,
      aAnchor: a ? null : anchor(ta, s.aStart),
      bAnchor: b ? null : anchor(tb, s.bStart),
      before: slice(textA, before),
      after: slice(textA, after),
    };
  });
}
