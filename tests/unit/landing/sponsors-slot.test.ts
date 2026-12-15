import { readFileSync } from "node:fs";
import path from "node:path";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const LANDING = path.join(ROOT, "apps/landing/src");
const I18N_DIR = path.join(LANDING, "i18n");

const KEYS = [
  "home.sponsors.title",
  "home.sponsors.subtitle",
  "home.sponsors.emptyTitle",
  "home.sponsors.emptySubtitle",
  "home.sponsors.cta",
] as const;

function catalog(locale: string): Record<string, string> {
  return JSON.parse(readFileSync(path.join(I18N_DIR, `${locale}.json`), "utf-8")) as Record<
    string,
    string
  >;
}

const en = catalog("en");
const locales = SUPPORTED_LOCALES.map((l) => l.code);

describe("landing sponsors slot (#1075)", () => {
  it("mounts SponsorLogos inside OpenSource.astro", () => {
    const openSource = readFileSync(path.join(LANDING, "components/OpenSource.astro"), "utf-8");
    expect(openSource).toContain("import SponsorLogos from");
    expect(openSource).toContain("<SponsorLogos");
  });

  it("reads the shared sponsors catalog, splits tiers, and preserves heading order and AA palette rules", () => {
    const src = readFileSync(path.join(LANDING, "components/SponsorLogos.astro"), "utf-8");
    expect(src).toContain("getActiveFeaturedSponsors");
    expect(src).toContain("partitionSponsorsByTier");
    expect(src).toContain("toSponsorCard");
    expect(src).toContain('id="sponsors"');
    expect(src).toContain("<h3");

    // Otter palette AA rules (#557): no raw vivid primary on text, no opacity
    // modifiers on text classes, and no colored left borders.
    expect(src).not.toMatch(/\btext-primary(?:\s|"|')/);
    expect(src).not.toMatch(/\btext-[a-z-]+\/\d+/);
    expect(src).not.toMatch(/\bborder-l-/);
    expect(src).toContain("text-primary-ink");
  });

  it("covers all 21 supported locales", () => {
    expect(locales).toHaveLength(21);
  });

  it.each(KEYS)("en.json defines %s", (key) => {
    expect(en[key]?.trim()).toBeTruthy();
  });

  it.each(locales.filter((l) => l !== "en"))("%s translates every sponsor slot key", (locale) => {
    const strings = catalog(locale);
    for (const key of KEYS) {
      expect(strings[key]?.trim(), `${locale} missing ${key}`).toBeTruthy();
      expect(strings[key], `${locale} still uses English for ${key}`).not.toBe(en[key]);
    }

    // AGENTS.md locale punctuation rules
    if (locale === "th") {
      for (const key of KEYS) {
        expect(strings[key].endsWith(".")).toBe(false);
      }
    }
    if (locale === "hi") {
      expect(strings["home.sponsors.subtitle"].endsWith("।")).toBe(true);
      expect(strings["home.sponsors.emptySubtitle"].endsWith("।")).toBe(true);
    }
  });
});
