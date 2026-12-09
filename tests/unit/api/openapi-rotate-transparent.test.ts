/**
 * The rotate operation accepts `transparent` (#4408), and the 20 translated
 * specs are machine output from the i18n adapter. Pin the new bullet in English
 * and prove every locale was re-stamped from that source, not left describing
 * the old three-setting body (#5721).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { makeApiSpecAdapter } from "../../../scripts/i18n/adapters/api-spec.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const SPEC_DIR = resolve(import.meta.dirname, "../../../apps/api/src");
const PATH = "/api/v1/tools/image/rotate";
const SETTINGS_ID = `ptr:/paths/${PATH.replace(/\//g, "~1")}/post/requestBody/content/multipart~1form-data/schema/properties/settings/description`;
const ALPHA_FORMATS = ["PNG", "WebP", "AVIF", "TIFF", "JXL"];
const OPAQUE_FORMATS = ["JPEG", "GIF"];

interface Spec {
  paths: Record<
    string,
    {
      post?: {
        requestBody?: {
          content?: Record<
            string,
            { schema?: { properties?: Record<string, { description?: string }> } }
          >;
        };
      };
    }
  >;
  "x-i18n"?: {
    entries?: Record<string, { sourceHash: string; outputHash: string; stale?: boolean }>;
  };
}

const specFiles = readdirSync(SPEC_DIR).filter((f) => /^openapi(\.[A-Za-z-]+)?\.yaml$/.test(f));
const readSpec = (file: string) => load(readFileSync(join(SPEC_DIR, file), "utf8")) as Spec;
const settingsDescription = (spec: Spec) =>
  spec.paths[PATH]?.post?.requestBody?.content?.["multipart/form-data"]?.schema?.properties
    ?.settings?.description ?? "";

describe("OpenAPI documents the rotate transparent setting (#5721)", () => {
  it("covers the English spec and all 20 locales", () => {
    expect(specFiles).toHaveLength(21);
  });

  it("names the setting and the real format behavior in English", () => {
    const text = settingsDescription(readSpec("openapi.yaml"));
    expect(text).toContain("`transparent` (boolean, default false)");
    for (const format of [...ALPHA_FORMATS, ...OPAQUE_FORMATS]) {
      expect(text, format).toContain(format);
    }
    expect(text).toContain("background");
  });

  it.each(specFiles.filter((f) => f !== "openapi.yaml"))(
    "%s re-stamps the operation from the current English",
    async (file) => {
      const locale = file.match(/^openapi\.([A-Za-z-]+)\.yaml$/)?.[1] ?? "";
      const adapter = makeApiSpecAdapter({ dir: SPEC_DIR });
      const unit = (await adapter.extract()).find((u: { id: string }) => u.id === SETTINGS_ID);
      expect(unit, SETTINGS_ID).toBeDefined();

      const spec = readSpec(file);
      // The key is inline code, masked and restored verbatim.
      expect(settingsDescription(spec), `${locale} names the setting`).toContain("`transparent`");

      const entry = (await adapter.load(locale)).get(SETTINGS_ID);
      expect(entry, locale).toBeDefined();
      expect(entry?.sourceHash, `${locale} sourceHash`).toBe(hash(unit?.sourceText ?? ""));
      expect(entry?.outputHash, `${locale} outputHash`).toBe(hash(entry?.text ?? ""));
      expect(entry?.stale, `${locale} stale`).toBeUndefined();
    },
  );
});
