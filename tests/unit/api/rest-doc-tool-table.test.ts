/**
 * The Tools Reference tables in apps/docs/api/rest.md are hand-written, and
 * every tool added after the last pass went missing from them (#5047). Pin one
 * row per catalog tool so the next new tool fails here instead of drifting.
 * Conversion presets have their own page (/tools/conversion-presets); the
 * compression presets are named in one sentence rather than ten rows.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMPRESS_PRESETS } from "../../../packages/shared/src/compress-presets.js";
import { TOOLS } from "../../../packages/shared/src/constants.js";
import { CONVERSION_PRESET_BY_ID } from "../../../packages/shared/src/conversion-presets.js";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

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
