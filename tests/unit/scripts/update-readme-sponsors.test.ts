import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  renderSponsorsBlock,
  replaceSponsorsBlock,
  selectFeaturedSponsors,
  selectSponsors,
} from "../../../scripts/update-readme-sponsors.mjs";

function node(login: string, createdAt: string, extra: Record<string, unknown> = {}) {
  return {
    createdAt,
    privacyLevel: "PUBLIC",
    sponsorEntity: { login, name: null },
    ...extra,
  };
}

describe("selectSponsors", () => {
  it("keeps lapsed sponsors and orders everyone by when they first sponsored", () => {
    const sponsors = selectSponsors([
      node("dominic427", "2026-09-11T08:49:40Z", { isActive: true }),
      node("kkwpsi", "2026-06-08T19:43:55Z", { isActive: false }),
      node("highb", "2026-08-30T04:17:49Z", { isActive: true }),
    ]);
    expect(sponsors.map((s: { login: string }) => s.login)).toEqual([
      "kkwpsi",
      "highb",
      "dominic427",
    ]);
  });

  it("leaves private sponsorships out", () => {
    const sponsors = selectSponsors([
      node("highb", "2026-08-30T04:17:49Z"),
      node("zakka258", "2026-09-25T07:18:23Z", { privacyLevel: "PRIVATE" }),
    ]);
    expect(sponsors.map((s: { login: string }) => s.login)).toEqual(["highb"]);
  });

  it("lists someone who sponsored more than once a single time, at their first date", () => {
    const sponsors = selectSponsors([
      node("highb", "2026-08-30T04:17:49Z"),
      node("kkwpsi", "2026-09-20T00:00:00Z"),
      node("kkwpsi", "2026-06-08T19:43:55Z"),
    ]);
    expect(sponsors.map((s: { login: string }) => s.login)).toEqual(["kkwpsi", "highb"]);
  });

  it("keeps the earliest date when the earlier sponsorship comes first", () => {
    const sponsors = selectSponsors([
      node("kkwpsi", "2026-06-08T19:43:55Z"),
      node("highb", "2026-08-30T04:17:49Z"),
      node("kkwpsi", "2026-09-20T00:00:00Z"),
    ]);
    expect(sponsors.map((s: { login: string }) => s.login)).toEqual(["kkwpsi", "highb"]);
  });

  // GitHub keeps showing a public sponsorship publicly, so one is enough to list
  // someone, dated by their earliest public sponsorship.
  it("lists a sponsor who has both public and private sponsorships", () => {
    const sponsors = selectSponsors([
      node("highb", "2026-08-01T00:00:00Z"),
      node("mixed", "2026-06-01T00:00:00Z", { privacyLevel: "PRIVATE" }),
      node("mixed", "2026-09-01T00:00:00Z"),
    ]);
    expect(sponsors.map((s: { login: string }) => s.login)).toEqual(["highb", "mixed"]);
  });

  it("uses the display name when there is one and falls back to the login", () => {
    const [named, bare] = selectSponsors([
      {
        ...node("CSP-Tom", "2026-09-08T17:52:39Z"),
        sponsorEntity: { login: "CSP-Tom", name: "Tom" },
      },
      node("highb", "2026-09-09T00:00:00Z"),
    ]);
    expect(named.name).toBe("Tom");
    expect(bare.name).toBe("highb");
  });

  it("skips sponsor entities GitHub returns empty, such as a deleted account", () => {
    const sponsors = selectSponsors([
      node("highb", "2026-08-30T04:17:49Z"),
      { createdAt: "2026-07-01T00:00:00Z", privacyLevel: "PUBLIC", sponsorEntity: null },
    ]);
    expect(sponsors.map((s: { login: string }) => s.login)).toEqual(["highb"]);
  });
});

