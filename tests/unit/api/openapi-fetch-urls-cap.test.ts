// #5568: the fetch-urls cap became configurable in #4428, but the spec still
// advertised a hardcoded 50. A static maxItems both rejects valid requests on an
// instance that raised the cap and accepts invalid ones on an instance that
// lowered it, so the schema carries only minItems and the prose names the env var.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "../../..");
const specDir = join(root, "apps/api/src");
const LOCALE_SPECS = readdirSync(specDir).filter((f) => /^openapi\..+\.yaml$/.test(f));

type UrlsSchema = {
  minItems?: number;
  maxItems?: number;
  description?: string;
};

function urlsSchema(file: string): UrlsSchema {
  const spec = load(readFileSync(join(specDir, file), "utf8")) as {
    paths: Record<
      string,
      {
        post: {
          requestBody: {
            content: Record<string, { schema: { properties: Record<string, UrlsSchema> } }>;
          };
        };
      }
    >;
  };
  return spec.paths["/api/v1/fetch-urls"].post.requestBody.content["application/json"].schema
    .properties.urls;
}

describe("fetch-urls OpenAPI schema", () => {
  it("keeps the lower bound and drops the static upper bound", () => {
    const urls = urlsSchema("openapi.yaml");
    expect(urls.minItems).toBe(1);
    expect(urls.maxItems).toBeUndefined();
  });

  it("names MAX_URLS_PER_REQUEST and its default in the English description", () => {
    const description = urlsSchema("openapi.yaml").description ?? "";
    expect(description).toContain("MAX_URLS_PER_REQUEST");
    expect(description).toContain("50");
  });

  it.each(LOCALE_SPECS)("%s drops the static upper bound", (file) => {
    expect(urlsSchema(file).maxItems).toBeUndefined();
  });

  it.each(LOCALE_SPECS)("%s keeps the env var name in its description", (file) => {
    expect(urlsSchema(file).description ?? "").toContain("MAX_URLS_PER_REQUEST");
  });
});
