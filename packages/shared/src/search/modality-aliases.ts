/**
 * Localized names for a whole modality, so a bare "Bild" reads as "image" (#5857).
 *
 * These words only decide one ranking rule: the compress size presets move
 * behind the modality's general tools (#1365). They stay out of
 * `normalizeSearchQuery` on purpose. A native query has to keep matching the
 * native tool names in the index, and canonicalizing "Bild" to "image" would
 * demand the English word from a German catalog that never spells it.
 *
 * Keyed by locale like `verb-aliases.ts`, and each table lists only the words
 * English does not already cover: "Video" and "Audio" are spelled the same in
 * German, so `MODALITY_ALIASES` carries them. Plurals are listed as people type
 * them, since the plural alias rule only knows formats.
 */
export type ModalityAliasTable = Readonly<Record<string, readonly string[]>>;

/** English. "photo", "picture", "pic" and "img" already canonicalize to "image". */
export const MODALITY_ALIASES: ModalityAliasTable = {
  image: ["image", "images"],
  video: ["video", "videos"],
  audio: ["audio"],
  document: ["document", "documents"],
};

/**
 * The locales that carry a verb table (German, Japanese, French, Spanish) plus
 * Swedish and Dutch, whose "till" and "naar" the same issue names. Extend it a
 * locale at a time; `tests/unit/shared/search-modality-aliases.test.ts` checks
 * every entry against that locale's own tool names.
 */
export const LOCALIZED_MODALITY_ALIASES: Readonly<Record<string, ModalityAliasTable>> = {
  de: {
    image: ["bild", "bilder", "foto", "fotos"],
    document: ["dokument", "dokumente"],
  },
  sv: {
    image: ["bild", "bilder", "foto", "foton"],
    video: ["videor"],
    audio: ["ljud"],
    document: ["dokument"],
  },
  nl: {
    image: ["afbeelding", "afbeeldingen", "foto"],
    document: ["documenten"],
  },
  fr: {
    image: ["images", "photo", "photos"],
    video: ["vidéo", "vidéos"],
    document: ["documents"],
  },
  es: {
    image: ["imagen", "imágenes", "foto", "fotos"],
    video: ["vídeo", "vídeos"],
    document: ["documento", "documentos"],
  },
  ja: {
    image: ["画像", "写真"],
    video: ["動画"],
    audio: ["音声"],
    document: ["文書"],
  },
};

/**
 * Fold a word the way the relevance filter does, so an accent typed or omitted
 * ("vídeo", "video") still names the modality, and ß matches "ss".
 */
function foldWord(word: string): string {
  return word
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss");
}

const reverseCache = new Map<string, Map<string, string>>();

function reverseTable(locale: string): Map<string, string> {
  let table = reverseCache.get(locale);
  if (!table) {
    table = new Map();
    const tables = [MODALITY_ALIASES, LOCALIZED_MODALITY_ALIASES[locale] ?? {}];
    for (const words of tables) {
      for (const [canonical, aliases] of Object.entries(words)) {
        for (const alias of aliases) table.set(foldWord(alias), canonical);
      }
    }
    reverseCache.set(locale, table);
  }
  return table;
}

/** The modality a word names in `locale` ("bild" -> "image"), or undefined. */
export function modalityAliasFor(word: string, locale = "en"): string | undefined {
  return reverseTable(locale).get(foldWord(word));
}
