// tests/unit/docs/oidc-rp-logout.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// OIDC_RP_LOGOUT and OIDC_POST_LOGOUT_URL are documented in the English guide
// and carried into every locale (#1057). A translated page that keeps the old
// source hash fails `pnpm i18n:check --surface=docs`, and a missing row leaves
// readers without the setting, so pin both.

const DOCS_ROOT = join(process.cwd(), "apps", "docs");
const UNIT = "guide/oidc.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

function readPage(relativePath: string): string {
  return readFileSync(join(DOCS_ROOT, relativePath), "utf8");
}

describe("OIDC guide documents the logout settings (#1057)", () => {
  it("lists both settings and explains the shared-machine risk in English", () => {
    const page = readPage(UNIT);
    expect(page).toContain("| `OIDC_RP_LOGOUT` | `true` |");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserts the documented default verbatim.
    expect(page).toContain("| `OIDC_POST_LOGOUT_URL` | `${EXTERNAL_URL}/login` |");
    expect(page).toContain("## Signing out {#signing-out}");
    expect(page).toContain("previous user's account");
  });

  it.each(LOCALES)("names both settings in %s", (locale: string) => {
    const page = readPage(`${locale}/${UNIT}`);
    expect(page, `missing OIDC_RP_LOGOUT row in ${locale}/${UNIT}`).toContain(
      "| `OIDC_RP_LOGOUT` |",
    );
    expect(page, `missing OIDC_POST_LOGOUT_URL row in ${locale}/${UNIT}`).toContain(
      "| `OIDC_POST_LOGOUT_URL` |",
    );
    expect(page, `missing logout section anchor in ${locale}/${UNIT}`).toContain("{#signing-out}");
  });

  it.each(LOCALES)("keeps the localized page hash current for %s", async (locale: string) => {
    const units = (await docsAdapter.extract()).filter((u: { id: string }) => u.id === UNIT);
    expect(units).toHaveLength(1);
    const sourceHash = hash(units[0].sourceText);
    const stored = await docsAdapter.load(locale);
    const entry = stored.get(UNIT);
    expect(entry?.sourceHash, `stale i18n_source_hash in ${locale}/${UNIT}`).toBe(sourceHash);
    expect(entry?.outputHash, `stale i18n_output_hash in ${locale}/${UNIT}`).toBe(
      hash(entry?.text ?? ""),
    );
    const { pending, stats } = collectPending(units, stored);
    expect(pending.map((p: { unit: { id: string } }) => p.unit.id)).toEqual([]);
    expect(stats.stale).toBe(0);
  });
});
