import { en, TOOLS } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { fr } from "@snapotter/shared/i18n/fr.js";
import Fuse from "fuse.js";
import { describe, expect, it } from "vitest";
import { FUSE_OPTIONS, localizeToolSearchText, searchToolList } from "@/hooks/use-fuse-search";

// The German UI's index: English metadata plus the translated names.
const germanTools = localizeToolSearchText(TOOLS, "de", de);
const germanFuse = new Fuse(germanTools, FUSE_OPTIONS);

function searchGerman(q: string) {
  return searchToolList(germanFuse, germanTools, q, "de").map((tool) => tool.id);
}

describe("a query in the UI's language finds the tool (#5410)", () => {
  it.each([
    // The reported query: the German name says "zusammenführen", this user typed
    // "Zusammenfügen".
    ["PDF Zusammenfügen", "merge-pdf"],
    // The translated name itself, which reads differently from the English one.
    ["PDFs zusammenführen", "merge-pdf"],
    ["Bild zuschneiden", "crop"],
  ])("%s finds %s", (q, id) => {
    expect(searchGerman(q).slice(0, 5)).toContain(id);
  });

  it("leads with merge-pdf for the reported query", () => {
    expect(searchGerman("PDF Zusammenfügen")[0]).toBe("merge-pdf");
  });

  it("works from the translated name alone, with no verb alias", () => {
    // French has no merge alias, so this only passes because the translated
    // name is in the index.
    const frenchTools = localizeToolSearchText(TOOLS, "fr", fr);
    const frenchFuse = new Fuse(frenchTools, FUSE_OPTIONS);
    expect(searchToolList(frenchFuse, frenchTools, "Fusionner PDF", "fr")[0]?.id).toBe("merge-pdf");
  });
});

describe("the English catalog still answers an English query in a translated UI", () => {
  it.each([
    ["merge pdf", "merge-pdf"],
    ["crop image", "crop"],
    ["jpg to png", "jpg-to-png"],
  ])("%s finds %s", (q, id) => {
    expect(searchGerman(q).slice(0, 5)).toContain(id);
  });
});

describe("the English locale indexes exactly what it indexed before (#5410)", () => {
  it("returns the untouched list for en", () => {
    expect(localizeToolSearchText(TOOLS, "en", en)).toBe(TOOLS);
  });

  it("skips a translation that repeats the English field", () => {
    const crop = TOOLS.find((tool) => tool.id === "crop");
    if (!crop) throw new Error("crop is missing from TOOLS");
    const sameText = {
      ...de,
      tools: { ...de.tools, crop: { name: crop.name, description: crop.description } },
    };
    const localized = localizeToolSearchText([crop], "de", sameText as typeof de);
    expect(localized[0]).toBe(crop);
  });
});
