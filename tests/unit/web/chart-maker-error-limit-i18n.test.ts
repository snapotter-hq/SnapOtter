/**
 * #5732: MAX_CHART_DATA_POINTS is a runtime limit (#4383), so the translated
 * CHART_DATA_INVALID reason must not name a fixed row count. The old sentence
 * said "up to 100 rows" in every locale, which contradicts a server with a
 * raised or unlimited cap. The API's English `error` still names the real
 * limit for callers; this reason only needs the row shape.
 *
 * #5746: the tool catalog copy had the same stale "up to 100 rows". The card
 * description in `TOOLS[]` and every locale's `tools.chart-maker.description`
 * must not name a row count either, since an operator can raise the cap.
 */

import { en, loadTranslations, SUPPORTED_LOCALES, TOOLS } from "@snapotter/shared";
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

describe("chart-maker catalog description under a configurable cap (#5746)", () => {
  const catalog = () => TOOLS.find((tool) => tool.id === "chart-maker")?.description;

  it("states no numeric row limit in the shared catalog", () => {
    expect(
      catalog(),
      "the TOOLS[] description names a numeric data limit, which MAX_CHART_DATA_POINTS can change",
    ).not.toMatch(/\d{2,}/);
  });

  it("keeps the chart-type summary in the shared catalog", () => {
    expect(catalog()).toMatch(/bar/i);
    expect(catalog()).toMatch(/line/i);
    expect(catalog()).toMatch(/pie/i);
  });

  it("matches the English card description", () => {
    expect(en.tools["chart-maker"].description).toBe(catalog());
  });

  it("states no numeric row limit in any locale", async () => {
    const descriptions: [string, string][] = [["en", en.tools["chart-maker"].description]];
    for (const locale of SUPPORTED_LOCALES.filter((entry) => entry.code !== "en")) {
      const translations = await loadTranslations(locale.code);
      descriptions.push([locale.code, translations.tools["chart-maker"].description]);
    }

    for (const [code, description] of descriptions) {
      expect(
        description,
        `locale "${code}" names a numeric data limit, which MAX_CHART_DATA_POINTS can change`,
      ).not.toMatch(/\d{2,}/);
    }
  });
});
