// scripts/i18n/lib/hash.mjs
import { createHash } from "node:crypto";

// Mask tokens carry a fingerprint of the literal they hide. The source gate
// hashes the English source, so the token shape must not leak into it: a token
// that gains or loses a fingerprint would otherwise mark every translation
// stale. Strip the fingerprints before hashing (#5892). Restored output never
// contains a mask token, so its hash is unaffected.
const TOKEN_FINGERPRINT = /⸤I18N(\d+):[0-9a-f]+⸥|⟦DOCS(\d+):[0-9a-f]+⟧/g;

/**
 * Stable 12-char hex hash of a source string.
 * CRLF is normalized to LF so line-ending changes never trigger re-translation,
 * and mask-token fingerprints are ignored so the token shape alone never does.
 * @param {string} text
 * @returns {string}
 */
export function hash(text) {
  const normalized = String(text)
    .replace(/\r\n/g, "\n")
    .replace(TOKEN_FINGERPRINT, (_m, i18n, docs) =>
      i18n != null ? `⸤I18N${i18n}⸥` : `⟦DOCS${docs}⟧`,
    );
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 12);
}
