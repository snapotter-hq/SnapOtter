#!/usr/bin/env node
// Rewrites the README's <!-- sponsors --> block from GitHub Sponsors (issue #1076, #1075).
// Lower-tier public sponsors stay in the community avatar row forever (including
// lapsed one-time sponsors), while private sponsorships are left out. Featured
// $150 and $500 logo sponsors come from packages/shared/src/sponsors.ts and ride
// out their paid billing month until GitHub marks isActive=false. Pure Node, no deps.
//
// Env:
//   SPONSORS_TOKEN   classic PAT with read:user for the sponsored account.
//                    GITHUB_TOKEN cannot read sponsorship data.

import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  getActiveFeaturedSponsors,
  partitionSponsorsByTier,
  SPONSORS,
  toSponsorCard,
} from "../packages/shared/src/sponsors.ts";
import { escapeXml } from "./lib/xml-escape.mjs";

const MARKER = "<!-- sponsors -->";
// A User account, not an Organization: org-shaped sponsor queries return null.
const LOGIN = "snapotter-hq";
const README_PATH = "README.md";

// Organization fields need read:org, so logins come through the Actor interface
// and only Users contribute a display name (orgs fall back to their login). If a
// future org sponsor still trips a scope error, the run fails loudly.
const QUERY = `query($login: String!, $after: String) {
  user(login: $login) {
    sponsorshipsAsMaintainer(first: 100, after: $after, activeOnly: false, includePrivate: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        createdAt
        privacyLevel
        isActive
        tier {
          monthlyPriceInDollars
          isOneTime
        }
        sponsorEntity {
          ... on Actor { login }
          ... on User { name }
        }
      }
    }
  }
}`;

