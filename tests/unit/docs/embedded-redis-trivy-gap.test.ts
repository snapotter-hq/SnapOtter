// #5877: the Compliance Artifacts table lists the image SBOMs and the Trivy
// vulnerability scans side by side, so a reader can infer the scan covers
// everything the SBOM names. For the embedded Redis it does not: #734 turned
// Redis into a source build, syft still records the binary through its
// classifier (#5834), and Trivy has no package database to read it from.
// The caveat lives in the info box under "Running your own scan"; pin the
// English sentence and keep every locale's box naming Redis next to Trivy so
// a re-translation cannot quietly drop the gap.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
// The anchor is identical in every locale, so one lookup finds the section.
const ANCHOR = "{#compliance-artifacts}";

function complianceInfoBox(locale: string): string {
  const file = locale === "en" ? "guide/security.md" : `${locale}/guide/security.md`;
  const text = readFileSync(path.join(DOCS_DIR, file), "utf8");
  const section = text.indexOf(ANCHOR);
  expect(section, `${file} has no Compliance Artifacts section`).toBeGreaterThan(-1);
  const info = text.indexOf("::: info", section);
  expect(info, `${file} has no info box in Compliance Artifacts`).toBeGreaterThan(-1);
  const end = text.indexOf("\n:::", info + 1);
  expect(end, `${file} has an unterminated info box`).toBeGreaterThan(info);
  return text.slice(info, end);
}

describe("security docs state the Trivy gap for the embedded Redis", () => {
  it("names the source build and the missing Trivy entry in English", () => {
    const box = complianceInfoBox("en");
    expect(box).toContain("appears in the image SBOM but not in the Trivy report");
    expect(box).toContain("Embedded Redis Freshness");
  });

  it.each(SUPPORTED_LOCALES.filter(({ code }) => code !== "en").map(({ code }) => code))(
    "%s keeps the embedded Redis caveat in the same info box",
    (locale) => {
      const box = complianceInfoBox(locale);
      expect(box).toContain("Redis");
      expect(box).toContain("SBOM");
      expect(box).toContain("Trivy");
    },
  );
});
