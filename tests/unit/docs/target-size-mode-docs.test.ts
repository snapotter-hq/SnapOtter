// #5974: convert-audio and compress-video both accept a target file size, and
// neither the API reference nor the tool docs pages said so. Pin the mode, the
// settings rows, the refusal codes, and the i18n bookkeeping on every locale.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as apiAdapter } from "../../../scripts/i18n/adapters/api-spec.mjs";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

const ROOT = process.cwd();
const LOCALES: string[] = localeCodes();
const NON_ENGLISH = LOCALES.filter((code) => code !== "en");

const API_UNITS = {
  "compress-video":
    "ptr:/paths/~1api~1v1~1tools~1video~1compress-video/post/requestBody/content/multipart~1form-data/schema/properties/settings/description",
  "convert-audio":
    "ptr:/paths/~1api~1v1~1tools~1audio~1convert-audio/post/requestBody/content/multipart~1form-data/schema/properties/settings/description",
} as const;

const PAGES = {
  "convert-audio": "tools/audio/convert-audio.md",
  "compress-video": "tools/video/compress-video.md",
} as const;

function docsPage(locale: string, tool: keyof typeof PAGES): string {
  const rel = locale === "en" ? PAGES[tool] : join(locale, PAGES[tool]);
  return readFileSync(join(ROOT, "apps/docs", rel), "utf8");
}

async function settingsText(locale: string, tool: keyof typeof API_UNITS): Promise<string> {
  const units = await apiAdapter.extract();
  const unit = units.find((u: { id: string }) => u.id === API_UNITS[tool]);
  if (!unit) throw new Error(`missing English api unit for ${tool}`);
  if (locale === "en") return unit.sourceText;
  const entry = (await apiAdapter.load(locale)).get(unit.id);
  if (!entry) throw new Error(`${locale}: missing ${tool} settings description`);
  return entry.text;
}

describe("target-size mode is documented for convert-audio and compress-video (#5974)", () => {
  it("names mode and targetSizeKb in both English settings descriptions", async () => {
    for (const tool of Object.keys(API_UNITS) as Array<keyof typeof API_UNITS>) {
      const text = await settingsText("en", tool);
      expect(text, tool).toContain("`mode`");
      expect(text, tool).toContain("`targetSizeKb`");
      expect(text, tool).toContain("`targetKb`");
      expect(text, tool).toContain("`targetMet`");
    }
    expect(await settingsText("en", "compress-video")).toContain("TARGET_SIZE_EXCEEDED");
    expect(await settingsText("en", "convert-audio")).toContain("AUDIO_TARGET_FORMAT_UNSUPPORTED");
    expect(await settingsText("en", "convert-audio")).toContain("AUDIO_TARGET_UNREACHABLE");
  });

  it.each(NON_ENGLISH)(
    "%s translates both settings units and stamps current hashes",
    async (locale) => {
      const units = await apiAdapter.extract();
      const stored = await apiAdapter.load(locale);
      for (const tool of Object.keys(API_UNITS) as Array<keyof typeof API_UNITS>) {
        const unit = units.find((u: { id: string }) => u.id === API_UNITS[tool]);
        if (!unit) throw new Error(`missing English api unit for ${tool}`);
        const entry = stored.get(unit.id);
        if (!entry) throw new Error(`${locale}: missing ${tool} settings description`);
        expect(entry.sourceHash, `${locale}: ${tool} sourceHash`).toBe(hash(unit.sourceText));
        expect(entry.text, `${locale}: ${tool} mode`).toContain("targetSizeKb");
        expect(entry.text, `${locale}: ${tool} stays translated`).not.toBe(unit.sourceText);
      }
    },
  );

  it.each(LOCALES)("%s documents the two settings rows on both pages", (locale) => {
    for (const tool of Object.keys(PAGES) as Array<keyof typeof PAGES>) {
      const rows = docsPage(locale, tool).split("\n");
      expect(
        rows.filter((line) => line.startsWith("| mode |")),
        `${locale}: ${tool} mode row`,
      ).toHaveLength(1);
      expect(
        rows.filter((line) => line.startsWith("| targetSizeKb |")),
        `${locale}: ${tool} targetSizeKb row`,
      ).toHaveLength(1);
    }
    expect(docsPage(locale, "convert-audio")).toContain("AUDIO_TARGET_UNREACHABLE");
    expect(docsPage(locale, "convert-audio")).toContain("AUDIO_TARGET_FORMAT_UNSUPPORTED");
    expect(docsPage(locale, "compress-video")).toContain("TARGET_SIZE_EXCEEDED");
    expect(docsPage(locale, "compress-video")).toContain("MEDIA_UNDECODABLE");
  });

  it.each(NON_ENGLISH)("%s carries the current docs source hash for both pages", async (locale) => {
    const units = await docsAdapter.extract();
    const stored = await docsAdapter.load(locale);
    for (const page of Object.values(PAGES)) {
      const unit = units.find((u: { id: string }) => u.id === page);
      if (!unit) throw new Error(`missing English docs page ${page}`);
      const entry = stored.get(page);
      if (!entry) throw new Error(`${locale}: missing ${page}`);
      expect(entry.sourceHash, `${locale}: ${page}`).toBe(hash(unit.sourceText));
      expect(entry.text, `${locale}: ${page} translated`).not.toBe(unit.sourceText);
    }
  });

  it("states the video presets and the audio floor in English", () => {
    const video = docsPage("en", "compress-video");
    for (const token of ["Discord (10 MB)", "WhatsApp (16 MB)", "Email (25 MB)"]) {
      expect(video, token).toContain(token);
    }
    expect(docsPage("en", "convert-audio")).toContain("32 kbps");
  });
});
