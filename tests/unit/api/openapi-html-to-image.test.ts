import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { checkValue } from "../../../scripts/api-examples/schema-check.mjs";

type JsonSchema = Record<string, unknown>;
type Spec = {
  paths: Record<string, Record<string, JsonSchema>>;
};

const specDir = resolve(import.meta.dirname, "../../../apps/api/src");
const readSpec = (name: string): Spec => load(readFileSync(join(specDir, name), "utf8")) as Spec;

const requestSchema = (spec: Spec): JsonSchema => {
  const op = spec.paths["/api/v1/tools/image/html-to-image"]?.post as {
    requestBody: { content: { "application/json": { schema: JsonSchema } } };
  };
  return op.requestBody.content["application/json"].schema;
};

const english = readSpec("openapi.yaml");
const schema = requestSchema(english);

// The route accepts `html` instead of `url` and rejects a body with neither or
// with both (apps/api/src/routes/tools/html-to-image.ts). The spec has to say the
// same, or clients that follow it cannot use the HTML path.
describe("html-to-image request schema", () => {
  it("accepts a url-only body", () => {
    expect(checkValue({ url: "https://example.com/" }, schema, english)).toEqual([]);
  });

  it("accepts an html-only body", () => {
    expect(checkValue({ html: "<h1>QA</h1>", format: "png" }, schema, english)).toEqual([]);
  });

  it("rejects a body with neither url nor html", () => {
    expect(checkValue({ format: "png" }, schema, english)).not.toEqual([]);
  });

  it("rejects a body with both url and html", () => {
    expect(
      checkValue({ url: "https://example.com/", html: "<h1>QA</h1>" }, schema, english),
    ).not.toEqual([]);
  });

  it("documents the 5 MB HTML limit and the viewport range", () => {
    const properties = schema.properties as Record<string, JsonSchema>;
    expect(properties.html).toMatchObject({ type: "string", minLength: 1, maxLength: 5_000_000 });
    expect(properties.viewportWidth).toMatchObject({ minimum: 320, maximum: 3840 });
    expect(properties.viewportHeight).toMatchObject({ minimum: 320, maximum: 2160 });
    expect(schema.required ?? []).not.toContain("url");
    expect(schema.required ?? []).not.toContain("html");
  });
});

// The adapter renders each localized spec from English, so a structural change
// has to reach all 20 or the localized reference keeps the old required field.
describe("localized specs mirror the html-to-image schema", () => {
  const localized = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");

  it.each(localized)("%s", (locale) => {
    const localizedSchema = requestSchema(readSpec(`openapi.${locale}.yaml`));
    const properties = localizedSchema.properties as Record<string, JsonSchema>;
    expect(properties.html).toMatchObject({ type: "string", maxLength: 5_000_000 });
    expect(localizedSchema.required ?? []).not.toContain("url");
    expect(localizedSchema.oneOf).toEqual([{ required: ["url"] }, { required: ["html"] }]);
  });
});
