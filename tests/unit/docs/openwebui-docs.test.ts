import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

const PAGE = "api/openwebui.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

type Unit = { id: string; sourceText: string };

// The OpenWebUI guide only earns its keep if the spec URL it teaches is the one
// the API serves and every locale carries the page. A full `pnpm i18n:check`
// covers the second half, but it is not a required CI job, so pin it here too.
describe("OpenWebUI and OpenAPI tool-server guide (#780)", () => {
  it("documents the JSON spec endpoint and the multipart limitation", async () => {
    const units: Unit[] = await docsAdapter.extract();
    const page = units.find((unit) => unit.id === PAGE);
    expect(page, `${PAGE} is missing from the English docs`).toBeDefined();
    expect(page?.sourceText).toContain("/api/v1/openapi.json");
    expect(page?.sourceText).toContain("/api/v1/openapi.yaml");
    expect(page?.sourceText).toContain("multipart/form-data");
  });

  it.each(LOCALES)("has %s translated and hash-current", async (locale: string) => {
    const units: Unit[] = (await docsAdapter.extract()).filter((unit) => unit.id === PAGE);
    const stored = await docsAdapter.load(locale);
    const { pending, stats } = collectPending(units, stored);
    expect(pending.map((entry: { unit: Unit }) => entry.unit.id)).toEqual([]);
    expect(stats.stale).toBe(0);
    const entry = stored.get(PAGE);
    expect(entry, `${locale}/${PAGE} is missing`).toBeDefined();
    expect(entry?.text).toContain("/api/v1/openapi.json");
    expect(entry?.text).toContain(`/${locale}/api/rest#progress-tracking`);
  });

  it("is linked from the API reference sidebar in the page and UI catalog", () => {
    const root = new URL("../../../apps/docs/.vitepress/", import.meta.url);
    const config = readFileSync(new URL("config.mts", root), "utf8");
    expect(config).toContain('{ text: "OpenWebUI & OpenAPI", link: "/api/openwebui" }');
    expect(config).toContain('"OpenWebUI & OpenAPI": "sidebar.page.openwebui"');

    const ui = readFileSync(new URL("i18n/ui.mjs", root), "utf8");
    expect(ui).toContain('"sidebar.page.openwebui": "OpenWebUI & OpenAPI"');
    const overrides = readFileSync(new URL("i18n/overrides.mjs", root), "utf8");
    expect(overrides.match(/"sidebar\.page\.openwebui":/g)).toHaveLength(20);
  });
});
