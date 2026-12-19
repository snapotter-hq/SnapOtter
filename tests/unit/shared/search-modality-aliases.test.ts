import {
  isBareModalityQuery,
  LOCALIZED_MODALITY_ALIASES,
  MODALITY_ALIASES,
  modalityAliasFor,
  TOOLS,
  type TranslationKeys,
} from "@snapotter/shared";
import { ar } from "@snapotter/shared/i18n/ar.js";
import { de } from "@snapotter/shared/i18n/de.js";
import { es } from "@snapotter/shared/i18n/es.js";
import { fr } from "@snapotter/shared/i18n/fr.js";
import { hi } from "@snapotter/shared/i18n/hi.js";
import { id } from "@snapotter/shared/i18n/id.js";
import { it as itLocale } from "@snapotter/shared/i18n/it.js";
import { ja } from "@snapotter/shared/i18n/ja.js";
import { ko } from "@snapotter/shared/i18n/ko.js";
import { nl } from "@snapotter/shared/i18n/nl.js";
import { pl } from "@snapotter/shared/i18n/pl.js";
import { ptBR } from "@snapotter/shared/i18n/pt-BR.js";
import { ru } from "@snapotter/shared/i18n/ru.js";
import { sv } from "@snapotter/shared/i18n/sv.js";
import { th } from "@snapotter/shared/i18n/th.js";
import { tr } from "@snapotter/shared/i18n/tr.js";
import { uk } from "@snapotter/shared/i18n/uk.js";
import { vi } from "@snapotter/shared/i18n/vi.js";
import { zhCN } from "@snapotter/shared/i18n/zh-CN.js";
import { zhTW } from "@snapotter/shared/i18n/zh-TW.js";
import { describe, expect, it } from "vitest";

const LOCALIZED_TRANSLATIONS: Record<string, TranslationKeys> = {
  de,
  sv,
  nl,
  fr,
  es,
  ja,
  tr,
  "pt-BR": ptBR,
  it: itLocale,
  pl,
  ru,
  uk,
  ar,
  hi,
  vi,
  id,
  th,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  ko,
};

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
    expect(modalityAliasFor("görüntü", "tr")).toBe("image");
    expect(modalityAliasFor("imagem", "pt-BR")).toBe("image");
    expect(modalityAliasFor("immagine", "it")).toBe("image");
    expect(modalityAliasFor("obraz", "pl")).toBe("image");
    expect(modalityAliasFor("изображение", "ru")).toBe("image");
    expect(modalityAliasFor("зображення", "uk")).toBe("image");
    expect(modalityAliasFor("صورة", "ar")).toBe("image");
    expect(modalityAliasFor("इमेज", "hi")).toBe("image");
    expect(modalityAliasFor("ảnh", "vi")).toBe("image");
    expect(modalityAliasFor("gambar", "id")).toBe("image");
    expect(modalityAliasFor("ภาพ", "th")).toBe("image");
    expect(modalityAliasFor("图片", "zh-CN")).toBe("image");
    expect(modalityAliasFor("影像", "zh-TW")).toBe("image");
    expect(modalityAliasFor("이미지", "ko")).toBe("image");
    expect(modalityAliasFor("документ", "ru")).toBe("document");
    expect(modalityAliasFor("مستند", "ar")).toBe("document");
    expect(modalityAliasFor("tài liệu", "vi")).toBe("document");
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

  // #5907: every locale with its own word now gets the bare-modality rule.
  it("reads the remaining localized words", () => {
    expect(isBareModalityQuery("Görüntü", "tr")).toBe(true);
    expect(isBareModalityQuery("Imagem", "pt-BR")).toBe(true);
    expect(isBareModalityQuery("Immagine", "it")).toBe(true);
    expect(isBareModalityQuery("Obraz", "pl")).toBe(true);
    expect(isBareModalityQuery("Изображение", "ru")).toBe(true);
    expect(isBareModalityQuery("Зображення", "uk")).toBe(true);
    expect(isBareModalityQuery("صورة", "ar")).toBe(true);
    expect(isBareModalityQuery("इमेज", "hi")).toBe(true);
    expect(isBareModalityQuery("Ảnh", "vi")).toBe(true);
    expect(isBareModalityQuery("Gambar", "id")).toBe(true);
    expect(isBareModalityQuery("ภาพ", "th")).toBe(true);
    expect(isBareModalityQuery("图片", "zh-CN")).toBe(true);
    expect(isBareModalityQuery("影像", "zh-TW")).toBe(true);
    expect(isBareModalityQuery("이미지", "ko")).toBe(true);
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
