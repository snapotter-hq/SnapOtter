import { modalityAliasFor } from "./modality-aliases.js";
import { verbAliasFor } from "./verb-aliases.js";

/** Format synonyms: canonical -> equivalent spellings. Used both ways during normalization. */
export const FORMAT_ALIASES: Record<string, string[]> = {
  jpg: ["jpeg", "jpe"],
  tif: ["tiff"],
  heic: ["heif", "hif"],
  word: ["doc", "docx"],
  excel: ["xls", "xlsx", "spreadsheet"],
  powerpoint: ["ppt", "pptx"],
  markdown: ["md"],
  aiff: ["aif"],
  image: ["photo", "pic", "picture", "img"],
};

/** The modality-wide converters: Convert Image and the convert-* tools. */
export function isFormatConverter(tool: { id: string }): boolean {
  return tool.id === "convert" || tool.id.startsWith("convert-");
}

type FormatKeywordTool = {
  id: string;
  acceptedInputs: readonly string[];
  keywords?: readonly string[];
};

/**
 * Keywords for the accepted formats ("opus", "nef", "vtt") that no tool names in
 * its id or keywords, keyed by tool id. Without them a query naming only that
 * format finds nothing, or whatever fuzzy match is nearby (#4818). Each format
 * goes to the converters that accept it, or to every tool that accepts it when
 * no converter does. Formats a preset already names ("png", "ico") are left
 * out, so those presets keep ranking first.
 */
export function unnamedFormatKeywords(tools: readonly FormatKeywordTool[]): Map<string, string[]> {
  const named = new Set<string>();
  for (const tool of tools) {
    for (const text of [tool.id, ...(tool.keywords ?? [])]) {
      for (const word of text.toLowerCase().split(/[^a-z0-9]+/)) named.add(word);
    }
  }
  const formats = new Set(tools.flatMap((tool) => tool.acceptedInputs.map((ext) => ext.slice(1))));
  const keywords = new Map<string, string[]>();
  for (const format of formats) {
    if (named.has(format)) continue;
    const takers = tools.filter((tool) => tool.acceptedInputs.includes(`.${format}`));
    const converters = takers.filter(isFormatConverter);
    for (const tool of converters.length > 0 ? converters : takers) {
      keywords.set(tool.id, [...(keywords.get(tool.id) ?? []), format]);
    }
  }
  return keywords;
}

/** Reverse lookup: any alias -> its canonical form. */
const ALIAS_TO_CANONICAL: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [canonical, aliases] of Object.entries(FORMAT_ALIASES)) {
    for (const a of aliases) map[a] = canonical;
  }
  return map;
})();

/** Common misspellings of tool verbs, mapped to the intended word. */
export const MISSPELLINGS: Record<string, string> = {
  compres: "compress",
  covert: "convert",
  conver: "convert",
  resise: "resize",
  resze: "resize",
};

/**
 * Tokens that can sit on either side of a joined "xtoy" query. Only these
 * split, so "jpgtopng" becomes "jpg to png" while "vectorize" and "photograph"
 * stay whole (#1327). tests/unit/shared/search-aliases.test.ts checks every
 * preset's joined keyword, every x-to-y tool id, and every extension in a
 * tool's acceptedInputs (#1408) against this list.
 */
