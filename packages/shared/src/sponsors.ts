/**
 * Monthly sponsorship tiers that include logo placement across the README,
 * landing page (snapotter.com), and docs site (docs.snapotter.com).
 *
 * - 500: $500/month tier, large logo placement
 * - 150: $150/month tier, standard logo placement
 */
export type SponsorTier = 150 | 500;

export interface FeaturedSponsor {
  /** GitHub account login, used to match sponsorshipsAsMaintainer records. */
  login: string;
  /** Display name used for link accessible names and image alt text. */
  name: string;
  /** Destination URL when clicking the sponsor logo (must be http:// or https://). */
  url: string;
  /** Logo filename committed under apps/landing/public/sponsors/, e.g. "acme.svg". */
  logo: string;
  /** Monthly tier in USD: 150 (standard logo) or 500 (large logo). */
  tier: SponsorTier;
  /**
   * Whether the sponsor placement is currently active. Defaults to true.
   *
   * Lapsed policy: GitHub Sponsors keeps `isActive: true` through the end of
   * the paid billing period and flips `isActive` to `false` once expired.
   * Featured logos ride out the paid month while `isActive` is true, then drop
   * once GitHub marks the sponsorship inactive or when `active` is set to false.
   */
  active?: boolean;
  /** Optional dark-surface logo filename under apps/landing/public/sponsors/. */
  logoDark?: string;
}

export interface SponsorCardModel {
  login: string;
  name: string;
  href: string;
  logoSrc: string;
  logoDarkSrc?: string;
  readmeLogoSrc: string;
  readmeLogoDarkSrc?: string;
  tier: SponsorTier;
  width: number;
  height: number;
}

export const SPONSOR_LOGO_PUBLIC_DIR = "/sponsors";
export const SPONSOR_LOGO_REPO_DIR = "apps/landing/public/sponsors";

export const SPONSOR_TIER_DIMENSIONS: Record<SponsorTier, { width: number; height: number }> = {
  500: { width: 240, height: 72 },
  150: { width: 160, height: 48 },
};

const SAFE_LOGO_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(svg|png|webp)$/;

function assertSafeLogoFilename(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed || trimmed.includes("..") || !SAFE_LOGO_FILENAME.test(trimmed)) {
    throw new Error(`Invalid sponsor logo filename: "${filename}"`);
  }
  return trimmed;
}

/** Validate that a sponsor destination URL uses http: or https:. */
export function sponsorHref(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Sponsor URL must be a valid http/https URL: "${url}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Sponsor URL must use http or https protocol: "${url}"`);
  }
  return trimmed;
}

/** Site-relative public path for landing and docs pages. */
export function sponsorLogoUrl(filename: string): string {
  return `${SPONSOR_LOGO_PUBLIC_DIR}/${assertSafeLogoFilename(filename)}`;
}

/** Repo-relative path rendered by GitHub in README.md. */
export function sponsorReadmePath(filename: string): string {
  return `${SPONSOR_LOGO_REPO_DIR}/${assertSafeLogoFilename(filename)}`;
}

/**
 * Return active $500 and $150 sponsors, ordered $500 first while preserving
 * declaration order within each tier.
 */
export function getActiveFeaturedSponsors(
  sponsors: readonly FeaturedSponsor[] = SPONSORS,
): FeaturedSponsor[] {
  const active = sponsors.filter((sponsor) => sponsor.active !== false);
  for (const sponsor of active) {
    sponsorHref(sponsor.url);
    assertSafeLogoFilename(sponsor.logo);
    if (sponsor.logoDark) assertSafeLogoFilename(sponsor.logoDark);
  }
  return [...active].sort((a, b) => b.tier - a.tier);
}

/** Split featured sponsors into $500 large and $150 standard groups. */
export function partitionSponsorsByTier(sponsors: readonly FeaturedSponsor[]): {
  large: FeaturedSponsor[];
  standard: FeaturedSponsor[];
} {
  const large: FeaturedSponsor[] = [];
  const standard: FeaturedSponsor[] = [];
  for (const sponsor of sponsors) {
    if (sponsor.tier === 500) large.push(sponsor);
    else standard.push(sponsor);
  }
  return { large, standard };
}

/** Build the normalized rendering model shared by README, landing, and docs. */
export function toSponsorCard(sponsor: FeaturedSponsor): SponsorCardModel {
  const dims = SPONSOR_TIER_DIMENSIONS[sponsor.tier];
  return {
    login: sponsor.login,
    name: sponsor.name,
    href: sponsorHref(sponsor.url),
    logoSrc: sponsorLogoUrl(sponsor.logo),
    ...(sponsor.logoDark ? { logoDarkSrc: sponsorLogoUrl(sponsor.logoDark) } : {}),
    readmeLogoSrc: sponsorReadmePath(sponsor.logo),
    ...(sponsor.logoDark ? { readmeLogoDarkSrc: sponsorReadmePath(sponsor.logoDark) } : {}),
    tier: sponsor.tier,
    width: dims.width,
    height: dims.height,
  };
}

/**
 * Single source of truth for $150 and $500 logo-tier sponsors.
 * Commit each logo SVG under apps/landing/public/sponsors/ and add its entry here.
 */
export const SPONSORS: readonly FeaturedSponsor[] = [];
