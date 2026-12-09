// tests/unit/docs/settings-range-docs.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  TOOL_SETTING_LIMITS,
} from "../../../packages/shared/src/index.js";

const ROOT = join(import.meta.dirname, "../../..");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");

const englishPage = (id: string) =>
  readFileSync(join(ROOT, "apps/docs/tools/image", `${id}.md`), "utf8");
const localizedPage = (locale: string, id: string) =>
  readFileSync(join(ROOT, "apps/docs", locale, "tools/image", `${id}.md`), "utf8");
const specFile = (locale: string) =>
  readFileSync(
    join(ROOT, "apps/api/src", locale === "en" ? "openapi.yaml" : `openapi.${locale}.yaml`),
    "utf8",
  );
const row = (page: string, prefix: string) =>
  page.split("\n").find((line) => line.startsWith(prefix)) ?? "";

const PIXEL = MAX_RESIZE_OUTPUT_DIMENSION;

describe("English image docs name the caps the API enforces (#5767)", () => {
  it("documents the pixel rows at the shared per-side ceiling", () => {
    expect(row(englishPage("circle-crop"), "| outputSize |")).toContain(`16-${PIXEL}`);
    expect(row(englishPage("circle-crop"), "| outputSize |")).toContain("output pixel limit");
    expect(row(englishPage("border"), "| borderWidth |")).toContain(`0 to ${PIXEL}`);
    expect(row(englishPage("border"), "| borderWidth |")).toContain("output pixel limit");
    expect(row(englishPage("lqip-placeholder"), "| width |")).toContain(`4-${PIXEL}`);
    expect(row(englishPage("lqip-placeholder"), "| width |")).toContain("output pixel limit");
    expect(row(englishPage("watermark-text"), "| fontSize |")).toContain(`8 to ${PIXEL}`);
  });

  it("documents the engine caps and the settings with no fixed limit", () => {
    expect(row(englishPage("sharpening"), "| amount |")).toContain(
      `0 to ${TOOL_SETTING_LIMITS.sharpening.amount}`,
    );
    expect(row(englishPage("qr-generate"), "| text |")).toContain(
      `${TOOL_SETTING_LIMITS["qr-generate"].textLength}`,
    );
    expect(row(englishPage("text-overlay"), "| text |")).toContain("no fixed length limit");
    expect(row(englishPage("adjust-colors"), "| hue |")).toContain("wrapped into -180 to 180");
    expect(row(englishPage("barcode-generate"), "| text |")).toContain("no fixed length limit");
  });
});

describe("every localized image page carries the same caps (#5767)", () => {
  it.each(LOCALES)("%s pixel rows use the shared ceiling", (locale) => {
    expect(row(localizedPage(locale, "circle-crop"), "| outputSize |")).toContain(`${PIXEL}`);
    expect(row(localizedPage(locale, "border"), "| borderWidth |")).toContain(`${PIXEL}`);
    expect(row(localizedPage(locale, "lqip-placeholder"), "| width |")).toContain(`${PIXEL}`);
    expect(row(localizedPage(locale, "watermark-text"), "| fontSize |")).toContain(`${PIXEL}`);
  });

  it.each(LOCALES)("%s engine and unbounded rows no longer name the old cap", (locale) => {
    expect(row(localizedPage(locale, "circle-crop"), "| outputSize |")).not.toContain("4096");
    expect(row(localizedPage(locale, "border"), "| borderWidth |")).not.toContain("2000");
    expect(row(localizedPage(locale, "lqip-placeholder"), "| width |")).not.toContain("4-64");
    expect(row(localizedPage(locale, "watermark-text"), "| fontSize |")).not.toContain("1000");
    expect(row(localizedPage(locale, "sharpening"), "| amount |")).toContain("100000000");
    expect(row(localizedPage(locale, "sharpening"), "| amount |")).not.toContain("0 to 1000");
    expect(localizedPage(locale, "qr-generate")).not.toContain("2000");
    expect(row(localizedPage(locale, "text-overlay"), "| text |")).not.toContain("500");
    expect(row(localizedPage(locale, "barcode-generate"), "| text |")).not.toContain("256");
  });
});

interface TextProperty {
  description?: string;
  maxLength?: number;
}
interface ToolOperation {
  post: {
    requestBody: {
      content: Record<string, { schema: { properties: Record<string, TextProperty> } }>;
    };
  };
}
interface Spec {
  paths: Record<string, ToolOperation>;
}

const textProperty = (spec: Spec, tool: string) =>
  spec.paths[`/api/v1/tools/image/${tool}`].post.requestBody.content["application/json"].schema
    .properties.text;

const settingsDescription = (spec: Spec, tool: string) =>
  spec.paths[`/api/v1/tools/image/${tool}`].post.requestBody.content["multipart/form-data"].schema
    .properties.settings.description ?? "";

const settingsLine = (description: string, prefix: string) =>
  description.split("\n").find((line) => line.trimStart().startsWith(prefix)) ?? "";

const parenthetical = (line: string) => line.match(/[（(]([^）)]*)[）)]/)?.[1] ?? "";

describe("OpenAPI docs use the same caps in every locale (#5767)", () => {
  const assertCaps = (spec: Spec) => {
    expect(settingsLine(settingsDescription(spec, "border"), "- `borderWidth`")).toContain(
      `${PIXEL}`,
    );
    expect(settingsLine(settingsDescription(spec, "border"), "- `borderWidth`")).not.toContain(
      "2000",
    );
    expect(settingsLine(settingsDescription(spec, "circle-crop"), "- `outputSize`")).toContain(
      `${PIXEL}`,
    );
    expect(settingsLine(settingsDescription(spec, "circle-crop"), "- `outputSize`")).not.toContain(
      "4096",
    );
    expect(settingsLine(settingsDescription(spec, "lqip-placeholder"), "- `width`")).toContain(
      `${PIXEL}`,
    );
    expect(settingsLine(settingsDescription(spec, "lqip-placeholder"), "- `width`")).not.toMatch(
      /\b64\b/,
    );
    expect(settingsLine(settingsDescription(spec, "watermark-text"), "- `fontSize`")).toContain(
      `${PIXEL}`,
    );
    expect(settingsLine(settingsDescription(spec, "watermark-text"), "- `fontSize`")).not.toMatch(
      /\b1000\b/,
    );
    expect(settingsLine(settingsDescription(spec, "sharpening"), "- `amount`")).toContain(
      `${TOOL_SETTING_LIMITS.sharpening.amount}`,
    );
    expect(settingsLine(settingsDescription(spec, "sharpening"), "- `amount`")).not.toMatch(
      /\b1000\b/,
    );
    expect(settingsLine(settingsDescription(spec, "text-overlay"), "- `text`")).not.toMatch(
      /\b500\b/,
    );
    expect(
      parenthetical(settingsLine(settingsDescription(spec, "adjust-colors"), "- `hue`")),
    ).not.toContain("180");
    expect(textProperty(spec, "qr-generate").maxLength).toBe(
      TOOL_SETTING_LIMITS["qr-generate"].textLength,
    );
    expect(textProperty(spec, "barcode-generate").maxLength).toBeUndefined();
    expect(textProperty(spec, "barcode-generate").description).not.toMatch(/\b256\b/);
  };

  it("English spec names the new limits", () => {
    const raw = specFile("en");
    expect(raw).toContain("no fixed length limit");
    expect(raw).toContain("no fixed limit; each format rejects");
    assertCaps(load(raw) as Spec);
  });

  it.each(LOCALES)("%s localized spec matches the English caps", (locale) => {
    assertCaps(load(specFile(locale)) as Spec);
  });
});
