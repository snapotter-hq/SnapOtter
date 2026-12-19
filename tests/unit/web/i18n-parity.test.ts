/**
 * i18n cross-locale key parity guard.
 *
 * Asserts that every locale in SUPPORTED_LOCALES has exactly the same key set
 * as en.ts (the reference locale). Missing or extra keys in any locale fail
 * the test.
 *
 * Runtime behavior: loadTranslations() falls back to `en` when a locale file
 * fails to load or the named export is not found (no crash). So missing keys
 * do not crash the app, but they cause untranslated English text to appear for
 * users of that locale. This guard catches that drift at PR time.
 *
 * Real bug found and fixed: zh-CN and pt-BR exported only a camelCase named
 * export (e.g. `zhCN`) with no `export default`. loadTranslations looks up
 * `mod[locale]` (e.g. `mod["zh-CN"]`), which fails for dashed locale codes.
 * Without a default export fallback, these two locales silently returned
 * English. Fixed by adding `export default` to both files.
 */

import { en, loadTranslations, SUPPORTED_LOCALES, TOOLS } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const PLURAL_CATEGORY_KEYS = new Set(["zero", "one", "two", "few", "many", "other"]);

/**
 * A pluralized string: `{ one, [few, many...], other }`. Locales legitimately
 * carry different category sets (ru/uk/pl add few/many, ar adds four more), so
 * the guard treats the whole object as one leaf and compares the key path, not
 * each locale's categories (#1146).
 */
function isPluralForms(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.one === "string" &&
    typeof record.other === "string" &&
    Object.keys(record).every((key) => PLURAL_CATEGORY_KEYS.has(key))
  );
}

/** Every path that holds a plural forms object in the en catalog. */
function getPluralPaths(obj: Record<string, unknown>, prefix = ""): string[] {
  const paths: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isPluralForms(v)) paths.push(path);
    else if (v && typeof v === "object" && !Array.isArray(v)) {
      paths.push(...getPluralPaths(v as Record<string, unknown>, path));
    }
  }
  return paths;
}

function getAtPath(obj: unknown, path: string): Record<string, unknown> | undefined {
  let cur: unknown = obj;
  for (const segment of path.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[segment];
  }
  return cur && typeof cur === "object" ? (cur as Record<string, unknown>) : undefined;
}

/** Recursively collect dot-separated key paths for array and plural leaves too. */
function getStructuralKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isPluralForms(v)) {
      keys.push(path);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...getStructuralKeys(v as Record<string, unknown>, path));
    } else {
      // Leaf: string, number, array, etc.
      keys.push(path);
    }
  }
  return keys;
}

/** Map every array-valued key path to its array. */
function getArrays(obj: Record<string, unknown>, prefix = ""): Map<string, unknown[]> {
  const arrays = new Map<string, unknown[]>();
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (Array.isArray(v)) {
      arrays.set(path, v);
    } else if (v && typeof v === "object") {
      for (const [p, a] of getArrays(v as Record<string, unknown>, path)) arrays.set(p, a);
    }
  }
  return arrays;
}

