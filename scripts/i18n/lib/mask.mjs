// scripts/i18n/lib/mask.mjs
import { hash } from "./hash.mjs";

// Ordered so multi-char structures are matched before their sub-parts.
// Each pattern captures the exact substring to hide from the translator.
const FENCE = /(^|\n)(```|~~~)[\s\S]*?\n\2/g; // fenced code blocks
const INLINE = /`[^`\n]+`/g; // inline code spans
// Link/image URL: mask the URL, keep the [text]. The URL may itself contain a
// single level of balanced parentheses (e.g. wikipedia .../Foo_(bar)); match
// runs of non-paren chars and optional (balanced) groups, then the closing paren.
const LINK_URL = /(!?\[[^\]]*\]\()((?:[^()]|\([^()]*\))*)(\))/g;
// {{double}} first so it is captured whole, then {single} interpolation.
const PLACEHOLDER = /\{\{[^{}\n]+\}\}|\{[^{}\n]+\}/g;
// Mask tokens from both layers: docs (⟦DOCSn⟧) and shared (⸤I18Nn⸥). The
// optional fingerprint is absent only on a token from an older batch file.
const MASK_TOKEN = /⟦DOCS\d+(?::[0-9a-f]+)?⟧|⸤I18N\d+(?::[0-9a-f]+)?⸥/g;

// A token carries the index it was assigned from the English source plus a
// short fingerprint of the literal it hides. restore() keys on the fingerprint,
// so a translation that moves a token still restores it to its own span instead
// of the literal at whichever index happened to land there (#5892).
const FP_LEN = 8;
const TOKEN = (i, fp) => `⸤I18N${i}:${fp}⸥`; // uncommon delimiters, restored 1:1
const TOKEN_RE = /⸤I18N\d+(?::[0-9a-f]+)?⸥/g;
const TOKEN_PARTS = /^⸤I18N(\d+)(?::([0-9a-f]+))?⸥$/;
const DOCS_TOKEN_RE = /⟦DOCS\d+(?::([0-9a-f]+))?⟧/g;

/**
 * Short, stable fingerprint of a masked literal.
 * @param {string} value
 * @returns {string}
 */
export function fingerprint(value) {
  return hash(String(value)).slice(0, FP_LEN);
}

/**
 * Replace protected substrings with opaque, anchored tokens.
 * @param {string} text
 * @returns {{ masked: string, tokens: string[] }}
 */
export function mask(text) {
  const tokens = [];
  const push = (value) => {
    tokens.push(value);
    return TOKEN(tokens.length - 1, fingerprint(value));
  };
  let out = String(text);
  out = out.replace(FENCE, (m) => push(m));
  out = out.replace(INLINE, (m) => push(m));
  out = out.replace(LINK_URL, (_m, open, url, close) => `${open}${push(url)}${close}`);
  out = out.replace(PLACEHOLDER, (m) => push(m));
  return { masked: out, tokens };
}

/**
 * Reinsert masked substrings. Each token resolves through the fingerprint of the
 * literal it carries, so a moved token restores to its own span. A token that is
 * unanchored (an old batch file), invented, or repeated beyond the source's own
 * copies stays in place, and validate() reports the leftover.
 * @param {string} masked
 * @param {string[]} tokens
 * @returns {string}
 */
export function restore(masked, tokens) {
  const byFp = new Map();
  const budget = new Map();
  for (const value of tokens) {
    const fp = fingerprint(value);
    if (!byFp.has(fp)) byFp.set(fp, value);
    budget.set(fp, (budget.get(fp) ?? 0) + 1);
  }
  return String(masked).replace(TOKEN_RE, (t) => {
    const m = t.match(TOKEN_PARTS);
    if (!m?.[2]) return t; // unanchored: never guess by arrival order
    const index = Number(m[1]);
    const fp = m[2];
    const exact = tokens[index];
    const literal = exact !== undefined && fingerprint(exact) === fp ? exact : byFp.get(fp);
    if (literal === undefined) return t; // invented: no literal carries this print
    const left = budget.get(fp) ?? 0;
    if (left <= 0) return t; // more copies than the source had
    budget.set(fp, left - 1);
    return literal;
  });
}

/**
 * Count structural elements, used by the validator to prove nothing was lost.
 * @param {string} text
 * @returns {{ fences: number, inlineCode: number, links: number, placeholders: number }}
 */
export function countStructures(text) {
  const s = String(text);
  const count = (re) => (s.match(re) || []).length;
  return {
    fences: count(FENCE),
    inlineCode: count(INLINE),
    links: count(LINK_URL),
    placeholders: count(PLACEHOLDER),
  };
}

/**
 * Count prose blocks (paragraphs, headings, list runs) in a markdown unit.
 * Fenced blocks and mask tokens become block boundaries, so a fenced example
 * never glues the paragraph above it to the one below: dropping the sentence
 * that introduces a fenced block leaves an empty block where it was (#5715).
 * @param {string} text
 * @returns {number}
 */
export function countParagraphs(text) {
  return String(text)
    .replace(/\r\n/g, "\n")
    .replace(FENCE, "\n\n")
    .replace(MASK_TOKEN, "\n\n")
    .split(/\n[ \t]*\n+/)
    .filter((block) => block.trim().length > 0).length;
}

export { DOCS_TOKEN_RE, TOKEN_RE };
