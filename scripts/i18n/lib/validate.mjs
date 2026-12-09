// scripts/i18n/lib/validate.mjs
import { countParagraphs, countStructures, TOKEN_RE } from "./mask.mjs";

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
  // Tokens are restored by index before this runs, so a token moved to another
  // span is already in the output and every count still matches: presence is
  // checked, position is not. Order cannot be rejected outright, because a
  // correct translation may move a token along with the word it labels (Hindi
  // and Japanese put the negated object first). The handoff README carries the
  // warning for translators (#5885).
  TOKEN_RE.lastIndex = 0;
  if (TOKEN_RE.test(translated)) errors.push("unrestored mask token remained in output");
  return { ok: errors.length === 0, errors };
}
