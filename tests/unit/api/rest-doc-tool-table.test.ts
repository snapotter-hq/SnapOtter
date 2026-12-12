/**
 * The Tools Reference tables in apps/docs/api/rest.md are hand-written, and
 * every tool added after the last pass went missing from them (#5047). Pin one
 * row per catalog tool so the next new tool fails here instead of drifting.
 * Conversion presets have their own page (/tools/conversion-presets); the
 * compression presets are named in one sentence rather than ten rows.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { COMPRESS_PRESETS } from "../../../packages/shared/src/compress-presets.js";
import { TOOLS } from "../../../packages/shared/src/constants.js";
import { CONVERSION_PRESET_BY_ID } from "../../../packages/shared/src/conversion-presets.js";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((code) => code !== "en");
const COMPRESS_PRESET_IDS = COMPRESS_PRESETS.map((p) => p.id);
const TABLE_IDS = TOOLS.map((t) => t.id).filter(
  (id) => !(id in CONVERSION_PRESET_BY_ID) && !COMPRESS_PRESET_IDS.includes(id),
);

function missingFrom(relPath: string): { rows: string[]; presets: string[] } {
  const doc = readFileSync(path.join(DOCS_DIR, relPath), "utf8");
  const rows = new Set([...doc.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]));
  return {
    rows: TABLE_IDS.filter((id) => !rows.has(id)),
    presets: COMPRESS_PRESET_IDS.filter((id) => !doc.includes(`\`${id}\``)),
  };
}

function fadeAudioSettings(relPath: string): string {
  const doc = readFileSync(path.join(DOCS_DIR, relPath), "utf8");
  const rows = doc.split("\n").filter((line) => line.startsWith("| `fade-audio` |"));
  if (rows.length !== 1) {
    throw new Error(`${relPath} expected 1 fade-audio row, found ${rows.length}`);
  }
  const cells = rows[0].split("|").map((cell) => cell.trim());
  if (cells.length < 5) {
    throw new Error(`${relPath} has malformed fade-audio row: ${rows[0]}`);
  }
  return cells[3];
}

describe("REST guide tool tables (#5047)", () => {
  it.each(["en", ...LOCALES])("%s rest.md names every catalog tool", (locale) => {
    const relPath = locale === "en" ? "api/rest.md" : `${locale}/api/rest.md`;
    expect(missingFrom(relPath)).toEqual({ rows: [], presets: [] });
  });
});

// #5588: the fade-audio route rejects fadeInS: 0 with fadeOutS: 0, and #4414
// fixed only the OpenAPI description. Pin the docs table's pair constraint
// across every locale so a re-stamp without the translated clause fails here.
describe("REST guide fade-audio pair constraint (#5588)", () => {
  it("documents the rule in the English row", () => {
    expect(fadeAudioSettings("api/rest.md")).toContain("at least one must be above 0");
  });

  it.each(["en", ...LOCALES])("%s rest.md states the constraint past both ranges", (locale) => {
    const relPath = locale === "en" ? "api/rest.md" : `${locale}/api/rest.md`;
    const settings = fadeAudioSettings(relPath);
    expect(settings).toContain("`fadeInS`");
    expect(settings).toContain("`fadeOutS`");
    expect(settings).toMatch(/`fadeInS`\s*[（(]0-30[)）]/);
    expect(settings).toMatch(/`fadeOutS`\s*[（(]0-30[)）]/);

    // The translated clause follows the second range, so a row that still ends
    // at fadeOutS (0-30) has only punctuation left after stripping.
    const clause = settings
      .slice(settings.lastIndexOf("0-30") + "0-30".length)
      .replaceAll(/[\s.,;:،؛、。/）)]/g, "");
    expect(clause.length).toBeGreaterThan(0);
  });
});

function rowSettings(relPath: string, toolId: string): string {
  const doc = readFileSync(path.join(DOCS_DIR, relPath), "utf8");
  const rows = doc.split("\n").filter((line) => line.startsWith(`| \`${toolId}\` |`));
  if (rows.length !== 1) {
    throw new Error(`${relPath} expected 1 ${toolId} row, found ${rows.length}`);
  }
  const cells = rows[0].split("|").map((cell) => cell.trim());
  if (cells.length < 5) {
    throw new Error(`${relPath} has malformed ${toolId} row: ${rows[0]}`);
  }
  return cells[3];
}

// #5981: #1060 and #1061 gave both tools a target-size mode, and the REST
// table still listed them as quality-only and bitrate-only. Pin the mode split
// and targetSizeKb in every locale: the added spans are code literals, so only
// punctuation differs between languages.
describe("REST guide target-size rows (#5981)", () => {
  it("documents mode and targetSizeKb for both tools in English", () => {
    expect(rowSettings("api/rest.md", "compress-video")).toContain("`mode` (quality/targetSize)");
    expect(rowSettings("api/rest.md", "compress-video")).toContain(
      "`quality` (light/balanced/strong)",
    );
    expect(rowSettings("api/rest.md", "compress-video")).toContain(
      "`resolution` (original/1080p/720p/480p)",
    );
    expect(rowSettings("api/rest.md", "compress-video")).toContain("`targetSizeKb`");
    expect(rowSettings("api/rest.md", "convert-audio")).toContain("`mode` (bitrate/targetSize)");
    expect(rowSettings("api/rest.md", "convert-audio")).toContain("`bitrateKbps` (32-320)");
    expect(rowSettings("api/rest.md", "convert-audio")).toContain("`targetSizeKb`");
  });

  it.each(["en", ...LOCALES])("%s lists both target-size modes and targetSizeKb", (locale) => {
    const relPath = locale === "en" ? "api/rest.md" : `${locale}/api/rest.md`;
    const video = rowSettings(relPath, "compress-video");
    expect(video, `${relPath}: compress-video mode`).toContain("`mode`");
    expect(video, `${relPath}: compress-video mode values`).toContain("quality/targetSize");
    expect(video, `${relPath}: compress-video target`).toContain("`targetSizeKb`");
    const audio = rowSettings(relPath, "convert-audio");
    expect(audio, `${relPath}: convert-audio mode`).toContain("`mode`");
    expect(audio, `${relPath}: convert-audio mode values`).toContain("bitrate/targetSize");
    expect(audio, `${relPath}: convert-audio target`).toContain("`targetSizeKb`");
  });
});

// #5998: the convert-audio route accepts sampleRate (8000-96000), and #5974
// made target mode derive the MP3 bitrate cap from that rate, so a reader who
// cannot see the setting cannot see what caps the derived bitrate.
describe("REST guide convert-audio sampleRate (#5998)", () => {
  it("documents sampleRate in the English row", () => {
    expect(rowSettings("api/rest.md", "convert-audio")).toContain("`sampleRate`");
  });

  it.each(["en", ...LOCALES])("%s rest.md lists sampleRate", (locale) => {
    const relPath = locale === "en" ? "api/rest.md" : `${locale}/api/rest.md`;
    expect(rowSettings(relPath, "convert-audio")).toContain("`sampleRate`");
  });
});

// rest.md carries human-refined copy, so the stamps are the only proof the copy
// was revisited after the English changed (#5981, restamped again by #5998).
// Either provenance is valid: a refresh through the documented --refresh-stale
// batch re-translates a stale human page and stamps it `machine` (#6080). What
// the stamps must show is a current source hash and an output hash matching the
// text, which also proves nobody hand-edited the copy after the last write.
describe("REST guide i18n stamps", () => {
  const adapter = createDocsAdapter();
  const unitId = "api/rest.md";
  let englishHash = "";

  beforeAll(async () => {
    const unit = (await adapter.extract()).find((u) => u.id === unitId);
    expect(unit).toBeDefined();
    englishHash = hash(unit?.sourceText ?? "");
  });

  it.each(LOCALES)("%s was restamped from the current English", async (locale) => {
    const entry = (await adapter.load(locale)).get(unitId);
    expect(entry).toBeDefined();
    expect(["human", "machine"]).toContain(entry?.provenance);
    expect(entry?.sourceHash).toBe(englishHash);
    expect(entry?.outputHash).toBe(hash(entry?.text ?? ""));
  });
});
