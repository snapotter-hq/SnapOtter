import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const specDir = join(import.meta.dirname, "../../../apps/api/src");
const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code).filter((code) => code !== "en");

interface SchemaNode {
  type?: string | string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
}

interface Spec {
  paths: Record<
    string,
    {
      get?: {
        responses?: Record<string, { content?: Record<string, { schema?: SchemaNode }> }>;
      };
    }
  >;
}

const bundleItemSchema = (file: string): SchemaNode | undefined => {
  const spec = load(readFileSync(join(specDir, file), "utf8")) as Spec;
  return spec.paths["/api/v1/features"]?.get?.responses?.["200"]?.content?.["application/json"]
    ?.schema?.properties?.bundles?.items;
};

describe("features OpenAPI schema documents local and worker runtime fields", () => {
  it("adds the local and remote version fields and the local and remote presence flags", () => {
    const properties = bundleItemSchema("openapi.yaml")?.properties;
    expect(properties?.localInstalledVersion?.type).toEqual(["string", "null"]);
    expect(properties?.localInstallPresent?.type).toBe("boolean");
    expect(properties?.localInstallBlocked?.type).toBe("boolean");
    expect(properties?.remoteInstalled?.type).toBe("boolean");
    expect(properties?.remoteInstalledVersion?.type).toEqual(["string", "null"]);
  });

  it.each(LOCALES)("%s mirrors the runtime fields", (locale) => {
    const properties = bundleItemSchema(`openapi.${locale}.yaml`)?.properties;
    expect(properties?.localInstalledVersion?.type).toEqual(["string", "null"]);
    expect(properties?.localInstallPresent?.type).toBe("boolean");
    expect(properties?.localInstallBlocked?.type).toBe("boolean");
    expect(properties?.remoteInstalled?.type).toBe("boolean");
    expect(properties?.remoteInstalledVersion?.type).toEqual(["string", "null"]);
  });
});
