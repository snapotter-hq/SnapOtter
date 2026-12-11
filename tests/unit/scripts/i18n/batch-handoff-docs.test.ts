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

// Renumber tokens by order of appearance, the way the first import of #5849
// assigned indices from the localized text instead of the English source.
function renumber(text: string) {
  let n = 0;
  return text.replace(/⸤I18N\d+(:[0-9a-f]{8})⸥/g, (_m, fp) => `⸤I18N${n++}${fp}⸥`);
}

describe("batch handoff README", () => {
  // The Translate step used to promise that import "rejects a unit that drops or
  // reorders" a mask token, which the index restore never did (#5885).
  it("does not claim the import rejects a reordered mask token", () => {
    expect(README).not.toMatch(/rejects a unit that drops or reorders/);
  });

  it("tells translators to copy each token once next to its span and not to edit it", () => {
    expect(README).toMatch(/keep each token next to the span it labels/i);
    expect(README).toMatch(/fingerprint/i);
    expect(README).toMatch(/never renumber a token/i);
  });

  // Anchoring makes a moved token restore to its own literal, so the old
  // README warning that a moved token is not detected no longer applies (#5892).
  it("restores a renumbered token to its own span instead of remapping it", () => {
    const source = "Back up the entire `/data` volume, not just the `snapotter.db` file.";
    const { masked, tokens } = mask(source);
    const [t0, t1] = masked.match(/⸤I18N\d+:[0-9a-f]{8}⸥/g) ?? [];
    // Hindi puts the negated object first, then renumbering hands the /data
    // token index 1. The fingerprint keeps each token attached to its span.
    const translated = renumber(`सिर्फ़ ${t1} फ़ाइल नहीं, पूरे ${t0} वॉल्यूम का बैकअप लें।`);
    const restored = restore(translated, tokens);
    expect(restored).toContain("`snapotter.db` फ़ाइल");
    expect(restored).toContain("`/data` वॉल्यूम");
    expect(validate(source, restored)).toEqual({ ok: true, errors: [] });
  });
});