const JOINABLE_FORMATS = [
  ...new Set([
    ...Object.keys(FORMAT_ALIASES),
    ...Object.values(FORMAT_ALIASES).flat(),
    // Image and raw formats.
    ...["apng", "avif", "bmp", "eps", "gif", "ico", "jfif", "jxl", "png", "psd", "svg", "svgz"],
    ...["tga", "webp", "cur", "dds", "dpx", "exr", "fits", "hdr", "jp2", "pbm", "pgm", "ppm"],
    ...["qoi", "arw", "cr2", "dng", "nef", "raw", "3fr", "cr3", "dcr", "erf", "fff", "gpr"],
    ...["iiq", "kdc", "mef", "mrw", "nrw", "orf", "pef", "ptx", "raf", "rw2", "rwl", "srw"],
    ...["x3f"],
    // Audio and video.
    ...["3gp", "aac", "aiff", "avi", "flac", "flv", "m4a", "mkv", "mov", "mp3", "mp4"],
    ...["ogg", "opus", "wav", "webm", "wma", "wmv", "ac3", "amr", "m2ts", "m4v", "mpeg"],
    ...["mpg", "mts", "ogv", "ts"],
    // Subtitles.
    ...["ass", "srt", "vtt"],
    // Documents and data.
    ...[
      "csv",
      "epub",
      "htm",
      "html",
      "json",
      "odp",
      "ods",
      "odt",
      "pdf",
      "rtf",
      "sql",
      "text",
      "tsv",
    ],
    ...["txt", "xml", "yaml", "yml", "zip", "log", "eml"],
    // Fonts.
    ...["otf", "ttf", "woff", "woff2"],
    // Words from the x-to-y tool ids (html-to-image, video-to-gif, waveform-to-audio, ...).
    ...["base64", "frames", "images", "raster", "video", "waveform", "audio"],
    // Speech-to-text phrasings ("speech2text", "voice2text").
    ...["speech", "voice"],
  ]),
].sort((a, b) => b.length - a.length);

const JOINABLE_FORMAT_SET = new Set(JOINABLE_FORMATS);

