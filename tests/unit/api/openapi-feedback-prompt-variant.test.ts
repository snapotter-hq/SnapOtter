import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FEEDBACK_PROMPT_VARIANT_VALUES, SUPPORTED_LOCALES } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

interface Spec {
  paths: Record<
    string,
    {
      post?: {
        requestBody?: {
          content?: {
            "application/json"?: {
              schema?: {
                properties?: { promptVariant?: { enum?: string[] } };
              };
            };
          };
        };
      };
    }
  >;
}

const specDir = resolve(import.meta.dirname, "../../../apps/api/src");
const readSpec = (file: string): Spec => load(readFileSync(join(specDir, file), "utf8")) as Spec;

function promptVariantSchema(spec: Spec) {
  return spec.paths["/api/v1/feedback"]?.post?.requestBody?.content?.["application/json"]?.schema
    ?.properties?.promptVariant;
}

describe("OpenAPI feedback promptVariant schema", () => {
  const files = [
    "openapi.yaml",
    ...SUPPORTED_LOCALES.map((locale) => locale.code)
      .filter((code) => code !== "en")
      .map((code) => `openapi.${code}.yaml`),
  ];

  it.each(files)("%s lists the shared prompt variant enum", (file) => {
    expect(promptVariantSchema(readSpec(file))).toEqual({
      type: "string",
      enum: [...FEEDBACK_PROMPT_VARIANT_VALUES],
    });
  });
});
