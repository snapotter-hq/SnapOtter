/*
 * Literal text matching for find and replace, mirroring the server's
 * pdfedit_redact.match_ranges so the preview finds what a save replaces:
 * whitespace runs equal one space, case folds unless asked not to, and whole
 * words treat CJK, Kana and Hangul characters as boundaries of their own
 * (those scripts are written without spaces).
 */

export interface MatchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

// Han, Hiragana, Katakana and Hangul blocks, as pdfedit_fonts._RANGES lists them.
const CJK_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x3040, 0x309f],
  [0x30a0, 0x30ff],
  [0x31f0, 0x31ff],
  [0xac00, 0xd7af],
  [0x1100, 0x11ff],
  [0x3130, 0x318f],
  [0x2e80, 0x2fdf],
  [0x3000, 0x303f],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
  [0xff00, 0xffef],
  [0x20000, 0x2fa1f],
];

export function isCjkChar(c: string): boolean {
  const cp = c.codePointAt(0) ?? 0;
  return CJK_RANGES.some(([start, end]) => cp >= start && cp <= end);
}

/** Word characters for whole-word matching; combining marks belong to their word. */
export function isWordChar(c: string): boolean {
  if (/\p{M}/u.test(c)) return true;
  return /[\p{L}\p{N}_]/u.test(c) && !isCjkChar(c);
}

/**
 * Comparison form of one character: NFD, plus case folding when case does
 * not matter. JavaScript has no full case folding, so the expansions Python's
 * casefold makes that toLowerCase does not (sharp s, final sigma) are added,
 * and both Turkish i forms map to plain i like the server.
 */
export function foldChar(c: string, caseSensitive: boolean): string {
  if (caseSensitive) return c.normalize("NFD");
  const lower = c
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ς/g, "σ")
    .replace(/ſ/g, "s")
    .normalize("NFD");
  return lower.replace(/i̇/g, "i").replace(/ı/g, "i");
}

function fold(text: string, caseSensitive: boolean): string {
  let out = "";
  for (const c of text) out += foldChar(c, caseSensitive);
  return out;
}

/** [start, end) code-unit ranges into `text` of each non-overlapping match of `query`. */
export function matchRanges(
  text: string,
  query: string,
  options: MatchOptions,
): Array<[number, number]> {
  const needle = fold(query.split(/\s+/).filter(Boolean).join(" "), options.caseSensitive);
  if (!needle) return [];
  // Build the haystack and, per haystack code unit, the text index it came from.
  let hay = "";
  const owner: number[] = [];
  const ends: number[] = [];
  let lastSpace = false;
  let index = 0;
  for (const raw of text) {
    const start = index;
    index += raw.length;
    let c = raw;
    if (/\s/.test(c)) {
      if (lastSpace) continue;
      c = " ";
      lastSpace = true;
    } else {
      lastSpace = false;
    }
    const folded = foldChar(c, options.caseSensitive);
    hay += folded;
    for (let k = 0; k < folded.length; k++) {
      owner.push(start);
      ends.push(index);
    }
  }
  const out: Array<[number, number]> = [];
  const first = firstChar(needle);
  const last = lastChar(needle);
  let at = hay.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length;
    const ok =
      !options.wholeWord ||
      (!(isWordChar(first) && at > 0 && isWordChar(charBefore(hay, at))) &&
        !(isWordChar(last) && end < hay.length && isWordChar(charAt(hay, end))));
    if (ok) {
      out.push([owner[at], ends[end - 1]]);
      at = hay.indexOf(needle, end);
    } else {
      at = hay.indexOf(needle, at + 1);
    }
  }
  return out;
}

function charAt(s: string, index: number): string {
  return String.fromCodePoint(s.codePointAt(index) ?? 0);
}

/** The code point ending just before `index`. */
function charBefore(s: string, index: number): string {
  const low = s.charCodeAt(index - 1);
  if (index >= 2 && low >= 0xdc00 && low <= 0xdfff) return s.slice(index - 2, index);
  return s.charAt(index - 1);
}

function firstChar(s: string): string {
  return charAt(s, 0);
}

function lastChar(s: string): string {
  return charBefore(s, s.length);
}

/** `text` with every match of `find` replaced, plus how many were replaced. */
export function replaceMatches(
  text: string,
  find: string,
  replacement: string,
  options: MatchOptions,
): { text: string; count: number } {
  const ranges = matchRanges(text, find, options);
  if (ranges.length === 0) return { text, count: 0 };
  let out = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    out += text.slice(cursor, start) + replacement;
    cursor = end;
  }
  return { text: out + text.slice(cursor), count: ranges.length };
}
