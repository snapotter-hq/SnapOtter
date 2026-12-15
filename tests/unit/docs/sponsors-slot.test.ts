import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { afterEach, describe, expect, it } from "vitest";
import { EN, t } from "../../../apps/docs/.vitepress/i18n/ui.mjs";
import {
  copySponsorLogos,
  resolveSponsorAsset,
} from "../../../apps/docs/.vitepress/sponsors-assets.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const DOCS_THEME = path.join(ROOT, "apps/docs/.vitepress/theme");

const KEYS = [
  "home.sponsors.title",
  "home.sponsors.subtitle",
  "home.sponsors.emptyTitle",
  "home.sponsors.emptySubtitle",
  "home.sponsors.cta",
] as const;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("docs sponsors slot (#1075)", () => {
  it("mounts SponsorLogos inside DocsHome.vue", () => {
    const docsHome = readFileSync(path.join(DOCS_THEME, "DocsHome.vue"), "utf-8");
    expect(docsHome).toContain('import SponsorLogos from "./SponsorLogos.vue"');
    expect(docsHome).toContain("<SponsorLogos");
  });

  it("renders tier-aware slots with shared helpers, proper heading level, and AA contrast", () => {
    const src = readFileSync(path.join(DOCS_THEME, "SponsorLogos.vue"), "utf-8");
    expect(src).toContain("getActiveFeaturedSponsors");
    expect(src).toContain("partitionSponsorsByTier");
    expect(src).toContain("toSponsorCard");
    expect(src).toContain("<h2");
    expect(src).toContain("logoDarkSrc");
    expect(src).not.toMatch(/border-left:/);
    // Uses AA-compliant brand ink on light (#A85518) and dark (#F0A766)
    expect(src).toContain("#A85518");
    expect(src).toContain("#F0A766");
  });

  it("defines English strings and localized overrides for all 20 non-English locales", () => {
    const nonEn = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");
    expect(nonEn).toHaveLength(20);

    for (const key of KEYS) {
      expect(EN[key as keyof typeof EN]?.trim()).toBeTruthy();
      for (const locale of nonEn) {
        const localized = t(locale, key);
        expect(localized?.trim(), `${locale} missing ${key}`).toBeTruthy();
        expect(localized, `${locale} fell back to English for ${key}`).not.toBe(
          EN[key as keyof typeof EN],
        );
      }
    }
  });

  it("copies committed sponsor SVGs to docs outDir and skips dotfiles like .gitkeep", async () => {
    const src = mkdtempSync(path.join(tmpdir(), "sponsors-src-"));
    const out = mkdtempSync(path.join(tmpdir(), "sponsors-out-"));
    dirs.push(src, out);

    writeFileSync(path.join(src, ".gitkeep"), "");
    writeFileSync(path.join(src, "acme.svg"), "<svg/>");

    await copySponsorLogos(out, src);

    expect(existsSync(path.join(out, "sponsors", "acme.svg"))).toBe(true);
    expect(existsSync(path.join(out, "sponsors", ".gitkeep"))).toBe(false);
  });

  it("blocks path traversal when resolving dev-server sponsor asset URLs", () => {
    const src = mkdtempSync(path.join(tmpdir(), "sponsors-dev-"));
    dirs.push(src);
    mkdirSync(src, { recursive: true });
    writeFileSync(path.join(src, "acme.svg"), "<svg/>");

    expect(resolveSponsorAsset("/sponsors/acme.svg", src)).toBe(path.join(src, "acme.svg"));
    expect(resolveSponsorAsset("/sponsors/../secret.svg", src)).toBeNull();
    expect(resolveSponsorAsset("/sponsors/%2e%2e/secret.svg", src)).toBeNull();
    expect(resolveSponsorAsset("/sponsors/missing.svg", src)).toBeNull();
  });
});