describe("renderSponsorsBlock", () => {
  it("renders an avatar row and a handle row", () => {
    const block = renderSponsorsBlock([
      { login: "kkwpsi", name: "Karol" },
      { login: "highb", name: "Brandon High" },
    ]);
    expect(block).toContain(
      '<a href="https://github.com/kkwpsi"><img src="https://github.com/kkwpsi.png?size=72" width="72" height="72" alt="Karol"></a>',
    );
    expect(block).toContain(
      '<a href="https://github.com/kkwpsi">@kkwpsi</a> &nbsp;&middot;&nbsp; <a href="https://github.com/highb">@highb</a>',
    );
  });

  // Display names are whatever the sponsor typed into their GitHub profile.
  it("escapes the display name before it lands in the alt attribute", () => {
    const block = renderSponsorsBlock([{ login: "evil", name: '"><script>x</script>' }]);
    expect(block).toContain('alt="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"');
    expect(block).not.toContain("<script>");
  });

  it("refuses an empty list rather than wiping the README block", () => {
    expect(() => renderSponsorsBlock([])).toThrow(/no public sponsors/i);
  });
});

describe("replaceSponsorsBlock", () => {
  const readme = "intro\n<!-- sponsors -->\nold\n<!-- sponsors -->\noutro\n";

  it("swaps only what sits between the markers", () => {
    expect(replaceSponsorsBlock(readme, "new")).toBe(
      "intro\n<!-- sponsors -->\nnew\n<!-- sponsors -->\noutro\n",
    );
  });

  it("fails when the markers are missing instead of writing nothing", () => {
    expect(() => replaceSponsorsBlock("no markers here", "new")).toThrow(/markers/);
  });

  it("fails when only one marker is left", () => {
    expect(() => replaceSponsorsBlock("intro\n<!-- sponsors -->\nold\n", "new")).toThrow(/markers/);
  });

  // The workflow opens a PR whenever README.md changes, so a second pass with the
  // same sponsors must be a no-op or it would churn a PR every day.
  it("is idempotent", () => {
    const once = replaceSponsorsBlock(readme, "new");
    expect(replaceSponsorsBlock(once, "new")).toBe(once);
  });

  it("finds the paired markers in the real README", () => {
    const real = readFileSync(path.resolve(process.cwd(), "README.md"), "utf8");
    expect(() => replaceSponsorsBlock(real, "new")).not.toThrow();
  });
});

