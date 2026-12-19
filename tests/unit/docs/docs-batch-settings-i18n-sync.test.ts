// tests/unit/docs/docs-batch-settings-i18n-sync.test.ts
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as apiAdapter } from "../../../scripts/i18n/adapters/api-spec.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// Human-provenance docs pages are translated by hand, and the pipeline only
// checks their source hash, not the new prose. Pin the settings added by this
// batch in every locale so a dropped row or a missing translation fails here.

const ROOT = process.cwd();
const LOCALES: string[] = localeCodes();
const NON_ENGLISH = LOCALES.filter((code) => code !== "en");

function page(locale: string, unit: string): string {
  const rel = locale === "en" ? unit : join(locale, unit);
  return readFileSync(join(ROOT, "apps/docs", rel), "utf8");
}

function lines(locale: string, unit: string): string[] {
  return page(locale, unit).split("\n");
}

const apiUnits = apiAdapter.extract();
const apiEntries = new Map(NON_ENGLISH.map((code) => [code, apiAdapter.load(code)]));

async function settingsText(locale: string, toolId: "compress" | "nup-pdf"): Promise<string> {
  const units = await apiUnits;
  const id =
    toolId === "compress"
      ? "ptr:/paths/~1api~1v1~1tools~1image~1compress/post/requestBody/content/multipart~1form-data/schema/properties/settings/description"
      : "ptr:/paths/~1api~1v1~1tools~1pdf~1nup-pdf/post/requestBody/content/multipart~1form-data/schema/properties/settings/description";
  const unit = units.find((u: { id: string }) => u.id === id);
  if (!unit) throw new Error(`no api unit ${id}`);
  if (locale === "en") return unit.sourceText;
  const entry = (await apiEntries.get(locale))?.get(unit.id);
  if (!entry) throw new Error(`${locale}: no ${toolId} unit`);
  return entry.text;
}

describe("docs batch settings are present in every locale", () => {
  it.each(LOCALES)("%s has the new image-dpi page", (locale) => {
    const text = page(locale, "tools/image/image-dpi.md");
    for (const token of [
      "metadataOnly",
      "resample",
      "DPI_UNSUPPORTED_FORMAT",
      "RESULT_TOO_LARGE",
    ]) {
      expect(text, `${locale}: ${token}`).toContain(token);
    }
  });

  it.each(LOCALES)("%s has the new signature-for-forms page", (locale) => {
    const text = page(locale, "tools/image/signature-for-forms.md");
    for (const token of ["maxSizeKb", "threshold", "TARGET_SIZE_UNREACHABLE", "NO_SIGNATURE_INK"]) {
      expect(text, `${locale}: ${token}`).toContain(token);
    }
  });

  it.each(LOCALES)("%s documents the nup-pdf margin", async (locale) => {
    const rows = lines(locale, "tools/pdf/nup-pdf.md").filter((line) =>
      line.startsWith("| margin |"),
    );
    expect(rows, `${locale}: margin row`).toHaveLength(1);
    expect(rows[0], `${locale}: margin range`).toContain("72");
    expect(await settingsText(locale, "nup-pdf"), `${locale}: margin bullet`).toContain("margin");
  });

  it.each(LOCALES)("%s documents compress minSize", async (locale) => {
    const rows = lines(locale, "tools/image/compress.md").filter((line) =>
      line.startsWith("| minSizeKb |"),
    );
    expect(rows, `${locale}: minSizeKb row`).toHaveLength(1);
    expect(page(locale, "tools/image/compress.md"), `${locale}: unreachable code`).toContain(
      "MIN_SIZE_UNREACHABLE",
    );
    const settings = await settingsText(locale, "compress");
    expect(settings, `${locale}: minSizeKb bullet`).toContain("minSizeKb");
  });

  it.each(LOCALES)("%s documents resize presets and background", (locale) => {
    const resize = lines(locale, "tools/image/resize.md");
    for (const prefix of ["| preset |", "| background |"]) {
      expect(
        resize.filter((line) => line.startsWith(prefix)),
        `${locale}: ${prefix} row`,
      ).toHaveLength(1);
    }
    expect(page(locale, "tools/image/resize.md"), `${locale}: presets anchor`).toContain(
      "{#social-media-presets}",
    );
  });

  it.each(LOCALES)("%s names the new settings in the REST tool table", (locale) => {
    const rest = lines(locale, "api/rest.md");
    const nup = rest.find((line) => line.startsWith("| `nup-pdf` |"));
    const resize = rest.find((line) => line.startsWith("| `resize` |"));
    expect(nup, `${locale}: nup-pdf row`).toContain("`margin`");
    expect(resize, `${locale}: resize row`).toContain("`preset`");
    expect(resize, `${locale}: resize row`).toContain("`background`");
  });

  it("has every new page on disk", () => {
    for (const locale of LOCALES) {
      for (const unit of ["tools/image/image-dpi.md", "tools/image/signature-for-forms.md"]) {
        const rel = locale === "en" ? unit : join(locale, unit);
        expect(existsSync(join(ROOT, "apps/docs", rel)), `${locale}: ${unit}`).toBe(true);
      }
    }
  });
});
