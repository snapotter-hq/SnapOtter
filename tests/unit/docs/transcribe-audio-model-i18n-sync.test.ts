/**
 * #5866: transcribe-audio gained a `model` setting in #5860 (tiny, base, small,
 * medium; `small` stays the default and is the only size the transcription
 * bundle ships). The tool page and the AI reference are hand-maintained per
 * locale, so pin the row in both pages and keep every locale's i18n
 * bookkeeping stamped from the current English source.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { splitFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const docsRoot = join(root, "apps/docs");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");
const AUDIO_UNIT = "tools/audio/transcribe-audio.md";
const API_UNIT = "api/ai.md";
const SIZES = ["tiny", "base", "small", "medium"];

const read = (locale: string, unit: string) =>
  readFileSync(join(docsRoot, locale === "en" ? unit : join(locale, unit)), "utf8");

// The Transcribe Audio section of the AI reference. Anchors are stable across
// locales, and the file has other `model` rows in neighbouring tools.
function transcribeSection(locale: string): string[] {
  const { body } = splitFrontmatter(read(locale, API_UNIT)) as { body: string };
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.includes("{#transcribe-audio}"));
  if (start === -1) throw new Error(`${locale}: no transcribe-audio section`);
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end);
}

function singleRow(rows: string[], prefix: string, where: string): string {
  const matching = rows.filter((line) => line.startsWith(prefix));
  if (matching.length !== 1) {
    throw new Error(`${where}: expected 1 row "${prefix}", found ${matching.length}`);
  }
  return matching[0] as string;
}

const audioRow = (locale: string) =>
  singleRow(read(locale, AUDIO_UNIT).split("\n"), "| model |", `${locale}/${AUDIO_UNIT}`);

const apiRow = (locale: string) =>
  singleRow(transcribeSection(locale), "| `model` |", `${locale}/${API_UNIT}`);

function expectModelRow(row: string, where: string) {
  for (const size of SIZES) expect(row, `${where}: ${size}`).toContain(size);
  expect(row, `${where}: default`).toContain('`"small"`');
  expect(row, `${where}: local model path`).toContain("faster-whisper-<size>");
  expect(row, `${where}: download flag`).toContain("SNAPOTTER_ALLOW_MODEL_DOWNLOAD");
  expect(row, `${where}: CPU cost`).toContain("CPU");
}

describe("transcribe-audio documents the model setting (#5866)", () => {
  it("adds the model row to both English pages", () => {
    expect(audioRow("en")).toContain("| string | No |");
    expectModelRow(audioRow("en"), "en audio");
    expect(apiRow("en")).toContain('| `"tiny"` \\| `"base"` \\| `"small"` \\| `"medium"` |');
    expectModelRow(apiRow("en"), "en api");
  });

  it.each(LOCALES)("%s keeps the model row in both pages", (locale) => {
    expectModelRow(audioRow(locale), `${locale} audio`);
    expectModelRow(apiRow(locale), `${locale} api`);
  });
});

describe("translated transcribe-audio docs are stamped from the current English (#5866)", () => {
  const adapter = createDocsAdapter({ root: docsRoot });

  it.each([AUDIO_UNIT, API_UNIT])(
    "%s stamps every locale with the current hashes",
    async (unit: string) => {
      const source = (await adapter.extract()).find((u: { id: string }) => u.id === unit);
      expect(source, unit).toBeDefined();
      const sourceHash = hash(source?.sourceText ?? "");

      for (const locale of LOCALES) {
        const entry = (await adapter.load(locale)).get(unit);
        expect(entry, locale).toBeDefined();
        expect(entry?.sourceHash, `${locale} sourceHash`).toBe(sourceHash);
        expect(entry?.outputHash, `${locale} outputHash`).toBe(hash(entry?.text ?? ""));
        expect(entry?.stale, `${locale} stale`).toBe(false);
      }
    },
  );
});