describe("i18n cross-locale parity", () => {
  const enKeys = new Set(getStructuralKeys(en as unknown as Record<string, unknown>));
  const enArrays = getArrays(en as unknown as Record<string, unknown>);
  const enPluralPaths = getPluralPaths(en as unknown as Record<string, unknown>);

  // ru/uk/pl read one/few/many and ar reads zero/one/two/few/many; a missing
  // category falls back to `other`, which reads wrong in that locale (#1146).
  it.each([
    ["ru", ["one", "few", "many", "other"]],
    ["uk", ["one", "few", "many", "other"]],
    ["pl", ["one", "few", "many", "other"]],
    ["ar", ["zero", "one", "two", "few", "many", "other"]],
  ] as const)("%s carries every plural category its rules select", async (code, categories) => {
    const translations = await loadTranslations(code);
    for (const path of enPluralPaths) {
      const forms = getAtPath(translations, path);
      for (const category of categories) {
        expect(forms?.[category], `${code} ${path} is missing "${category}"`).toEqual(
          expect.any(String),
        );
      }
    }
  });

  // The key-set check treats an array as one leaf, so a locale with fewer
  // entries passes it. Rotating-line components index these arrays with a
  // counter, and a short or blank entry renders as an empty line (#1268).
  it("en rotating-line arrays are present, non-empty, and have no blank entries", () => {
    // Pinned so a catalog reshape can't leave the per-locale check below
    // walking nothing.
    for (const path of [
      "auth.rotatingPhrases",
      "features.progressMessages",
      "toolPage.previewProgressMessages",
    ]) {
      expect(enArrays.has(path), `en has no array at ${path}`).toBe(true);
    }
    for (const [path, enArray] of enArrays) {
      // An empty array makes the components' `index % length` NaN.
      expect(enArray.length, `en ${path} is empty`).toBeGreaterThan(0);
      const blank = enArray.findIndex((entry) => typeof entry !== "string" || entry.trim() === "");
      expect(blank, `en ${path}[${blank}] is blank or not a string`).toBe(-1);
    }
  });

  it.each(SUPPORTED_LOCALES.filter((l) => l.code !== "en").map((l) => [l.code, l.name]))(
    "%s (%s) has the same array lengths as en, with no blank entries",
    async (code) => {
      const localeArrays = getArrays(
        (await loadTranslations(code)) as unknown as Record<string, unknown>,
      );
      for (const [path, enArray] of enArrays) {
        const localeArray = localeArrays.get(path);
        expect(localeArray, `locale "${code}" has no array at ${path}`).toBeDefined();
        expect(
          localeArray?.length,
          `locale "${code}" ${path} has ${localeArray?.length} entries, en has ${enArray.length}`,
        ).toBe(enArray.length);
        const blank = (localeArray ?? []).findIndex(
          (entry) => typeof entry !== "string" || entry.trim() === "",
        );
        expect(blank, `locale "${code}" ${path}[${blank}] is blank or not a string`).toBe(-1);
      }
    },
  );

  it("en reference locale has keys", () => {
    expect(enKeys.size).toBeGreaterThan(100);
  });

  it.each(SUPPORTED_LOCALES.map((l) => [l.code, l.name]))(
    "%s (%s) localizes every tool name and description",
    async (code) => {
      const translations = await loadTranslations(code);
      const tools = translations.tools as Record<string, { name?: string; description?: string }>;
      for (const tool of TOOLS) {
        const entry = tools[tool.id];
        expect(entry?.name?.trim(), `${code} is missing tools.${tool.id}.name`).toBeTruthy();
        expect(
          entry?.description?.trim(),
          `${code} is missing tools.${tool.id}.description`,
        ).toBeTruthy();
      }
    },
  );

  it("prunes unreferenced fragment keys left by the #907 tool-settings sweep (#911)", () => {
    const unreferencedSweepKeys = [
      "toolSettings.remove-bg.original",
      "toolSettings.image-enhancement.original",
      "toolSettings.find-duplicates-results.group",
      "toolSettings.find-duplicates-results.all",
      "toolSettings.crop-canvas.original",
      "toolSettings.color.original",
      "toolSettings.convert.original",
      "toolSettings.strip-metadata.original",
      "toolSettings.edit-metadata.original",
      "toolSettings.pdf-to-image.page",
      "toolSettings.pdf-to-image.converting2",
      "toolSettings.sharpening.original",
      "toolSettings.replace-color.original",
      "toolSettings.color-blindness.original",
      "toolSettings.upscale.original",
      "toolSettings.erase-object.original",
      "toolSettings.blur-faces.original",
      "toolSettings.enhance-faces.original",
      "toolSettings.red-eye-removal.original",
      "toolSettings.restore-photo.original",
      "toolSettings.colorize.original",
      "toolSettings.watermark-text.original",
      "toolSettings.watermark-image.original",
      "toolSettings.text-overlay.original",
      "toolSettings.compose.original",
      "toolSettings.info.mean",
      "toolSettings.info.max",
      "toolSettings.info.min",
      "toolSettings.collage.collage",
      "toolSettings.collage.images",
      "toolSettings.collage.loaded",
      "toolSettings.beautify.frame",
      "toolSettings.vectorize.original",
      "toolSettings.gif-tools.original",
    ];
    expect(unreferencedSweepKeys.filter((k) => enKeys.has(k))).toEqual([]);
  });

  it.each(SUPPORTED_LOCALES.filter((l) => l.code !== "en").map((l) => [l.code, l.name]))(
    "%s (%s) has the same key set as en",
    async (code) => {
      const translations = await loadTranslations(code);

      // If loadTranslations fell back to en, we get en back. That is a real
      // problem (the locale file failed to load). Detect this by checking
      // whether the returned object is literally the en reference.
      expect(
        translations !== en || code === "en",
        `locale "${code}" fell back to English -- check the file exports a default or named export matching the locale code`,
      ).toBe(true);

      const localeKeys = new Set(
        getStructuralKeys(translations as unknown as Record<string, unknown>),
      );

      const missing = [...enKeys].filter((k) => !localeKeys.has(k));
      const extra = [...localeKeys].filter((k) => !enKeys.has(k));

      expect(
        missing,
        `locale "${code}" is missing ${missing.length} keys from en:\n  ${missing.slice(0, 20).join("\n  ")}${missing.length > 20 ? `\n  ... and ${missing.length - 20} more` : ""}`,
      ).toEqual([]);

      expect(
        extra,
        `locale "${code}" has ${extra.length} extra keys not in en:\n  ${extra.slice(0, 20).join("\n  ")}${extra.length > 20 ? `\n  ... and ${extra.length - 20} more` : ""}`,
      ).toEqual([]);
    },
  );

  it("all dashed locales load their own translations (not en fallback)", async () => {
    const dashedLocales = SUPPORTED_LOCALES.filter((l) => l.code.includes("-"));
    for (const locale of dashedLocales) {
      const translations = await loadTranslations(locale.code);
      expect(
        translations !== en,
        `locale "${locale.code}" (${locale.name}) fell back to English -- this means ${locale.nativeName} users see untranslated UI`,
      ).toBe(true);
    }
  });

  it("loadTranslations returns en for unknown locale (graceful fallback)", async () => {
    const result = await loadTranslations("xx-FAKE");
    expect(result).toBe(en);
  });
});
