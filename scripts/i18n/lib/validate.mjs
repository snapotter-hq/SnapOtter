// scripts/i18n/lib/validate.mjs
import { countParagraphs, countStructures, DOCS_TOKEN_RE, TOKEN_RE } from "./mask.mjs";

// The docs layer restores its tokens after this validator runs, so compare their
// fingerprints here. A token moved with its span keeps its fingerprint and
// passes; an invented, duplicated, or legacy unanchored one does not (#5892).
// Returns null when an unanchored token is present.
function docsFingerprints(text) {
  const counts = new Map();
  for (const match of String(text).matchAll(DOCS_TOKEN_RE)) {
    const fp = match[1];
    if (!fp) return null;
    counts.set(fp, (counts.get(fp) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fp, n]) => `${fp}:${n}`)
    .join(" ");
}

/**
 * Assert that the translated text preserved the source's markdown structure.
 * Runs on the FINAL (restored) translation, so no mask tokens should remain.
 * @param {string} source
 * @param {string} translated
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validate(source, translated) {
  const errors = [];
  const a = countStructures(source);
  const b = countStructures(translated);
  for (const key of /** @type {const} */ (["fences", "inlineCode", "links", "placeholders"])) {
    if (a[key] !== b[key]) errors.push(`${key} count changed: ${a[key]} -> ${b[key]}`);
  }
  // Structure counts miss a dropped prose paragraph, which changes none of them.
  // Compare block counts so a translation cannot silently omit a sentence (#5715).
  const sourceParagraphs = countParagraphs(source);
  const translatedParagraphs = countParagraphs(translated);
  if (sourceParagraphs !== translatedParagraphs) {
    errors.push(`paragraph count changed: ${sourceParagraphs} -> ${translatedParagraphs}`);
  }
  // Tokens carry a fingerprint of the literal they hide, so restore() maps each
  // one back to its own span even when the translation moves it. An invented
  // token, a token repeated more often than the source had it, or a token from
  // an older unanchored batch file has no matching literal and is left in place;
  // the check below reports it (#5892).
  TOKEN_RE.lastIndex = 0;
  if (TOKEN_RE.test(translated)) errors.push("unrestored mask token remained in output");
  const sourceDocs = docsFingerprints(source) ?? "";
  const translatedDocs = docsFingerprints(translated);
  if (translatedDocs === null) {
    errors.push("unanchored docs mask token remained in output");
  } else if (translatedDocs !== sourceDocs) {
    errors.push("docs mask token set changed");
  }
  return { ok: errors.length === 0, errors };
}
