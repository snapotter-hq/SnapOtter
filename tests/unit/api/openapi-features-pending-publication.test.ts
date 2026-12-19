// tests/unit/api/openapi-features-pending-publication.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const specDir = join(import.meta.dirname, "../../../apps/api/src");
const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code).filter((code) => code !== "en");
const INSTALL_409_ID =
  "ptr:/paths/~1api~1v1~1admin~1features~1{bundleId}~1install/post/responses/409/description";
const TOOL_INSTALL_409_ID =
  "ptr:/paths/~1api~1v1~1admin~1tools~1{toolId}~1features~1install/post/responses/409/description";
const PENDING_PUBLICATION_ID =
  "ptr:/paths/~1api~1v1~1features/get/responses/200/content/application~1json/schema/properties/bundles/items/properties/pendingPublication/description";

interface SchemaNode {
  type?: string | string[];
  description?: string;
  required?: string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
}

interface Operation {
  responses?: Record<
    string,
    {
      description?: string;
      content?: Record<string, { schema?: SchemaNode }>;
    }
  >;
}

interface Spec {
  paths: Record<string, Record<string, Operation | undefined>>;
  "x-i18n"?: {
    entries: Record<
      string,
      { sourceHash?: string; outputHash?: string; provenance?: string; stale?: boolean }
    >;
  };
}

const readSpec = (file: string): Spec => load(readFileSync(join(specDir, file), "utf8")) as Spec;

const bundleItemSchema = (spec: Spec): SchemaNode | undefined =>
  spec.paths["/api/v1/features"]?.get?.responses?.["200"]?.content?.["application/json"]?.schema
    ?.properties?.bundles?.items;

const install409Description = (spec: Spec): string =>
  spec.paths["/api/v1/admin/features/{bundleId}/install"]?.post?.responses?.["409"]?.description ??
  "";

const toolInstall409Description = (spec: Spec): string =>
  spec.paths["/api/v1/admin/tools/{toolId}/features/install"]?.post?.responses?.["409"]
    ?.description ?? "";

describe("features OpenAPI schema documents pendingPublication", () => {
  const english = readSpec("openapi.yaml");

  it("adds the optional pendingPublication boolean to the bundle item schema", () => {
    const item = bundleItemSchema(english);
    const property = item?.properties?.pendingPublication;

    expect(property?.type).toBe("boolean");
    expect(property?.description).toBeTruthy();
    expect(item?.required ?? []).not.toContain("pendingPublication");
  });

  it("mentions the unpublished refusal in both install 409 descriptions", () => {
    expect(install409Description(english)).toMatch(/not published yet/i);
    expect(toolInstall409Description(english)).toMatch(/not published yet/i);
  });

  it.each(LOCALES)("%s localizes every unit and stamps the current English hashes", (locale) => {
    const localized = readSpec(`openapi.${locale}.yaml`);
    const entries = localized["x-i18n"]?.entries ?? {};

    const property = bundleItemSchema(localized)?.properties?.pendingPublication;
    expect(property?.type).toBe("boolean");
    expect(property?.description).toBeTruthy();
    expect(property?.description).not.toBe(
      bundleItemSchema(english)?.properties?.pendingPublication?.description,
    );

    const expectedSource = {
      [INSTALL_409_ID]: install409Description(english),
      [TOOL_INSTALL_409_ID]: toolInstall409Description(english),
      [PENDING_PUBLICATION_ID]:
        bundleItemSchema(english)?.properties?.pendingPublication?.description ?? "",
    };

    for (const [id, sourceText] of Object.entries(expectedSource)) {
      const entry = entries[id];
      expect(entry, `${locale} ${id}`).toBeDefined();
      expect(entry?.sourceHash, `${locale} ${id} sourceHash`).toBe(hash(sourceText));
      expect(entry?.outputHash, `${locale} ${id} outputHash`).toBeTruthy();
      expect(entry?.stale, `${locale} ${id} stale`).toBeUndefined();
    }

    const translated409 = install409Description(localized);
    expect(translated409).not.toBe(install409Description(english));
    expect(entries[INSTALL_409_ID]?.outputHash).toBe(hash(translated409));
    const translatedTool409 = toolInstall409Description(localized);
    expect(translatedTool409).not.toBe(toolInstall409Description(english));
    expect(entries[TOOL_INSTALL_409_ID]?.outputHash).toBe(hash(translatedTool409));
    const translatedField = property?.description ?? "";
    expect(entries[PENDING_PUBLICATION_ID]?.outputHash).toBe(hash(translatedField));
  });
});
