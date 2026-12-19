// tests/unit/api/openapi-features-compatibility-reason.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const specDir = join(import.meta.dirname, "../../../apps/api/src");
const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code).filter((code) => code !== "en");
const COMPATIBILITY_ID =
  "ptr:/paths/~1api~1v1~1features/get/responses/200/content/application~1json/schema/properties/bundles/items/properties/compatibility/description";
const COMPATIBILITY_REASON_ID =
  "ptr:/paths/~1api~1v1~1features/get/responses/200/content/application~1json/schema/properties/bundles/items/properties/compatibilityReason/description";

const REASON_VALUES = [
  "cpu-no-avx",
  "descriptor-missing",
  "descriptor-invalid",
  "artifact-incompatible",
  "insufficient-memory",
  "memory-capacity-unknown",
  "unsupported-host",
  "remote-unauthorized",
  "remote-unreachable",
  "remote-bundle-missing",
  "not-installed",
  "invalid-runtime",
  "probe-failed",
  "remote-ocr-version-mismatch",
];

const REQUIRED_LOCALIZED_TOKENS = [
  ...REASON_VALUES,
  "AI_REMOTE_TOKEN",
  "AI_REMOTE_FALLBACK=none",
  "compatibility",
];

interface SchemaNode {
  description?: string;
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
  "x-i18n"?: {
    entries: Record<
      string,
      { sourceHash?: string; outputHash?: string; provenance?: string; stale?: boolean }
    >;
  };
}

const readSpec = (file: string): Spec => load(readFileSync(join(specDir, file), "utf8")) as Spec;

const bundleItemProperties = (spec: Spec): Record<string, SchemaNode> | undefined =>
  spec.paths["/api/v1/features"]?.get?.responses?.["200"]?.content?.["application/json"]?.schema
    ?.properties?.bundles?.items?.properties;

const compatibilityDescription = (spec: Spec): string =>
  bundleItemProperties(spec)?.compatibility?.description ?? "";

const compatibilityReasonDescription = (spec: Spec): string =>
  bundleItemProperties(spec)?.compatibilityReason?.description ?? "";

describe("features OpenAPI schema documents compatibilityReason values", () => {
  const english = readSpec("openapi.yaml");

  it("explains every host, worker gate, and worker OCR reason", () => {
    const description = compatibilityReasonDescription(english);
    const plain = description.replace(/`/g, "");
    expect(plain).toMatch(/can't run or be installed/i);
    for (const value of REASON_VALUES) {
      expect(description, value).toContain(value);
    }
    expect(plain).toMatch(
      /worker gate reasons can appear when compatibility is compatible, incompatible, or invalid, or when a legacy bundle omits compatibility/i,
    );
    expect(plain).toMatch(/omits compatibility, and can replace a host reason/i);
    expect(plain).toMatch(/worker ocr runtime reasons appear when compatibility is incompatible/i);
    expect(plain).toMatch(/for OCR, the OCR runtime/i);
  });

  it("notes in compatibility that worker reasons can appear across compatibility states", () => {
    const description = compatibilityDescription(english);
    const plain = description.replace(/`/g, "");
    expect(plain).toMatch(/compatibilityReason/);
    expect(plain).toMatch(/compatible, incompatible, or invalid/i);
    expect(plain).toMatch(/legacy bundle omits compatibility/i);
  });

  it.each(LOCALES)(
    "%s translates both descriptions and stamps the current English hashes",
    (locale) => {
      const localized = readSpec(`openapi.${locale}.yaml`);
      const entries = localized["x-i18n"]?.entries ?? {};

      const localizedCompatibility = compatibilityDescription(localized);
      const localizedReason = compatibilityReasonDescription(localized);
      expect(localizedCompatibility).toBeTruthy();
      expect(localizedCompatibility).not.toBe(compatibilityDescription(english));
      expect(localizedReason).toBeTruthy();
      expect(localizedReason).not.toBe(compatibilityReasonDescription(english));
      for (const value of REQUIRED_LOCALIZED_TOKENS) {
        expect(localizedReason, `${locale} ${value}`).toContain(value);
      }
      expect(localizedCompatibility, `${locale} compatibility fields`).toContain(
        "compatibilityReason",
      );
      expect(localizedCompatibility, `${locale} compatibility fields`).toContain("compatibility");

      const expected = [
        [COMPATIBILITY_ID, compatibilityDescription(english), localizedCompatibility],
        [COMPATIBILITY_REASON_ID, compatibilityReasonDescription(english), localizedReason],
      ] as const;
      for (const [id, sourceText, translatedText] of expected) {
        const entry = entries[id];
        expect(entry, `${locale} ${id}`).toBeDefined();
        expect(entry?.sourceHash, `${locale} ${id} sourceHash`).toBe(hash(sourceText));
        expect(entry?.outputHash, `${locale} ${id} outputHash`).toBe(hash(translatedText));
        expect(entry?.stale, `${locale} ${id} stale`).toBeUndefined();
      }
    },
  );
});
