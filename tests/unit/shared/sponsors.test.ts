import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type FeaturedSponsor,
  getActiveFeaturedSponsors,
  partitionSponsorsByTier,
  SPONSOR_LOGO_PUBLIC_DIR,
  SPONSOR_LOGO_REPO_DIR,
  SPONSOR_TIER_DIMENSIONS,
  SPONSORS,
  sponsorHref,
  sponsorLogoUrl,
  sponsorReadmePath,
  toSponsorCard,
} from "../../../packages/shared/src/sponsors.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function makeSponsor(overrides: Partial<FeaturedSponsor> = {}): FeaturedSponsor {
  return {
    login: "acme",
    name: "Acme Corp",
    url: "https://acme.example",
    logo: "acme.svg",
    tier: 150,
    ...overrides,
  };
}

describe("sponsors catalog contract (#1075)", () => {
  it("defines distinct dimensions for the $500 large and $150 standard tiers", () => {
    expect(SPONSOR_TIER_DIMENSIONS[500].width).toBeGreaterThan(SPONSOR_TIER_DIMENSIONS[150].width);
    expect(SPONSOR_TIER_DIMENSIONS[500].height).toBeGreaterThan(
      SPONSOR_TIER_DIMENSIONS[150].height,
    );
  });

  it("commits every configured sponsor logo under apps/landing/public/sponsors/", () => {
    const publicDir = path.join(ROOT, SPONSOR_LOGO_REPO_DIR);
    expect(existsSync(publicDir), `${SPONSOR_LOGO_REPO_DIR} must exist`).toBe(true);

    for (const sponsor of SPONSORS) {
      expect(existsSync(path.join(ROOT, sponsorReadmePath(sponsor.logo)))).toBe(true);
      if (sponsor.logoDark) {
        expect(existsSync(path.join(ROOT, sponsorReadmePath(sponsor.logoDark)))).toBe(true);
      }
      expect(sponsorHref(sponsor.url)).toMatch(/^https?:\/\//);
    }
  });

  it("filters inactive sponsors and orders $500 sponsors ahead of $150 sponsors", () => {
    const list: FeaturedSponsor[] = [
      makeSponsor({ login: "s150-a", tier: 150 }),
      makeSponsor({ login: "lapsed", tier: 500, active: false }),
      makeSponsor({ login: "s500-a", tier: 500 }),
      makeSponsor({ login: "s150-b", tier: 150 }),
      makeSponsor({ login: "s500-b", tier: 500 }),
    ];

    const active = getActiveFeaturedSponsors(list);
    expect(active.map((s) => s.login)).toEqual(["s500-a", "s500-b", "s150-a", "s150-b"]);

    const { large, standard } = partitionSponsorsByTier(active);
    expect(large.map((s) => s.login)).toEqual(["s500-a", "s500-b"]);
    expect(standard.map((s) => s.login)).toEqual(["s150-a", "s150-b"]);
  });

  it("builds normalized cards with shared URLs, repo paths, and tier sizes", () => {
    const card = toSponsorCard(
      makeSponsor({
        login: "bigco",
        name: "BigCo",
        url: "https://bigco.example/home",
        logo: "bigco.svg",
        logoDark: "bigco-dark.svg",
        tier: 500,
      }),
    );

    expect(card).toEqual({
      login: "bigco",
      name: "BigCo",
      href: "https://bigco.example/home",
      logoSrc: `${SPONSOR_LOGO_PUBLIC_DIR}/bigco.svg`,
      logoDarkSrc: `${SPONSOR_LOGO_PUBLIC_DIR}/bigco-dark.svg`,
      readmeLogoSrc: `${SPONSOR_LOGO_REPO_DIR}/bigco.svg`,
      readmeLogoDarkSrc: `${SPONSOR_LOGO_REPO_DIR}/bigco-dark.svg`,
      tier: 500,
      width: SPONSOR_TIER_DIMENSIONS[500].width,
      height: SPONSOR_TIER_DIMENSIONS[500].height,
    });
  });

  it("rejects unsafe sponsor URLs and path traversal in logo filenames", () => {
    expect(() => sponsorHref("javascript:alert(1)")).toThrow(/http/i);
    expect(() => sponsorHref("data:text/html,evil")).toThrow(/http/i);
    expect(() => sponsorHref("/relative/path")).toThrow(/http/i);
    expect(() => sponsorLogoUrl("../secret.svg")).toThrow(/logo filename/i);
    expect(() => sponsorLogoUrl("sub/dir.svg")).toThrow(/logo filename/i);
    expect(() => sponsorLogoUrl("bad.exe")).toThrow(/logo filename/i);
  });
});
