import { loadTranslations, SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

// The home tabs split document tools by whether they ingest a PDF, a rule users
// cannot see. The labels carry it instead: the PDF & Documents tab holds the
// tools that read PDFs, and Other files holds the converters that produce one.
// Keep the tab label distinct from the Files nav link, which points at the
// library.
describe("section labels", () => {
  it("names both PDFs and documents in English", async () => {
    const t = await loadTranslations("en");
    expect(t.sections.pdf).toBe("PDF & Documents");
    expect(t.sections.files).toBe("Other files");
  });

  it.each(SUPPORTED_LOCALES.map((l) => l.code))(
    "%s describes more than the format name on the PDF tab",
    async (code) => {
      const t = await loadTranslations(code);
      expect(t.sections.pdf).toContain("PDF");
      expect(t.sections.pdf.replace(/\s/g, "")).not.toBe("PDF");
    },
  );

  it.each(SUPPORTED_LOCALES.map((l) => l.code))(
    "%s keeps the Files tab distinct from the Files nav link",
    async (code) => {
      const t = await loadTranslations(code);
      expect(t.sections.files).not.toBe(t.sidebar.files);
    },
  );
});
