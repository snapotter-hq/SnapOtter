// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const ROOT = path.resolve(__dirname, "../../..");
const LANDING = path.join(ROOT, "apps/landing/src");
const read = (rel: string) => readFileSync(path.join(LANDING, rel), "utf8");

const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");

describe("localized alternatives pages", () => {
  it("translates the category, optional prose, source labels, and section headings", () => {
    const slugPage = read("pages/[...locale]/alternatives/[slug].astro");
    expect(slugPage).toContain(`seoText(locale, \`\${base}:category\`, alt.category)`);
    expect(slugPage).toContain(`seoText(locale, \`\${base}:whatYouDoToday\`, alt.whatYouDoToday)`);
    expect(slugPage).toContain(`seoText(locale, \`\${base}:whyRisky\`, alt.whyRisky)`);
    expect(slugPage).toContain(`seoText(locale, \`\${base}:sources.\${i}.label\`, source.label)`);
    expect(slugPage).toContain('t(locale, "altSlug.whatYouDoToday"');
    expect(slugPage).toContain('t(locale, "altSlug.whyRiskyTitle")');
    expect(slugPage).toContain('t(locale, "altSlug.runItYourself")');
    expect(slugPage).toContain("locale={locale}");
  });

  it("localizes shared landing components used by localized pages", () => {
    expect(read("components/QuickstartBlock.astro")).toContain('t(locale, "quickstart.copyAria")');
    expect(read("components/QuickstartBlock.astro")).toContain('t(locale, "quickstart.copyTitle")');
    expect(read("components/QuickstartBlock.astro")).toContain('t(locale, "quickstart.curlLabel")');
    expect(read("components/QuickstartBlock.astro")).toContain(
      't(locale, "home.quickstart.copied")',
    );
    expect(read("components/EnterpriseCtaBand.astro")).toContain('t(locale, "ctaBand.heading")');
    expect(read("components/EnterpriseCtaBand.astro")).toContain('t(locale, "ctaBand.bookDemo")');
    expect(read("components/EnterpriseCtaBand.astro")).toContain(
      'localizeHref(locale, "/contact")',
    );
    expect(read("components/EnterpriseCtaBand.astro")).toContain(
      'localizeHref(locale, "/enterprise")',
    );
    expect(read("components/FeatureHighlights.astro")).toContain(
      't(locale, "enterprise.deployment.target.airGapped")',
    );
    expect(read("components/Footer.astro")).toContain('t(locale, "footer.badge.featured"');
    expect(read("components/Footer.astro")).toContain('t(locale, "footer.badge.launched"');
  });

  it("has translations for the new alternative fields in every locale", () => {
    const dir = path.join(LANDING, "data/i18n");
    const ids = [
      "alt:smallpdf:category",
      "alt:smallpdf:sources.0.label",
      "alt:tinypng:whatYouDoToday",
      "alt:tinypng:whyRisky",
    ];
    for (const locale of LOCALES) {
      const data = JSON.parse(readFileSync(path.join(dir, `alternatives.${locale}.json`), "utf8"));
      for (const id of ids) {
        expect(data[id]?.text?.trim(), `${locale} is missing ${id}`).toBeTruthy();
      }
    }
  });

  it("localizes breadcrumb landmarks on every localized page", () => {
    for (const rel of [
      "pages/[...locale]/alternatives/[slug].astro",
      "pages/[...locale]/enterprise.astro",
      "pages/[...locale]/tools/index.astro",
      "pages/[...locale]/tools/[section]/index.astro",
    ]) {
      expect(read(rel)).not.toContain('aria-label="Breadcrumb"');
      expect(read(rel)).toContain('aria-label={t(locale, "common.breadcrumb")}');
    }
  });

  it("has translations for the new landing UI strings in every locale", () => {
    const dir = path.join(LANDING, "i18n");
    const keys = [
      "altSlug.whatYouDoToday",
      "altSlug.whyRiskyTitle",
      "altSlug.runItYourself",
      "quickstart.curlLabel",
      "quickstart.copyAria",
      "quickstart.copyTitle",
      "ctaBand.heading",
      "ctaBand.body",
      "ctaBand.bookDemo",
      "ctaBand.seeFeatures",
      "footer.badge.featured",
      "footer.badge.launched",
      "common.breadcrumb",
    ];
    for (const locale of LOCALES) {
      const catalog = JSON.parse(readFileSync(path.join(dir, `${locale}.json`), "utf8"));
      for (const key of keys) {
        expect(catalog[key]?.trim(), `${locale} is missing ${key}`).toBeTruthy();
      }
    }
  });
});