describe("selectFeaturedSponsors (#1075)", () => {
  const configured = [
    {
      login: "Tier150Co",
      name: "Tier 150 Co",
      url: "https://tier150.example",
      logo: "tier150.svg",
      tier: 150 as const,
      active: true,
    },
    {
      login: "Tier500Co",
      name: "Tier 500 Co",
      url: "https://tier500.example",
      logo: "tier500.svg",
      tier: 500 as const,
      active: true,
    },
  ];

  it("keeps active $500 and $150 sponsors ordered $500 first, matching logins case-insensitively", () => {
    const featured = selectFeaturedSponsors(configured, [
      node("tier150co", "2026-10-01T00:00:00Z", {
        isActive: true,
        tier: { monthlyPriceInDollars: 150, isOneTime: false },
      }),
      node("tier500co", "2026-10-02T00:00:00Z", {
        isActive: true,
        tier: { monthlyPriceInDollars: 500, isOneTime: false },
      }),
    ]);

    expect(featured.map((s: { login: string; tier: number }) => [s.login, s.tier])).toEqual([
      ["Tier500Co", 500],
      ["Tier150Co", 150],
    ]);
  });

  it("removes lapsed sponsors once GitHub marks isActive false", () => {
    const warn = vi.fn();
    const featured = selectFeaturedSponsors(
      configured,
      [
        node("tier500co", "2026-09-01T00:00:00Z", {
          isActive: false,
          tier: { monthlyPriceInDollars: 500, isOneTime: false },
        }),
        node("tier150co", "2026-10-01T00:00:00Z", {
          isActive: true,
          tier: { monthlyPriceInDollars: 150, isOneTime: false },
        }),
      ],
      { warn },
    );

    expect(featured.map((s: { login: string }) => s.login)).toEqual(["Tier150Co"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Tier500Co"));
  });

  it("downgrades $500 to $150 or drops below $150 when tier changes on GitHub", () => {
    const warn = vi.fn();
    const featured = selectFeaturedSponsors(
      configured,
      [
        node("tier500co", "2026-10-01T00:00:00Z", {
          isActive: true,
          tier: { monthlyPriceInDollars: 150, isOneTime: false },
        }),
        node("tier150co", "2026-10-01T00:00:00Z", {
          isActive: true,
          tier: { monthlyPriceInDollars: 10, isOneTime: false },
        }),
      ],
      { warn },
    );

    expect(featured.map((s: { login: string; tier: number }) => [s.login, s.tier])).toEqual([
      ["Tier500Co", 150],
    ]);
    expect(warn).toHaveBeenCalled();
  });

  it("promotes $150 to $500 and warns when sponsor upgrades on GitHub", () => {
    const warn = vi.fn();
    const featured = selectFeaturedSponsors(
      [configured[0]],
      [
        node("tier150co", "2026-10-01T00:00:00Z", {
          isActive: true,
          tier: { monthlyPriceInDollars: 500, isOneTime: false },
        }),
      ],
      { warn },
    );

    expect(featured.map((s: { login: string; tier: number }) => [s.login, s.tier])).toEqual([
      ["Tier150Co", 500],
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("upgraded to $500/mo"));
  });

  it("keeps configured sponsors not present in GitHub nodes (direct invoice) and warns on unconfigured $150+ sponsors", () => {
    const warn = vi.fn();
    const featured = selectFeaturedSponsors(
      [
        {
          login: "direct-co",
          name: "Direct Co",
          url: "https://direct.example",
          logo: "direct.svg",
          tier: 500 as const,
          active: true,
        },
      ],
      [
        node("newbigsponsor", "2026-11-01T00:00:00Z", {
          isActive: true,
          tier: { monthlyPriceInDollars: 500, isOneTime: false },
        }),
      ],
      { warn },
    );

    expect(featured.map((s: { login: string }) => s.login)).toEqual(["direct-co"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("newbigsponsor"));
  });
});

describe("renderSponsorsBlock with featured $150/$500 logos (#1075)", () => {
  it("renders $500 large and $150 standard logos as plain centered imgs without inline styles, and excludes duplicates from avatars", () => {
    const block = renderSponsorsBlock(
      [
        { login: "Tier500Co", name: "Tier 500 Co" },
        { login: "kkwpsi", name: "Karol" },
      ],
      [
        {
          login: "Tier500Co",
          name: 'Big "Co" & Friends',
          url: "https://tier500.example/?a=1&b=2",
          logo: "tier500.svg",
          tier: 500,
          active: true,
        },
        {
          login: "Tier150Co",
          name: "Tier 150 Co",
          url: "https://tier150.example",
          logo: "tier150.svg",
          logoDark: "tier150-dark.svg",
          tier: 150,
          active: true,
        },
      ],
    );

    expect(block).not.toContain("style=");
    expect(block).toContain(
      '<a href="https://tier500.example/?a=1&amp;b=2"><img src="apps/landing/public/sponsors/tier500.svg" width="240" height="72" alt="Big &quot;Co&quot; &amp; Friends"></a>',
    );
    expect(block).toContain(
      '<a href="https://tier150.example"><picture><source media="(prefers-color-scheme: dark)" srcset="apps/landing/public/sponsors/tier150-dark.svg"><img src="apps/landing/public/sponsors/tier150.svg" width="160" height="48" alt="Tier 150 Co"></picture></a>',
    );
    // $500 block appears before $150 block, and both appear before community supporters
    expect(block.indexOf("tier500.svg")).toBeLessThan(block.indexOf("tier150.svg"));
    expect(block.indexOf("tier150.svg")).toBeLessThan(block.indexOf("kkwpsi"));
    // Featured sponsor is not duplicated in lower-tier community avatar row
    expect(block).not.toContain("Tier500Co.png");
    expect(block).toContain("kkwpsi.png?size=72");
  });

  it("allows rendering featured sponsors even when the lower-tier community list is empty", () => {
    const block = renderSponsorsBlock(
      [],
      [
        {
          login: "Tier500Co",
          name: "Tier 500 Co",
          url: "https://tier500.example",
          logo: "tier500.svg",
          tier: 500,
          active: true,
        },
      ],
    );
    expect(block).toContain("apps/landing/public/sponsors/tier500.svg");
    expect(block).not.toContain("made possible by the people below");
  });
});