export function selectSponsors(nodes) {
  const firstSeen = new Map();
  for (const n of nodes) {
    const login = n.sponsorEntity?.login;
    if (!login || n.privacyLevel !== "PUBLIC") continue;
    const prior = firstSeen.get(login);
    if (!prior || n.createdAt < prior.createdAt) {
      firstSeen.set(login, {
        login,
        name: n.sponsorEntity.name || login,
        createdAt: n.createdAt,
      });
    }
  }
  return [...firstSeen.values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(({ login, name }) => ({ login, name }));
}

export function selectFeaturedSponsors(
  configuredSponsors = SPONSORS,
  nodes = [],
  { warn = console.warn } = {},
) {
  const configured = getActiveFeaturedSponsors(configuredSponsors);
  const byLogin = new Map();
  for (const node of nodes) {
    const login = node.sponsorEntity?.login;
    if (!login) continue;
    const key = login.toLowerCase();
    const list = byLogin.get(key) ?? [];
    list.push(node);
    byLogin.set(key, list);
  }

  const configuredLogins = new Set(configured.map((s) => s.login.toLowerCase()));
  const warnedUnconfigured = new Set();
  for (const node of nodes) {
    const login = node.sponsorEntity?.login;
    const dollars = node.tier?.monthlyPriceInDollars ?? 0;
    if (
      login &&
      node.isActive !== false &&
      node.privacyLevel === "PUBLIC" &&
      !node.tier?.isOneTime &&
      dollars >= 150 &&
      !configuredLogins.has(login.toLowerCase()) &&
      !warnedUnconfigured.has(login.toLowerCase())
    ) {
      warnedUnconfigured.add(login.toLowerCase());
      warn(
        `New $150+ sponsor @${login} ($${dollars}/mo) has no logo entry in packages/shared/src/sponsors.ts yet`,
      );
    }
  }

  const selected = [];
  for (const sponsor of configured) {
    const loginNodes = byLogin.get(sponsor.login.toLowerCase());
    if (!loginNodes || loginNodes.length === 0) {
      selected.push(sponsor);
      continue;
    }

    const activeNodes = loginNodes.filter((n) => n.isActive !== false);
    if (activeNodes.length === 0) {
      warn(
        `Featured sponsor @${sponsor.login} is lapsed (isActive=false); omitting from README featured logos`,
      );
      continue;
    }

    const pricedRecurring = activeNodes.filter(
      (n) => n.tier?.monthlyPriceInDollars != null && !n.tier?.isOneTime,
    );
    if (pricedRecurring.length > 0) {
      const maxDollars = Math.max(...pricedRecurring.map((n) => n.tier.monthlyPriceInDollars));
      if (maxDollars < 150) {
        warn(
          `Featured sponsor @${sponsor.login} moved below $150/mo ($${maxDollars}); omitting from README featured logos`,
        );
        continue;
      }
      if (sponsor.tier === 500 && maxDollars < 500) {
        warn(
          `Featured sponsor @${sponsor.login} downgraded from $500 to $${maxDollars}/mo; rendering at $150 size`,
        );
        selected.push({ ...sponsor, tier: 150 });
        continue;
      }
      if (sponsor.tier === 150 && maxDollars >= 500) {
        warn(
          `Featured sponsor @${sponsor.login} upgraded to $${maxDollars}/mo; update tier to 500 in packages/shared/src/sponsors.ts`,
        );
        selected.push({ ...sponsor, tier: 500 });
        continue;
      }
    } else if (activeNodes.some((n) => n.tier?.monthlyPriceInDollars != null)) {
      warn(
        `Featured sponsor @${sponsor.login} has no active recurring $150+ tier; omitting from README featured logos`,
      );
      continue;
    }

    selected.push(sponsor);
  }

  return getActiveFeaturedSponsors(selected);
}

function renderFeaturedLogo(sponsor) {
  const card = toSponsorCard(sponsor);
  const href = escapeXml(card.href);
  const src = escapeXml(card.readmeLogoSrc);
  const alt = escapeXml(card.name);
  const img = `<img src="${src}" width="${card.width}" height="${card.height}" alt="${alt}">`;
  if (card.readmeLogoDarkSrc) {
    const darkSrc = escapeXml(card.readmeLogoDarkSrc);
    return `  <a href="${href}"><picture><source media="(prefers-color-scheme: dark)" srcset="${darkSrc}">${img}</picture></a>`;
  }
  return `  <a href="${href}">${img}</a>`;
}

function renderFeaturedGroup(sponsors) {
  if (sponsors.length === 0) return null;
  return ['<p align="center">', ...sponsors.map(renderFeaturedLogo), "</p>"].join("\n");
}

export function renderSponsorsBlock(sponsors, featuredSponsors = []) {
  const activeFeatured = getActiveFeaturedSponsors(featuredSponsors);
  // An empty result means the query or token broke, not that every sponsor
  // vanished. Writing it would silently erase the list.
  if (sponsors.length === 0 && activeFeatured.length === 0)
    throw new Error("No public sponsors returned; refusing to empty the block");

  const sections = [];
  const { large, standard } = partitionSponsorsByTier(activeFeatured);
  const largeBlock = renderFeaturedGroup(large);
  if (largeBlock) sections.push(largeBlock);
  const standardBlock = renderFeaturedGroup(standard);
  if (standardBlock) sections.push(standardBlock);

  const featuredLogins = new Set(activeFeatured.map((s) => s.login.toLowerCase()));
  const community = sponsors.filter((s) => !featuredLogins.has(s.login.toLowerCase()));

  if (community.length > 0) {
    const avatars = community
      .map(
        (s) =>
          `  <a href="https://github.com/${s.login}"><img src="https://github.com/${s.login}.png?size=72" width="72" height="72" alt="${escapeXml(s.name)}"></a>`,
      )
      .join("\n");
    const handles = community
      .map((s) => `<a href="https://github.com/${s.login}">@${s.login}</a>`)
      .join(" &nbsp;&middot;&nbsp; ");
    sections.push(
      [
        '<p align="center">',
        "  SnapOtter is free and open source, made possible by the people below.",
        "</p>",
      ].join("\n"),
      ['<p align="center">', avatars, "</p>"].join("\n"),
      ['<p align="center">', `  ${handles}`, "</p>"].join("\n"),
    );
  }

  return sections.join("\n\n");
}

export function replaceSponsorsBlock(readme, block) {
  const start = readme.indexOf(MARKER);
  const end = readme.indexOf(MARKER, start + MARKER.length);
  if (start === -1 || end === -1) throw new Error(`README is missing the paired ${MARKER} markers`);
  return `${readme.slice(0, start + MARKER.length)}\n${block}\n${readme.slice(end)}`;
}

async function fetchSponsorships(token, login) {
  const nodes = [];
  let after = null;
  do {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "snapotter-readme-sponsors",
      },
      body: JSON.stringify({ query: QUERY, variables: { login, after } }),
    });
    if (!res.ok)
      throw new Error(`GitHub GraphQL ${res.status} ${res.statusText}: ${await res.text()}`);
    const body = await res.json();
    if (body.errors?.length)
      throw new Error(`GitHub GraphQL errors: ${JSON.stringify(body.errors)}`);
    const page = body.data?.user?.sponsorshipsAsMaintainer;
    if (!page)
      throw new Error(
        `No sponsorship data for ${login}; is it a User account and does the token have read:user?`,
      );
    nodes.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return nodes;
}

async function main() {
  const token = process.env.SPONSORS_TOKEN;
  if (!token) throw new Error("SPONSORS_TOKEN is required (classic PAT with read:user)");

  const nodes = await fetchSponsorships(token, LOGIN);
  const orphaned = nodes.filter((n) => !n.sponsorEntity?.login).length;
  // Usually a deleted or suspended account. Say so, since it drops off the list.
  if (orphaned)
    console.warn(`Skipped ${orphaned} sponsorship(s) with no resolvable sponsor account`);
  const sponsors = selectSponsors(nodes);
  const featuredSponsors = selectFeaturedSponsors(SPONSORS, nodes);
  const readme = readFileSync(README_PATH, "utf8");
  const next = replaceSponsorsBlock(readme, renderSponsorsBlock(sponsors, featuredSponsors));
  if (next === readme) {
    console.log(
      `README sponsors block already current (${sponsors.length} community, ${featuredSponsors.length} featured)`,
    );
    return;
  }
  writeFileSync(README_PATH, next);
  console.log(
    `README sponsors block rewritten (${sponsors.length} community, ${featuredSponsors.length} featured)`,
  );
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
