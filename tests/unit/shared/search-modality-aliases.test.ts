import {
  isBareModalityQuery,
  LOCALIZED_MODALITY_ALIASES,
  MODALITY_ALIASES,
  modalityAliasFor,
  TOOLS,
  type TranslationKeys,
} from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { es } from "@snapotter/shared/i18n/es.js";
import { fr } from "@snapotter/shared/i18n/fr.js";
import { ja } from "@snapotter/shared/i18n/ja.js";
import { nl } from "@snapotter/shared/i18n/nl.js";
import { sv } from "@snapotter/shared/i18n/sv.js";
import { describe, expect, it } from "vitest";

const LOCALIZED_TRANSLATIONS: Record<string, TranslationKeys> = { de, sv, nl, fr, es, ja };

describe("modalityAliasFor", () => {
  it("names the English modalities", () => {
    expect(modalityAliasFor("image")).toBe("image");
    expect(modalityAliasFor("videos")).toBe("video");
    expect(modalityAliasFor("audio")).toBe("audio");
    expect(modalityAliasFor("documents")).toBe("document");
    expect(modalityAliasFor("watermark")).toBeUndefined();
  });

  // #5857: "Bild" is the German word for image, and the ranking rule only fires
  // when it is recognized as the modality.
  it("names the localized modalities", () => {
    expect(modalityAliasFor("bild", "de")).toBe("image");
    expect(modalityAliasFor("bilder", "de")).toBe("image");
    expect(modalityAliasFor("foto", "de")).toBe("image");
    expect(modalityAliasFor("dokument", "de")).toBe("document");
    expect(modalityAliasFor("afbeelding", "nl")).toBe("image");
    expect(modalityAliasFor("bild", "sv")).toBe("image");
    expect(modalityAliasFor("ljud", "sv")).toBe("audio");
    expect(modalityAliasFor("vidéo", "fr")).toBe("video");
    expect(modalityAliasFor("imágenes", "es")).toBe("image");
    expect(modalityAliasFor("画像", "ja")).toBe("image");
  });

  it("folds accents, so the unaccented spelling names the same modality", () => {
    expect(modalityAliasFor("video", "es")).toBe("video");
    expect(modalityAliasFor("imagenes", "es")).toBe("image");
  });

  it("keeps the English words readable from every locale", () => {
    expect(modalityAliasFor("image", "de")).toBe("image");
    expect(modalityAliasFor("video", "nl")).toBe("video");
  });

  it("leaves a word alone in a locale that has no table for it", () => {
    expect(modalityAliasFor("bild", "ru")).toBeUndefined();
    expect(modalityAliasFor("image", "ru")).toBe("image");
  });
});

describe("isBareModalityQuery", () => {
  it.each(["image", "images", "photo", "picture", "video", "audio", "document"])(
    "reads the English bare modality %j",
    (query) => {
      expect(isBareModalityQuery(query)).toBe(true);
    },
  );

  it.each(["Bild", "Bilder", "Foto", "Dokument"])("reads the German %j", (query) => {
    expect(isBareModalityQuery(query, "de")).toBe(true);
  });

  it("reads the Dutch and Japanese words", () => {
    expect(isBareModalityQuery("Afbeelding", "nl")).toBe(true);
    expect(isBareModalityQuery("画像", "ja")).toBe(true);
  });

  // The locale is what makes it a bare modality query: the same word is not one
  // in the English catalog, and "Bild" must not start moving English results.
  it("does not read a German word as a bare modality query in English", () => {
    expect(isBareModalityQuery("Bild")).toBe(false);
    expect(isBareModalityQuery("Afbeelding")).toBe(false);
  });

  it("does not read a task or a sized query as one", () => {
    expect(isBareModalityQuery("Bild komprimieren", "de")).toBe(false);
    expect(isBareModalityQuery("Bild auf 20 KB", "de")).toBe(false);
    expect(isBareModalityQuery("image to pdf")).toBe(false);
  });
});

describe("every localized modality word appears in that locale's index", () => {
  it("anchors each table entry to the locale's own tool text", () => {
    for (const [locale, table] of Object.entries(LOCALIZED_MODALITY_ALIASES)) {
      const translations = LOCALIZED_TRANSLATIONS[locale];
      if (!translations) throw new Error(`no translations for ${locale}`);
      const tools = translations.tools as Record<string, { name?: string; description?: string }>;
      for (const [modality, words] of Object.entries(table)) {
        const pool = TOOLS.filter((tool) => tool.modality === modality);
        expect(pool.length, `${locale} has ${modality} tools`).toBeGreaterThan(0);
        const found = pool.some((tool) => {
          const entry = tools[tool.id];
          const text = `${entry?.name ?? ""} ${entry?.description ?? ""}`.toLowerCase();
          return words.some((word) => text.includes(word));
        });
        expect(found, `${locale} ${modality}: ${words.join(", ")}`).toBe(true);
      }
    }
  });

  it("keeps the English table the words the normalizer already canonicalizes", () => {
    expect(MODALITY_ALIASES.image).toEqual(["image", "images"]);
  });
});
