import { en, TOOLS, type TranslationKeys } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { fr } from "@snapotter/shared/i18n/fr.js";
import { nl } from "@snapotter/shared/i18n/nl.js";
import { sv } from "@snapotter/shared/i18n/sv.js";
import Fuse from "fuse.js";
import { describe, expect, it } from "vitest";
import { FUSE_OPTIONS, localizeToolSearchText, searchToolList } from "@/hooks/use-fuse-search";

// The German UI's index: English metadata plus the translated names.
const germanTools = localizeToolSearchText(TOOLS, "de", de);
const germanFuse = new Fuse(germanTools, FUSE_OPTIONS);

function searchGerman(q: string) {
  return searchToolList(germanFuse, germanTools, q, "de").map((tool) => tool.id);
}

function searchIn(locale: string, t: TranslationKeys, q: string) {
  const tools = localizeToolSearchText(TOOLS, locale, t);
  return searchToolList(new Fuse(tools, FUSE_OPTIONS), tools, q, locale).map((tool) => tool.id);
}

const isSizePreset = (id: string) => id.startsWith("compress-image-to-");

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

// #5857: the bare-modality rule read English only, so "Bild" ranked the size
// presets ahead of the general image tools instead of the way "image" does.
describe("a bare modality word in the UI's language gets the English rule (#5857)", () => {
  it.each([
    { locale: "de", t: de, q: "Bild" },
    { locale: "nl", t: nl, q: "Afbeelding" },
    { locale: "sv", t: sv, q: "Bild" },
  ])("$locale's $q moves the size presets behind the general tools", ({ locale, t, q }) => {
    const ids = searchIn(locale, t, q);
    const presets = ids.filter(isSizePreset);
    expect(presets).toHaveLength(5);
    expect(ids.slice(-5)).toEqual(presets);
    expect(ids.slice(0, 5).filter(isSizePreset)).toEqual([]);
  });

  it("leaves a sized German query alone so its preset still leads", () => {
    expect(searchGerman("Bild auf 20 KB")[0]).toBe("compress-image-to-20kb");
  });
});

// #5857: withConverterFallback parsed only "x to y", so a native connective got
// no converter fallback and the pair came back empty.
describe("a native direction connective reaches the converter fallback (#5857)", () => {
  it.each([
    { locale: "de", t: de, q: "wav nach aac" },
    { locale: "sv", t: sv, q: "wav till aac" },
    { locale: "nl", t: nl, q: "wav naar aac" },
  ])("$locale's $q leads with the audio converter", ({ locale, t, q }) => {
    expect(searchIn(locale, t, q)[0]).toBe("convert-audio");
  });

  it.each([
    { locale: "de", t: de, q: "jpg nach bmp" },
    { locale: "nl", t: nl, q: "jpg naar bmp" },
  ])("$locale's $q leads with the image converter", ({ locale, t, q }) => {
    expect(searchIn(locale, t, q)[0]).toBe("convert");
  });

  it("still leads a dedicated pair with its own tool", () => {
    expect(searchGerman("jpg nach png")[0]).toBe("jpg-to-png");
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
