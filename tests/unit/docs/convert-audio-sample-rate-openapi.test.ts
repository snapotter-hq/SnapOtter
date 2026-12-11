// #5980: the convert-audio settings block omitted sampleRate while the route
// accepts it and the docs page documents it. Pin the bullet in English, in the
// docs page, and in every locale spec, with the i18n stamps that prove each
// translation still tracks the current English source.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as apiAdapter } from "../../../scripts/i18n/adapters/api-spec.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

const UNIT_ID =
  "ptr:/paths/~1api~1v1~1tools~1audio~1convert-audio/post/requestBody/content/multipart~1form-data/schema/properties/settings/description";
const RATES = ["8000", "16000", "22050", "32000", "44100", "48000", "96000"];
const LOCALES: string[] = localeCodes();
const NON_ENGLISH = LOCALES.filter((code) => code !== "en");

async function englishSettingsText(): Promise<string> {
  const unit = (await apiAdapter.extract()).find((u: { id: string }) => u.id === UNIT_ID);
  if (!unit) throw new Error("missing English convert-audio settings unit");
  return unit.sourceText;
}

describe("convert-audio sampleRate is documented in the OpenAPI settings block (#5980)", () => {
  it("lists sampleRate and every accepted rate in English", async () => {
    const text = await englishSettingsText();
    expect(text).toContain("`sampleRate`");
    for (const rate of RATES) expect(text, rate).toContain(rate);
    expect(text).toContain("default source rate");
    expect(text).toContain("Output sample rate in Hz");
    expect(text).toContain("Omit to keep the source rate");
  });

  it("keeps sampleRate after targetSizeKb, matching the docs page order", async () => {
    const text = await englishSettingsText();
    expect(text.indexOf("`sampleRate`")).toBeGreaterThan(text.indexOf("`targetSizeKb`"));
    const page = readFileSync(
      join(process.cwd(), "apps/docs/tools/audio/convert-audio.md"),
      "utf8",
    );
    expect(page).toContain("| sampleRate |");
    for (const rate of RATES) expect(page, rate).toContain(rate);
  });

  it.each(NON_ENGLISH)(
    "%s translates the bullet and stamps the current English hash",
    async (locale) => {
      const unit = (await apiAdapter.extract()).find((u: { id: string }) => u.id === UNIT_ID);
      if (!unit) throw new Error("missing English convert-audio settings unit");
      const entry = (await apiAdapter.load(locale)).get(UNIT_ID);
      if (!entry) throw new Error(`${locale}: missing convert-audio settings description`);
      expect(entry.sourceHash, `${locale}: sourceHash`).toBe(hash(unit.sourceText));
      expect(entry.outputHash, `${locale}: outputHash`).toBe(hash(entry.text));
      expect(entry.text, `${locale}: sampleRate`).toContain("`sampleRate`");
      for (const rate of RATES) expect(entry.text, `${locale}: ${rate}`).toContain(rate);
      expect(entry.text, `${locale}: stays translated`).not.toBe(unit.sourceText);
      expect(entry.stale, `${locale}: stale`).toBeUndefined();
    },
  );
});
