// tests/unit/scripts/i18n/batch-handoff-docs.test.ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { mask, restore } from "../../../../scripts/i18n/lib/mask.mjs";
import { validate } from "../../../../scripts/i18n/lib/validate.mjs";

// Collapsed so assertions match across the README's wrapped lines.
const README = readFileSync(
  fileURLToPath(new URL("../../../../scripts/i18n/README.md", import.meta.url)),
  "utf8",
).replace(/\s+/g, " ");

describe("batch handoff README", () => {
  // The Translate step used to promise that import "rejects a unit that drops or
  // reorders" a mask token. Order is never checked (#5885).
  it("does not claim the import rejects a reordered mask token", () => {
    expect(README).not.toMatch(/rejects a unit that drops or reorders/);
  });

  it("tells translators to keep each token next to its span and warns a moved token is not detected", () => {
    expect(README).toMatch(/keep (?:it|each token) next to the span it labels/i);
    expect(README).toMatch(/does not detect|not detected|cannot detect/i);
  });

  // The README's warning is load-bearing: restore() reinserts tokens by index,
  // so two swapped past each other keep every structure count identical and
  // import clean. If this starts failing, the import gained a real order check
  // and the README warning can go.
  it("accepts two tokens swapped past each other, which is what the README warns about", () => {
    const source = "Back up the entire `/data` volume, not just the `snapotter.db` file.";
    const { tokens } = mask(source);
    const translated = "सिर्फ़ ⸤I18N1⸥ फ़ाइल नहीं, पूरे ⸤I18N0⸥ वॉल्यूम का बैकअप लें।";
    const restored = restore(translated, tokens);
    expect(restored).toContain("`snapotter.db` फ़ाइल");
    expect(validate(source, restored)).toEqual({ ok: true, errors: [] });
  });
});
