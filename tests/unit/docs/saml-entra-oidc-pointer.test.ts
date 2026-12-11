// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

/**
 * SAML with Entra ID is enterprise-gated, and the SAML guide's Entra section
 * used to be the only Entra page a search landed on. It never said that plain
 * OIDC SSO with Entra ID is free, so admins concluded SSO needed a license
 * (#921, #936). This pins the tip inside that section, in English and in every
 * translated copy, so the gap cannot reopen on either side.
 */

const ROOT = path.resolve(__dirname, "../../..");
const UNIT_ID = "guide/saml.md";
const ENTRANCE = "### Azure AD / Entra ID {#azure-ad-entra-id}";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

const ENGLISH = readFileSync(path.join(ROOT, "apps/docs/guide/saml.md"), "utf8");

function entraSection(doc: string): string {
  const start = doc.indexOf(ENTRANCE);
  expect(start, "Entra section heading").toBeGreaterThanOrEqual(0);
  const next = doc.indexOf("\n### ", start + ENTRANCE.length);
  return doc.slice(start, next === -1 ? undefined : next);
}

describe("SAML guide points the Entra section at the free OIDC path (#936)", () => {
  it("links the free OIDC walkthrough from inside the Entra section", () => {
    const section = entraSection(ENGLISH);
    expect(section).toContain("::: tip");
    expect(section).toMatch(/\]\(\/guide\/oidc#azure-ad-entra-id\)/);
    expect(section).toContain("free");
  });

  it.each(LOCALES)("carries the translated tip in %s", async (locale: string) => {
    const stored: Map<string, { text: string }> = await docsAdapter.load(locale);
    const entry = stored.get(UNIT_ID);
    expect(entry, `${locale} ${UNIT_ID}`).toBeTruthy();
    if (!entry) throw new Error(`${locale} is missing ${UNIT_ID}`);
    const section = entraSection(entry.text);
    expect(section, locale).toContain("::: tip");
    expect(section, locale).toContain(`](/${locale}/guide/oidc#azure-ad-entra-id)`);
    expect(section, locale).not.toBe(entraSection(ENGLISH));
  });

  it.each(LOCALES)("keeps the page hash-current in %s", async (locale: string) => {
    const units: Array<{ id: string; sourceText: string }> = (await docsAdapter.extract()).filter(
      (u: { id: string }) => u.id === UNIT_ID,
    );
    const stored = await docsAdapter.load(locale);
    const { pending, stats } = collectPending(units, stored);
    expect(pending.map((p: { unit: { id: string } }) => p.unit.id)).toEqual([]);
    expect(stats.stale).toBe(0);
    const entry = stored.get(UNIT_ID);
    expect(entry?.sourceHash, locale).toBe(hash(units[0].sourceText));
  });
});
