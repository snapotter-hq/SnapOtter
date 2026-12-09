/**
 * #5732: MAX_CHART_DATA_POINTS is a runtime limit (#4383), so the translated
 * CHART_DATA_INVALID reason must not name a fixed row count. The old sentence
 * said "up to 100 rows" in every locale, which contradicts a server with a
 * raised or unlimited cap. The API's English `error` still names the real
 * limit for callers; this reason only needs the row shape.
 */

import { en, loadTranslations, SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

describe("CHART_DATA_INVALID reason under a configurable cap (#5732)", () => {
  it("does not hardcode a numeric row limit in any locale", async () => {
    const reasons: [string, string][] = [["en", en.errors.codes.CHART_DATA_INVALID]];
    for (const locale of SUPPORTED_LOCALES.filter((entry) => entry.code !== "en")) {
      const translations = await loadTranslations(locale.code);
      reasons.push([locale.code, translations.errors.codes.CHART_DATA_INVALID]);
    }

    for (const [code, reason] of reasons) {
      expect(
        reason,
        `locale "${code}" names a numeric data limit, which MAX_CHART_DATA_POINTS can change`,
      ).not.toMatch(/\d{2,}/);
    }
  });

  it("still tells the user the row shape the parser needs", () => {
    expect(en.errors.codes.CHART_DATA_INVALID).toMatch(/label/i);
    expect(en.errors.codes.CHART_DATA_INVALID).toMatch(/number/i);
  });
});
