/**
 * The N-up PDF route gained a `border` setting (#5408), but the API reference,
 * the tool page and the REST guide still listed only `perSheet` (#5831). Pin the
 * setting to the route's Zod schema so the three docs surfaces and their 20
 * translated copies fail here instead of drifting again.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { load } from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerNupPdf } from "../../../apps/api/src/routes/tools/nup-pdf.js";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const DOCS_ROOT = path.join(REPO_ROOT, "apps/docs");
const API_SRC = path.join(REPO_ROOT, "apps/api/src");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((code) => code !== "en");

const app = {
  post: () => undefined,
} as unknown as FastifyInstance;

beforeAll(() => {
  registerNupPdf(app);
});

function stripI18nFrontmatter(text: string): string {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return text;
  const kept = m[1].split("\n").filter((line) => !/^i18n_[A-Za-z0-9_]+:/.test(line));
  return kept.length > 0 ? `---\n${kept.join("\n")}\n---\n${text.slice(m[0].length)}` : text;
}

function docTableRow(doc: string, key: string): string | undefined {
  return doc.split("\n").find((line) => line.startsWith(`| ${key} |`));
}

function restRow(doc: string): string | undefined {
  return doc.split("\n").find((line) => line.startsWith("| `nup-pdf` |"));
}

function openapiSettingsDescription(file: string): string {
  const spec = load(readFileSync(path.join(API_SRC, file), "utf8")) as {
    paths: Record<
      string,
      {
        post: {
          requestBody: {
            content: {
              "multipart/form-data": {
                schema: { properties: { settings: { description: string } } };
              };
            };
          };
        };
      }
    >;
  };
  return spec.paths["/api/v1/tools/pdf/nup-pdf"].post.requestBody.content["multipart/form-data"]
    .schema.properties.settings.description;
}

describe("nup-pdf border setting is documented everywhere (#5831)", () => {
  it("keeps border in the route schema with a default of true", () => {
    const config = getToolConfig("nup-pdf");
    if (!config) throw new Error("nup-pdf must be registered");
    const schema = config.settingsSchema as unknown as z.ZodObject<
      Record<string, z.ZodTypeAny> & { border: z.ZodDefault<z.ZodBoolean> }
    >;
    expect(Object.keys(schema.shape)).toContain("border");
    expect(schema.parse({})).toEqual({ perSheet: 2, border: true, margin: 0 });
    expect(schema.parse({ perSheet: 4, border: false })).toEqual({
      perSheet: 4,
      border: false,
      margin: 0,
    });
  });

  it("names border in the English OpenAPI settings description", () => {
    const description = openapiSettingsDescription("openapi.yaml");
    expect(description).toContain("- `border` (boolean, default true)");
    expect(description).toMatch(/set to false/i);
    expect(description).toContain("- `margin` (number, default 0)");
  });

  it("documents border in the English tool page and REST guide", () => {
    const toolDoc = readFileSync(path.join(DOCS_ROOT, "tools/pdf/nup-pdf.md"), "utf8");
    const borderRow = docTableRow(toolDoc, "border");
    expect(borderRow).toBeDefined();
    const cells = (borderRow ?? "").split("|").map((cell) => cell.trim());
    expect(cells[1]).toBe("border");
    expect(cells[2]).toBe("boolean");
    expect(cells[4]).toBe("`true`");
    expect(cells[5]).toMatch(/border/i);
    expect(borderRow).toContain("false");
    expect(docTableRow(toolDoc, "margin"), "margin row").toBeDefined();

    const restDoc = readFileSync(path.join(DOCS_ROOT, "api/rest.md"), "utf8");
    const settingsCell = (restRow(restDoc) ?? "").split("|")[3] ?? "";
    expect([...settingsCell.matchAll(/`([a-zA-Z]\w*)`/g)].map((m) => m[1])).toEqual([
      "perSheet",
      "border",
      "margin",
    ]);
  });

  it("carries border and matching hashes through every translated copy", async () => {
    const adapter = createDocsAdapter({ root: DOCS_ROOT });
    const units = (await adapter.extract()) as Array<{ id: string; sourceText: string }>;
    const sourceHashes = new Map(units.map((u) => [u.id, hash(u.sourceText)]));
    expect(LOCALES).toHaveLength(20);

    for (const locale of LOCALES) {
      const toolRel = `${locale}/tools/pdf/nup-pdf.md`;
      const toolDoc = readFileSync(path.join(DOCS_ROOT, toolRel), "utf8");
      expect(docTableRow(toolDoc, "border"), toolRel).toBeDefined();
      expect(toolDoc.match(/^i18n_source_hash:\s*(\S+)$/m)?.[1], `${toolRel} sourceHash`).toBe(
        sourceHashes.get("tools/pdf/nup-pdf.md"),
      );
      expect(toolDoc.match(/^i18n_output_hash:\s*(\S+)$/m)?.[1], `${toolRel} outputHash`).toBe(
        hash(stripI18nFrontmatter(toolDoc)),
      );
      expect(toolDoc, toolRel).not.toMatch(/^i18n_(stale|fallback):/m);

      const restRel = `${locale}/api/rest.md`;
      const restDoc = readFileSync(path.join(DOCS_ROOT, restRel), "utf8");
      const row = restRow(restDoc);
      expect(row, restRel).toBeDefined();
      expect(row, restRel).toContain("`border`");
      expect(restDoc.match(/^i18n_source_hash:\s*(\S+)$/m)?.[1], `${restRel} sourceHash`).toBe(
        sourceHashes.get("api/rest.md"),
      );
      expect(restDoc.match(/^i18n_output_hash:\s*(\S+)$/m)?.[1], `${restRel} outputHash`).toBe(
        hash(stripI18nFrontmatter(restDoc)),
      );
      expect(restDoc, restRel).not.toMatch(/^i18n_(stale|fallback):/m);

      const localizedSpec = openapiSettingsDescription(`openapi.${locale}.yaml`);
      expect(localizedSpec, `openapi.${locale}.yaml`).toContain("`border`");
    }
  });
});
