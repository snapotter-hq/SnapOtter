// #2167: the English remove-background page documents the effects endpoint's
// 410 BACKGROUND_REMOVAL_EXPIRED answer and the Phase 1 / Phase 2 parameter
// split (#2119, #2281). The translated copies must carry the same section and
// the same request examples. i18n:check cannot catch a lost code fence or an
// example left behind by an earlier revision: it only compares the English
// source hash, which a hand-restamped page keeps current. Compare the section
// markers, parameter-name rows, and fenced code blocks against English so none
// of it can drift again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { segmentFences, splitFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";

const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const PAGE = "tools/image/remove-background.md";
const EXPIRED_ANCHOR = "{#error-background-removal-expired-410}";

function readEnglish(): string {
  return readFileSync(path.join(DOCS_DIR, PAGE), "utf8");
}

function readLocale(code: string): string {
  return readFileSync(path.join(DOCS_DIR, code, PAGE), "utf8");
}

function codeFences(text: string): string[] {
  return segmentFences(splitFrontmatter(text).body)
    .filter((segment: { code: boolean }) => segment.code)
    .map((segment: { text: string }) => segment.text);
}

// First-column cells that are bare ASCII identifiers (file, model, edgeRefine,
// ...). Localized header words are capitalised or non-ASCII, so they drop out
// and the two lists can be compared positionally.
function parameterNames(text: string): string[] {
  return splitFrontmatter(text)
    .body.split("\n")
    .filter((line: string) => line.startsWith("|"))
    .map((line: string) => line.split("|")[1]?.trim() ?? "")
    .filter((cell: string) => /^[a-z][A-Za-z0-9]*$/.test(cell));
}

// The 410 heading line up to the next level-2 heading.
function expiredSection(text: string): string {
  const body = splitFrontmatter(text).body;
  const start = body.indexOf(EXPIRED_ANCHOR);
  if (start === -1) return "";
  const end = body.indexOf("\n## ", start);
  return end === -1 ? body.slice(start) : body.slice(start, end);
}

describe("remove-background docs i18n sync (#2167)", () => {
  const english = readEnglish();
  const expectedFences = codeFences(english);
  const expectedParameters = parameterNames(english);
  const expectedExpiredBlocks = expiredSection(english).split("\n\n").length;

  it("carries the 410 section in every locale", () => {
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === "en") continue;
      const expired = expiredSection(readLocale(code));
      expect(expired, `${code}/${PAGE} has no 410 section`).toContain(EXPIRED_ANCHOR);
      expect(expired, `${code}/${PAGE} lost the BACKGROUND_REMOVAL_EXPIRED sample`).toContain(
        "BACKGROUND_REMOVAL_EXPIRED",
      );
      expect(expired.split("\n\n").length, `${code}/${PAGE} 410 section lost a paragraph`).toBe(
        expectedExpiredBlocks,
      );
    }
  });

  it("keeps every locale's fenced code blocks identical to English", () => {
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === "en") continue;
      expect(
        codeFences(readLocale(code)),
        `${code}/${PAGE} drifted from the English examples`,
      ).toEqual(expectedFences);
    }
  });

  it("keeps the Phase 1 / Phase 2 parameter split in every locale", () => {
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === "en") continue;
      expect(parameterNames(readLocale(code)), `${code}/${PAGE} parameter rows drifted`).toEqual(
        expectedParameters,
      );
    }
  });
});