/** Whether a token can sit on either side of a joined "xtoy" or "x2y" query. */
export function isJoinableFormat(token: string): boolean {
  return JOINABLE_FORMAT_SET.has(token);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A capture group rather than a lookbehind, so the landing hero search still
// parses on Safari before 16.4.
const JOINED_FORMAT = `(${JOINABLE_FORMATS.map(escapeRegExp).join("|")})`;
const JOINED_CONVERSION = new RegExp(
  `(^|[^a-z0-9])${JOINED_FORMAT}to${JOINED_FORMAT}(?![a-z0-9])`,
  "g",
);
const JOINED_CONVERSION_DIGIT = new RegExp(
  `(^|[^a-z0-9])${JOINED_FORMAT}2${JOINED_FORMAT}(?![a-z0-9])`,
  "g",
);
// Spanish "a" is also the English article, so it only reads as a direction
// between two formats ("jpg a png") and never in "compress a pdf" (#5907).
const SPANISH_CONVERSION = new RegExp(
  `(^|[^a-z0-9])${JOINED_FORMAT}\\s+a\\s+${JOINED_FORMAT}(?![a-z0-9])`,
  "g",
);

/**
 * The "to" of an "x to y" query as the other Latin-script locales write it:
 * German "nach" and "zu", Swedish "till", Dutch "naar" and "tot", French
 * "vers", Indonesian "menjadi", Spanish and Portuguese "para". Not keyed by
 * locale: a query in one language arrives in every UI language (the English
 * catalog answers "jpg naar png" too), and none of these words means anything
 * but a direction.
 */
const DIRECTION_CONNECTIVES = new Set([
  "nach",
  "zu",
  "till",
  "naar",
  "tot",
  "vers",
  "menjadi",
  "para",
]);

/**
 * Whether the query normalizes to one, so "photo" and "picture" count too. The
 * locale decides the native words: "Bild" is a bare image query in German and a
 * meaningless one in English (#5857).
 */
export function isBareModalityQuery(raw: string, locale = "en"): boolean {
  return modalityAliasFor(normalizeSearchQuery(raw, locale), locale) !== undefined;
}

/**
 * Whether the query is a single bare format word ("pdf", "jpg", "xls") rather
 * than a directed or verb-led query ("convert psd", "convert to pdf", "jpg2png").
 */
export function isBareFormatQuery(raw: string): boolean {
  const rawTokens = raw
    .toLowerCase()
    .trim()
    .replace(/[-_.]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (rawTokens.length !== 1) return false;
  const normalized = normalizeSearchQuery(raw);
  return !normalized.includes(" ") && isJoinableFormat(normalized);
}

/** Filler words stripped from queries so "convert mp4 to mp3 file" reduces to "mp4 to mp3". */
const FILLER = new Set([
  "convert",
  "to",
  "into",
  "file",
  "online",
  "free",
  "a",
  "an",
  "the",
  "from",
]);

/**
 * Normalize a search query to a canonical token string. Lowercases, collapses
 * separators, splits joined forms (jpg2png, jpgtopng), maps the standalone
 * digit 2 and the other locales' connectives to "to", expands format and verb
 * synonyms, fixes misspellings and drops filler. Returns a space-joined token
 * string (filler-stripped except the connective). `locale` selects the verb
 * table, so a native task word canonicalizes like its English one.
 */
export function normalizeSearchQuery(raw: string, locale = "en"): string {
  let s = raw.toLowerCase().trim();
  // "jpg2png", "mp42mp3" -> "jpg to png", "mp4 to mp3", only between known formats (#1366).
  s = s.replace(JOINED_CONVERSION_DIGIT, "$1$2 to $3");
  // "jpgtopng" -> "jpg to png", only between known formats.
  s = s.replace(JOINED_CONVERSION, "$1$2 to $3");
  // Spanish "jpg a png" -> "jpg to png", only between known formats (#5907).
  s = s.replace(SPANISH_CONVERSION, "$1$2 to $3");
  // Collapse separators to spaces.
  s = s.replace(/[-_.]+/g, " ");
  const tokens = s.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let droppedConvert = false;
  for (let tok of tokens) {
    if (tok === "2") tok = "to";
    if (DIRECTION_CONNECTIVES.has(tok)) tok = "to";
    // Own-property checks: "constructor" must not resolve to Object's.
    if (Object.hasOwn(MISSPELLINGS, tok)) tok = MISSPELLINGS[tok];
    if (Object.hasOwn(ALIAS_TO_CANONICAL, tok)) {
      tok = ALIAS_TO_CANONICAL[tok];
    } else if (tok.endsWith("s") && Object.hasOwn(ALIAS_TO_CANONICAL, tok.slice(0, -1))) {
      // A plural alias ("photos", "jpegs") reads as its singular (#4900). Only a
      // known alias loses its "s": "ts" and "ass" are formats in their own right.
      tok = ALIAS_TO_CANONICAL[tok.slice(0, -1)];
    }
    const verb = verbAliasFor(tok, locale);
    if (verb) tok = verb;
    if (tok === "to") {
      out.push("to");
      continue;
    }
    if (tok === "convert") {
      droppedConvert = true;
      continue;
    }
    if (FILLER.has(tok)) continue;
    out.push(tok);
  }
  // Drop a leading/trailing dangling "to".
  while (out[0] === "to") out.shift();
  while (out[out.length - 1] === "to") out.pop();
  // "convert" is filler in "convert jpg to png", but in "convert image" it's
  // half the tool's name: dropping it leaves "image", which ranks the
  // compress-image presets first (#1327). Keep it when nothing but a bare
  // modality word would be left.
  if (droppedConvert && out.length === 1 && modalityAliasFor(out[0]) !== undefined) {
    out.unshift("convert");
  }
  return out.join(" ");
}

/** Lowercased aliases for a format token (the token plus its known equivalents). */
function aliasesFor(fmt: string): string[] {
  const f = fmt.toLowerCase();
  const canonical = ALIAS_TO_CANONICAL[f] ?? f;
  const set = new Set<string>([f, canonical, ...(FORMAT_ALIASES[canonical] ?? [])]);
  return [...set];
}

/**
 * Generate search keywords for an "X to Y" conversion from display labels.
 * Returns deduped lowercase variants: formats + aliases, natural phrasings,
 * compact forms, reverse phrasing, and "<x> converter".
 */
export function generateConversionKeywords({ from, to }: { from: string; to: string }): string[] {
  const fromVariants = aliasesFor(from);
  const toVariants = aliasesFor(to);
  const out = new Set<string>();
  for (const f of fromVariants) out.add(f);
  for (const t of toVariants) out.add(t);
  for (const f of fromVariants) {
    for (const t of toVariants) {
      out.add(`${f} to ${t}`);
      out.add(`${f} ${t}`);
      out.add(`${f}2${t}`);
      out.add(`${f}to${t}`);
      out.add(`${t} from ${f}`);
    }
    out.add(`${f} converter`);
  }
  for (const t of toVariants) out.add(`${t} converter`);
  return [...out];
}
