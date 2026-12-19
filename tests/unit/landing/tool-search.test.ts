import { CATEGORIES, en, loadTranslations, TOOLS, toolSection } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  buildToolRequestDiscussionUrl,
  matchTool,
  scoreTool,
  searchTools,
  type ToolSearchItem,
} from "../../../apps/landing/src/lib/tool-search.js";

const jpgPng = {
  id: "jpg-to-png",
  haystack: "jpg to png convert jpg to png jpg jpeg png",
};

const tools: ToolSearchItem[] = [
  {
    id: "compress",
    name: "Compress",
    description: "Reduce image file size by quality or target size",
    modality: "image",
    category: "optimization",
    url: "/tools/image/compress/",
    icon: "Minimize2",
    iconSvg: "",
    color: "#10B981",
    acceptedInputs: ["image/jpeg", "image/png"],
    outputModality: "image",
    keywords: ["image compression", "jpg size reducer", "optimize image"],
    workflowAliases: ["optimize web", "reduce image size"],
  },
  {
    id: "compress-pdf",
    name: "Compress PDF",
    description: "Reduce PDF file size while preserving readability",
    modality: "document",
    category: "pdf-optimize",
    url: "/tools/pdf/compress-pdf/",
    icon: "Minimize2",
    iconSvg: "",
    color: "#10B981",
    acceptedInputs: ["application/pdf", "pdf"],
    outputModality: "document",
    keywords: ["pdf compression", "reduce pdf size", "compress document"],
    workflowAliases: ["optimize pdf", "reduce pdf size"],
  },
  {
    id: "convert-document",
    name: "Convert Document",
    description: "Convert PDF and document files between formats",
    modality: "document",
    category: "document-conversion",
    url: "/tools/pdf/convert-document/",
    icon: "FileOutput",
    iconSvg: "",
    color: "#3B82F6",
    acceptedInputs: ["application/pdf", "pdf", "docx"],
    outputModality: "document",
    keywords: ["pdf converter", "document converter", "change document format"],
    workflowAliases: [],
  },
  {
    id: "inspect-pdf",
    name: "Inspect PDF",
    description: "Inspect PDF metadata and page information",
    modality: "document",
    category: "pdf-inspect",
    url: "/tools/pdf/inspect-pdf/",
    icon: "Info",
    iconSvg: "",
    color: "#6366F1",
    acceptedInputs: ["application/pdf", "pdf"],
    outputModality: "document",
    keywords: ["pdf metadata", "document properties"],
    workflowAliases: ["inspect document"],
  },
  {
    id: "convert",
    name: "Convert",
    description: "Convert between image formats",
    modality: "image",
    category: "essentials",
    url: "/tools/image/convert/",
    icon: "FileOutput",
    iconSvg: "",
    color: "#3B82F6",
    acceptedInputs: ["image/jpeg", "image/png", "jpg", "png", "webp"],
    outputModality: "image",
    keywords: ["jpg to png", "image converter"],
    workflowAliases: [],
  },
  {
    id: "remove-background",
    name: "Remove Background",
    description: "Remove image backgrounds and export transparent PNG files",
    modality: "image",
    category: "enhance",
    url: "/tools/image/remove-background/",
    icon: "Sparkles",
    iconSvg: "",
    color: "#F59E0B",
    acceptedInputs: ["image/jpeg", "image/png"],
    outputModality: "image",
    keywords: ["remove bg", "cutout", "transparent background", "transparent png"],
    workflowAliases: ["enhance ai"],
  },
  {
    id: "trim-video",
    name: "Trim Video",
    description: "Cut video clips by start and end time",
    modality: "video",
    category: "video-edit",
    url: "/tools/video/trim-video/",
    icon: "Scissors",
    iconSvg: "",
    color: "#EF4444",
    acceptedInputs: ["video/mp4", "mp4"],
    outputModality: "video",
    keywords: ["cut video", "shorten mp4"],
    workflowAliases: [],
  },
  {
    id: "inspect-psd",
    name: "Inspect PSD",
    description: "Inspect Photoshop document metadata and layers",
    modality: "image",
    category: "image-inspect",
    url: "/tools/image/inspect-psd/",
    icon: "Info",
    iconSvg: "",
    color: "#6366F1",
    acceptedInputs: ["image/vnd.adobe.photoshop", "psd"],
    outputModality: "image",
    keywords: ["psd metadata", "photoshop layers"],
    workflowAliases: ["inspect psd"],
  },
];

function getToolFixture(id: string): ToolSearchItem {
  const tool = tools.find((entry) => entry.id === id);
  if (!tool) {
    throw new Error(`Missing tool fixture: ${id}`);
  }
  return tool;
}

const realTools: ToolSearchItem[] = TOOLS.map((tool) => {
  const category = CATEGORIES.find((entry) => entry.id === tool.category);
  return {
    id: tool.id,
    name: tool.name,
    description: tool.description,
    modality: tool.modality,
    category: tool.category,
    url: `/tools/${toolSection(tool)}/${tool.id}/`,
    icon: tool.icon,
    iconSvg: "",
    color: category?.color ?? "#6B7280",
    acceptedInputs: tool.acceptedInputs,
    outputModality: tool.outputModality,
    keywords: tool.keywords,
    workflowAliases: [],
  };
});

async function localizedRealTools(locale: string): Promise<ToolSearchItem[]> {
  const dict = await loadTranslations(locale);
  const toolStrings =
    (dict as unknown as { tools?: Record<string, { name?: string; description?: string }> })
      .tools ?? {};
  return realTools.map((tool) => ({
    ...tool,
    name: toolStrings[tool.id]?.name ?? tool.name,
    description: toolStrings[tool.id]?.description ?? tool.description,
    englishName: tool.name,
  }));
}

const genericConverterIds = ["convert", "convert-audio", "convert-video", "convert-spreadsheet"];
const pdfConversionIds = new Set([
  "pdf-to-word",
  "pdf-to-jpg",
  "pdf-to-png",
  "pdf-to-tiff",
  "pdf-to-image",
]);
const psdConversionIds = new Set(["psd-to-jpg", "psd-to-png", "psd-to-svg"]);
const toPdfConversionIds = new Set([
  "jpg-to-pdf",
  "png-to-pdf",
  "heic-to-pdf",
  "tiff-to-pdf",
  "webp-to-pdf",
  "gif-to-pdf",
  "eps-to-pdf",
  "word-to-pdf",
  "excel-to-pdf",
  "powerpoint-to-pdf",
  "html-to-pdf",
  "markdown-to-pdf",
  "image-to-pdf",
]);
const fromPdfConversionIds = new Set(["pdf-to-word", "pdf-to-jpg", "pdf-to-png", "pdf-to-tiff"]);
const videoToAudioIds = new Set([
  "extract-audio",
  "mp4-to-mp3",
  "mov-to-mp3",
  "mkv-to-mp3",
  "webm-to-mp3",
  "avi-to-mp3",
  "mp4-to-wav",
  "mov-to-wav",
  "mp4-to-ogg",
  "convert-audio",
]);

describe("landing matchTool", () => {
  it.each(["jpeg to png", "jpg2png", "jpg to png", "covert jpg to png"])("matches %s", (q) => {
    expect(matchTool(q, jpgPng.haystack)).toBe(true);
  });

  it("typo within one edit still matches via fallback", () => {
    expect(matchTool("jpge to png", jpgPng.haystack)).toBe(true);
  });

  it("rejects unrelated query", () => {
    expect(matchTool("trim video", jpgPng.haystack)).toBe(false);
  });

  it("requires exact matches for known short file formats", () => {
    expect(matchTool("jpg2png", "jpg2png")).toBe(true);
    expect(matchTool("mp4 to mp3", "convert video mp4 mov mkv avi webm")).toBe(false);
    expect(
      matchTool("mp4 to mp3", "m4a to mp3 aac to mp3 wav to mp3 ogg to mp3 audio converter"),
    ).toBe(false);
    expect(matchTool("mp4 to mp3", "mp4 to mp3 extract audio from mp4 as mp3")).toBe(true);
    expect(matchTool("add text to image", "add text captions and labels to images")).toBe(true);
    expect(matchTool("pdf to jpg", "convert image jpg png webp")).toBe(false);
    expect(matchTool("pdf to jpg", "jpg to pdf convert jpg images to pdf")).toBe(false);
    expect(matchTool("pdf to jpg", "pdf to jpg convert pdf pages to images")).toBe(true);
    expect(matchTool("aviftopng", "png to avif convert png images to avif")).toBe(false);
    expect(matchTool("aviftopng", "avif to png convert avif images to png")).toBe(true);
  });
});

describe("landing scoreTool", () => {
  it("scores exact or near-exact tool name matches with a reason", () => {
    const result = scoreTool("remove background", getToolFixture("remove-background"));
    expect(result.score).toBeGreaterThan(0);
    expect(result.reason).toMatch(/name|keyword/i);
  });

  it("ranks conversion shorthand through normalized keywords", () => {
    const result = searchTools(tools, { query: "jpg2png", modality: "all", limit: 5 });
    expect(result.results[0]?.item.id).toBe("convert");
    expect(result.results[0]?.score).toBeGreaterThan(0);
    expect(result.hasConfidentMatch).toBe(true);
  });

  it("ranks PDF compression above generic image compression", () => {
    const result = searchTools(tools, { query: "compress pdf", modality: "all", limit: 5 });
    expect(result.results[0]?.item.id).toBe("compress-pdf");
  });

  it("preserves conversion intent when ranking PDF tools", () => {
    const result = searchTools(tools, { query: "convert pdf", modality: "all", limit: 5 });
    expect(result.results[0]?.item.id).toBe("convert-document");
  });

  it("preserves conversion intent when ranking document tools", () => {
    const result = searchTools(tools, { query: "convert document", modality: "all", limit: 5 });
    expect(result.results[0]?.item.id).toBe("convert-document");
  });

  it("keeps unsupported conversion searches away from unrelated confident first results", () => {
    const result = searchTools(tools, { query: "convert psd", modality: "all", limit: 5 });
    expect(result.results.map((entry) => entry.item.id)).not.toContain("inspect-psd");
    expect(result.hasConfidentMatch).toBe(false);
  });

  it("understands common task aliases", () => {
    const result = searchTools(tools, {
      query: "remove bg transparent",
      modality: "all",
      limit: 5,
    });
    expect(result.results[0]?.item.id).toBe("remove-background");
  });

  it("hard-filters by modality after scoring", () => {
    const result = searchTools(tools, { query: "compress", modality: "document", limit: 5 });
    expect(result.results.map((entry) => entry.item.id)).toEqual(["compress-pdf"]);
  });

  it("reports no confident match for unrelated searches", () => {
    const result = searchTools(tools, {
      query: "convert figma file to layered psd",
      modality: "all",
      limit: 5,
    });
    expect(result.results).toHaveLength(0);
    expect(result.hasConfidentMatch).toBe(false);
  });
});

describe("landing searchTools with real catalog metadata", () => {
  // #1420: a joined query ("cr3tojpg", "cr32jpg") has to rank like its spaced
  // form, not only for the landing's own format list. Every other accepted
  // extension keeps the ~300 searches this would take down to a few seconds;
  // search-aliases.test.ts already checks that every one of them splits.
  it("ranks joined conversion queries like their spaced form", { timeout: 60_000 }, () => {
    const exts = [...new Set(TOOLS.flatMap((tool) => tool.acceptedInputs))]
      .map((ext) => ext.slice(1))
      .filter((_, index) => index % 2 === 0);
    const targets = ["pdf", "png", "jpg", "mp4", "mp3", "gif", "webp"];
    const topIds = (query: string) =>
      searchTools(realTools, { query, modality: "all", limit: 3 }).results.map(
        (result) => result.item.id,
      );
    let checked = 0;
    exts.forEach((ext, index) => {
      const target = targets[index % targets.length];
      if (ext === target) return;
      const spaced = topIds(`${ext} to ${target}`);
      // A pair no tool handles compares [] to [] and proves nothing.
      if (spaced.length === 0) return;
      checked++;
      expect(topIds(`${ext}to${target}`), `${ext}to${target}`).toEqual(spaced);
      expect(topIds(`${ext}2${target}`), `${ext}2${target}`).toEqual(spaced);
    });
    expect(checked).toBeGreaterThan(25);
  });

  it("splits a joined query whose formats contain the connective", () => {
    const topIds = (query: string) =>
      searchTools(realTools, { query, modality: "all", limit: 3 }).results.map(
        (result) => result.item.id,
      );
    for (const [joined, spaced] of [
      ["mp32m2ts", "mp3 to m2ts"],
      ["m2ts2mp4", "m2ts to mp4"],
      ["phototopdf", "photo to pdf"],
    ]) {
      expect(topIds(joined), joined).toEqual(topIds(spaced));
    }
  });

  it("ranks PDF-specific conversion before generic converters for convert pdf", () => {
    const result = searchTools(realTools, { query: "convert pdf", modality: "all", limit: 8 });
    const firstId = result.results[0]?.item.id;

    expect(firstId).toBeDefined();
    expect(firstId?.startsWith("pdf-to-") || pdfConversionIds.has(firstId ?? "")).toBe(true);
    expect(genericConverterIds).not.toContain(firstId);
  });

  it("ranks document conversion before generic converters for convert document", () => {
    const result = searchTools(realTools, { query: "convert document", modality: "all", limit: 8 });
    const rankedIds = result.results.map((entry) => entry.item.id);

    expect(rankedIds[0]).toBe("convert-document");
    for (const genericId of genericConverterIds) {
      const genericIndex = rankedIds.indexOf(genericId);
      if (genericIndex !== -1) {
        expect(genericIndex).toBeGreaterThan(rankedIds.indexOf("convert-document"));
      }
    }
  });

  // #5191: "change" and "format" counted as words the tool had to contain, so
  // these phrases found nothing while "convert" found the converter. A bare
  // format word ranks that format's presets above the generic converter (as
  // "convert png" does), so the ttf rows expect the top ttf preset (#5282).
  it.each([
    ["change format yaml", "convert yaml", "yaml-json"],
    ["convert ttf", "convert ttf", "ttf-to-woff2"],
    ["change format ttf", "convert ttf", "ttf-to-woff2"],
    ["change file type xml", "convert xml", "json-xml"],
    ["format converter ttf", "convert ttf", "ttf-to-woff2"],
    ["Change File Type png to jpg", "convert png to jpg", "png-to-jpg"],
    ["change-format jpg -> png", "convert jpg -> png", "jpg-to-png"],
    ["change format", "convert", "convert"],
    ["format converter", "convert", "convert"],
  ])("ranks %j like %j", (query, convertQuery, id) => {
    const ids = (q: string) =>
      searchTools(realTools, { query: q, modality: "all", limit: 5 }).results.map(
        (entry) => entry.item.id,
      );
    const result = searchTools(realTools, { query, modality: "all", limit: 5 });

    expect(result.results[0]?.item.id).toBe(id);
    expect(result.hasConfidentMatch).toBe(true);
    expect(ids(query)).toEqual(ids(convertQuery));
  });

  it("does not read a bare format json as a conversion", () => {
    const ids = (q: string) =>
      searchTools(realTools, { query: q, modality: "all", limit: 5 }).results.map(
        (entry) => entry.item.id,
      );

    expect(ids("format json")).not.toEqual(ids("convert json"));
  });

  // #1326: the five compress-image-to-N-kb presets repeat "compress" across
  // name, keywords and description, and every repeat added to the score, so a
  // bare "compress" ranked all five above the tool people mean.
  it.each([
    ["compress", "compress"],
    ["Compress", "compress"],
    ["compress image", "compress"],
  ])("a bare %j leads with %s, not a size preset", (query, id) => {
    const result = searchTools(realTools, { query, modality: "all", limit: 8 });
    expect(result.results[0]?.item.id).toBe(id);
  });

  it.each([
    ["compress to 20kb", "compress-image-to-20kb"],
    ["compress image to 50kb", "compress-image-to-50kb"],
    ["20kb", "compress-image-to-20kb"],
  ])("a sized query %j still leads with %s", (query, id) => {
    const result = searchTools(realTools, { query, modality: "all", limit: 8 });
    expect(result.results[0]?.item.id).toBe(id);
  });

  // #1363: the exact-keyword bonus compares the query against the translated
  // name, but keywords stay English, so on a translated page the two never
  // lined up and a bare "compress" left every compress tool tied. The name
  // check falls back to the English name, so the ranking matches English.
  it.each(["en", "de", "ja", "fr", "es"])(
    'a bare "compress" leads with the base tool on the %s page',
    async (locale) => {
      const result = searchTools(await localizedRealTools(locale), {
        query: "compress",
        modality: "all",
        limit: 8,
      });
      expect(result.results[0]?.item.id).toBe("compress");
    },
  );

  // #5796: a bare word in the page's own language never equals an English
  // keyword either, so the bonus could not fire and the five image presets tied
  // with the base tool. The per-locale verb tables canonicalize it first.
  it.each([
    ["en", "compress"],
    ["de", "komprimieren"],
    ["ja", "圧縮"],
    ["fr", "compresser"],
    ["es", "comprimir"],
  ])(
    'a native "compress" search leads with the base tool on the %s page',
    async (locale, query) => {
      const result = searchTools(await localizedRealTools(locale), {
        query,
        modality: "all",
        limit: 8,
        locale,
      });
      const [top, runnerUp] = result.results;
      expect(top?.item.id).toBe("compress");
      // The exact-keyword bonus, not the alphabetical tiebreak: the base tool has
      // to clear the presets by more than the phrase scores can explain.
      expect(top?.score).toBeGreaterThan((runnerUp?.score ?? 0) + 50);
    },
  );

  it.each([
    ["50 kb komprimieren", "de"],
    ["50 kb 圧縮", "ja"],
    ["50 kb compresser", "fr"],
    ["50 kb comprimir", "es"],
  ])(
    "a sized native query %j still leads with its preset on the %s page",
    async (query, locale) => {
      const result = searchTools(await localizedRealTools(locale), {
        query,
        modality: "all",
        limit: 8,
        locale,
      });
      expect(result.results[0]?.item.id).toBe("compress-image-to-50kb");
    },
  );

  it.each([
    ["compress to 50kb", "compress-image-to-50kb"],
    ["compress image to 50kb", "compress-image-to-50kb"],
  ])("a sized query %j still leads with %s on a translated page", async (query, id) => {
    const result = searchTools(await localizedRealTools("de"), {
      query,
      modality: "all",
      limit: 8,
    });
    expect(result.results[0]?.item.id).toBe(id);
  });

  // #1365: the same five presets also repeat "image", so a bare modality word
  // ranked all of them above the general image tools. A bare word asks for the
  // general tools; the sized variants only lead a sized query.
  it.each([
    ["image", "convert"],
    ["picture", "convert"],
  ])("a bare modality word %j leads with %s", (query, id) => {
    const result = searchTools(realTools, { query, modality: "all", limit: 8 });
    expect(result.results[0]?.item.id).toBe(id);
  });

  it("keeps every size preset out of the top five for a bare image query", () => {
    const ids = searchTools(realTools, { query: "image", modality: "all", limit: 5 }).results.map(
      (result) => result.item.id,
    );
    expect(ids.filter((id) => id.startsWith("compress-image-to-"))).toEqual([]);
  });

  it("still leads with a size preset when the query names one", () => {
    const result = searchTools(realTools, {
      query: "compress image to 50kb",
      modality: "all",
      limit: 8,
    });
    expect(result.results[0]?.item.id).toBe("compress-image-to-50kb");
  });

  it("does not let a related keyword outrank the tool the word names", () => {
    // rounded-crop lists "favicon" as a keyword; the exact-keyword bonus must
    // not hand it the query the Favicon Generator is named for.
    const result = searchTools(realTools, { query: "favicon", modality: "all", limit: 8 });
    expect(result.results[0]?.item.id).toBe("favicon");
  });

  // #1327: "convert image" normalized to "image" and "vectorize" to
  // "vec to rize"; both queries must still find the tool they name. Built
  // from the English i18n strings like ToolGrid.astro, because the Vectorize
  // tool's description there never says "vectorize".
  it.each([
    ["convert image", "convert"],
    ["vectorize", "vectorize"],
  ])("%j is a confident match for %s", (query, id) => {
    const toolStrings = en.tools as Record<string, { name?: string; description?: string }>;
    const localized = realTools.map((tool) => ({
      ...tool,
      name: toolStrings[tool.id]?.name ?? tool.name,
      description: toolStrings[tool.id]?.description ?? tool.description,
    }));
    const result = searchTools(localized, { query, modality: "all", limit: 8 });
    expect(result.results[0]?.item.id).toBe(id);
    expect(result.hasConfidentMatch).toBe(true);
  });

  it.each([
    ["htmltopdf", "html-to-pdf"],
    ["videotogif", "video-to-gif"],
    ["xmltocsv", "xml-to-csv"],
    ["pdftotext", "pdf-to-text"],
  ])("joined %j still finds %s", (query, id) => {
    const result = searchTools(realTools, { query, modality: "all", limit: 8 });
    expect(result.results[0]?.item.id).toBe(id);
    expect(result.hasConfidentMatch).toBe(true);
  });

  it("gives a bare format word no keyword bonus", () => {
    // Converter presets list their formats as keywords and carry them in their
    // names, so a bonus for "pdf" would lift ten pdf converters over the base
    // PDF tools. The grid is 12 cards and the catalog's own pdf-named tools now
    // fill it alphabetically, so rotate-pdf and sign-pdf sit just past the cut:
    // what matters is that every place came from a name match and that the base
    // tools hold their ground as the window widens.
    const pdf = searchTools(realTools, { query: "pdf", modality: "all", limit: 12 });
    expect(pdf.results.map((r) => r.reason)).not.toContain("keyword exact match");
    expect(pdf.results).toHaveLength(12);
    expect(pdf.results.map((r) => r.item.id)).toEqual(expect.arrayContaining(["compress-pdf"]));
    const wider = searchTools(realTools, { query: "pdf", modality: "all", limit: 20 });
    expect(wider.results.map((r) => r.reason)).not.toContain("keyword exact match");
    expect(wider.results.map((r) => r.item.id)).toEqual(
      expect.arrayContaining(["rotate-pdf", "sign-pdf"]),
    );
    // Base PDF tools stay ahead of generated compress and conversion presets (#5922).
    const allPdf = searchTools(realTools, { query: "pdf", modality: "all", limit: 50 });
    const firstPresetIndex = allPdf.results.findIndex(
      (r) => r.item.id === "compress-pdf-to-100kb" || r.item.id === "pdf-to-jpg",
    );
    const signIndex = allPdf.results.findIndex((r) => r.item.id === "sign-pdf");
    const rotateIndex = allPdf.results.findIndex((r) => r.item.id === "rotate-pdf");
    expect(firstPresetIndex).toBeGreaterThan(-1);
    expect(signIndex).toBeGreaterThan(-1);
    expect(signIndex).toBeLessThan(firstPresetIndex);
    expect(rotateIndex).toBeLessThan(firstPresetIndex);

    const xls = searchTools(realTools, { query: "xls", modality: "all", limit: 8 });
    expect(xls.results[0]?.item.id).toBe("convert-spreadsheet");
  });

  it("keeps each modality's own compressor first for its query", () => {
    for (const [query, id] of [
      ["compress pdf", "compress-pdf"],
      ["shrink pdf", "compress-pdf"],
      ["compress video", "compress-video"],
      // #1070: the PDF size presets take the sized queries.
      ["compress pdf to 100kb", "compress-pdf-to-100kb"],
      ["compress pdf to 1mb", "compress-pdf-to-1mb"],
    ] as const) {
      const result = searchTools(realTools, { query, modality: "all", limit: 8 });
      expect(result.results[0]?.item.id, query).toBe(id);
    }
  });

  it("ranks PSD-specific conversion before generic converters for convert psd", () => {
    const result = searchTools(realTools, { query: "convert psd", modality: "all", limit: 8 });
    const firstId = result.results[0]?.item.id;

    expect(firstId).toBeDefined();
    expect(psdConversionIds.has(firstId ?? "")).toBe(true);
    expect(genericConverterIds).not.toContain(firstId);
  });

  it("ranks destination-to-PDF tools before PDF source converters for convert to pdf", () => {
    const result = searchTools(realTools, { query: "convert to pdf", modality: "all", limit: 8 });
    const firstId = result.results[0]?.item.id;

    expect(firstId).toBeDefined();
    expect(firstId?.endsWith("-to-pdf") || toPdfConversionIds.has(firstId ?? "")).toBe(true);
    expect(fromPdfConversionIds.has(firstId ?? "")).toBe(false);
    expect(genericConverterIds).not.toContain(firstId);
  });

  it("keeps explicit PDF source direction for pdf to jpg", () => {
    const result = searchTools(realTools, { query: "pdf to jpg", modality: "all", limit: 8 });

    expect(result.results[0]?.item.id).toBe("pdf-to-jpg");
  });

  it.each(["ico", "jpg to ico", "jpg2ico", "png to ico", "png2ico"])(
    "surfaces the favicon tool for %s",
    (query) => {
      const result = searchTools(realTools, { query, modality: "all", limit: 5 });

      expect(result.results[0]?.item.id).toBe("favicon");
      expect(result.hasConfidentMatch).toBe(true);
    },
  );

  it("does not create confident results for same-format alias conversions", () => {
    const result = searchTools(realTools, { query: "jpg to jpeg", modality: "all", limit: 8 });

    expect(result.results).toHaveLength(0);
    expect(result.hasConfidentMatch).toBe(false);
  });

  // #4825: Sony names HEIF files .HIF, so hif reads like heic in a query.
  it("treats hif as a HEIC alias", () => {
    for (const query of ["hif to jpg", "hif2jpg"]) {
      const result = searchTools(realTools, { query, modality: "all", limit: 5 });
      expect(result.results[0]?.item.id, query).toBe("heic-to-jpg");
    }
    const noop = searchTools(realTools, { query: "hif to heic", modality: "all", limit: 8 });
    expect(noop.results).toHaveLength(0);
    expect(noop.hasConfidentMatch).toBe(false);
  });

  it("returns confident results for document extension conversions", () => {
    const result = searchTools(realTools, { query: "doc to docx", modality: "all", limit: 8 });

    expect(result.hasConfidentMatch).toBe(true);
    expect(result.results[0]?.item.id).toBe("convert-document");
  });

  it("returns confident results for presentation extension conversions", () => {
    const result = searchTools(realTools, { query: "ppt to pptx", modality: "all", limit: 8 });

    expect(result.hasConfidentMatch).toBe(true);
    expect(result.results[0]?.item.id).toBe("convert-presentation");
  });

  it("returns confident results for spreadsheet extension conversions", () => {
    const result = searchTools(realTools, { query: "xls to xlsx", modality: "all", limit: 8 });

    expect(result.hasConfidentMatch).toBe(true);
    expect(result.results[0]?.item.id).toBe("convert-spreadsheet");
  });

  it("returns confident results for broad video to audio conversion", () => {
    const result = searchTools(realTools, {
      query: "convert video to audio",
      modality: "all",
      limit: 5,
    });

    expect(result.hasConfidentMatch).toBe(true);
    expect(videoToAudioIds.has(result.results[0]?.item.id ?? "")).toBe(true);
  });

  it("returns confident results for MP4 to audio conversion", () => {
    const result = searchTools(realTools, {
      query: "mp4 to audio",
      modality: "all",
      limit: 5,
    });

    expect(result.hasConfidentMatch).toBe(true);
    expect(videoToAudioIds.has(result.results[0]?.item.id ?? "")).toBe(true);
  });

  it("treats audio from video as video to audio conversion", () => {
    const result = searchTools(realTools, {
      query: "convert audio from video",
      modality: "all",
      limit: 5,
    });
    const firstId = result.results[0]?.item.id;

    expect(result.hasConfidentMatch).toBe(true);
    expect(videoToAudioIds.has(firstId ?? "")).toBe(true);
    expect(firstId).not.toBe("video-to-webp");
    expect(firstId).not.toBe("video-to-gif");
  });

  it("treats mp3 from mp4 as mp4 to mp3 conversion", () => {
    const result = searchTools(realTools, {
      query: "convert mp3 from mp4",
      modality: "all",
      limit: 5,
    });
    const rankedIds = result.results.map((entry) => entry.item.id);
    const mp4ToMp3Index = rankedIds.indexOf("mp4-to-mp3");

    expect(result.hasConfidentMatch).toBe(true);
    expect(["mp4-to-mp3", "extract-audio", "convert-audio"]).toContain(result.results[0]?.item.id);
    expect(mp4ToMp3Index).not.toBe(-1);
    for (const unrelatedId of ["mp4-to-wav", "mp4-to-ogg", "mp4-to-aac", "mp4-to-flac"]) {
      const unrelatedIndex = rankedIds.indexOf(unrelatedId);
      if (unrelatedIndex !== -1) {
        expect(unrelatedIndex).toBeGreaterThan(mp4ToMp3Index);
      }
    }
  });

  it("returns confident results for broad video to MP4 conversion", () => {
    const result = searchTools(realTools, {
      query: "convert video to mp4",
      modality: "all",
      limit: 5,
    });
    const firstId = result.results[0]?.item.id;
    const rankedIds = result.results.map((entry) => entry.item.id);

    expect(result.hasConfidentMatch).toBe(true);
    expect(firstId === "convert-video" || firstId?.endsWith("-to-mp4")).toBe(true);
    expect(rankedIds).not.toContain("compress-video");
  });

  it("returns confident results for broad audio to MP3 conversion", () => {
    const result = searchTools(realTools, {
      query: "convert audio to mp3",
      modality: "all",
      limit: 5,
    });
    const firstId = result.results[0]?.item.id;
    const rankedIds = result.results.map((entry) => entry.item.id);

    expect(result.hasConfidentMatch).toBe(true);
    expect(firstId === "convert-audio" || firstId?.endsWith("-to-mp3")).toBe(true);
    expect(rankedIds).not.toContain("transcribe-audio");
  });

  it("returns confident results for broad image to PDF conversion", () => {
    const result = searchTools(realTools, {
      query: "convert images to pdf",
      modality: "all",
      limit: 5,
    });
    const firstId = result.results[0]?.item.id;

    expect(result.hasConfidentMatch).toBe(true);
    expect(firstId === "image-to-pdf" || firstId?.endsWith("-to-pdf")).toBe(true);
  });

  it("returns confident results for broad document to PDF conversion", () => {
    const result = searchTools(realTools, {
      query: "convert documents to pdf",
      modality: "all",
      limit: 5,
    });
    const firstId = result.results[0]?.item.id;

    expect(result.hasConfidentMatch).toBe(true);
    expect(
      firstId === "convert-document" ||
        [
          "word-to-pdf",
          "excel-to-pdf",
          "powerpoint-to-pdf",
          "html-to-pdf",
          "markdown-to-pdf",
        ].includes(firstId ?? ""),
    ).toBe(true);
  });

  it("keeps broad image convert available for bmp to png", () => {
    const result = searchTools(realTools, { query: "bmp to png", modality: "all", limit: 5 });
    const rankedIds = result.results.map((entry) => entry.item.id);

    expect(result.results[0]?.item.id).toBe("convert");
    expect(result.hasConfidentMatch).toBe(true);
    expect(rankedIds).not.toContain("ocr");
    expect(rankedIds).not.toContain("colorize");
    expect(rankedIds).not.toContain("optimize-for-web");
  });

  it("does not rank reversed AVIF conversion first for avif to png", () => {
    const result = searchTools(realTools, { query: "avif to png", modality: "all", limit: 5 });

    expect(result.results[0]?.item.id).toBe("convert");
    expect(result.results[0]?.item.id).not.toBe("png-to-avif");
  });

  it("normalizes compact AVIF conversion aliases before direction ranking", () => {
    const result = searchTools(realTools, { query: "avif2png", modality: "all", limit: 5 });
    const rankedIds = result.results.map((entry) => entry.item.id);

    expect(result.results[0]?.item.id).toBe("convert");
    expect(result.results[0]?.item.id).not.toBe("png-to-avif");
    expect(rankedIds).not.toContain("ocr");
    expect(rankedIds).not.toContain("colorize");
    expect(rankedIds).not.toContain("optimize-for-web");
  });

  it("does not treat remove background from image as conversion intent", () => {
    const result = searchTools(realTools, {
      query: "remove background from image",
      modality: "all",
      limit: 5,
    });

    expect(result.results[0]?.item.id).toBe("remove-background");
    expect(result.hasConfidentMatch).toBe(true);
  });

  it("does not treat add text to image as conversion intent", () => {
    const result = searchTools(realTools, {
      query: "add text to image",
      modality: "all",
      limit: 8,
    });

    expect(result.results[0]?.item.id).toBe("text-overlay");
  });

  it("does not treat add watermark to pdf as conversion intent", () => {
    const result = searchTools(realTools, {
      query: "add watermark to pdf",
      modality: "all",
      limit: 8,
    });

    expect(result.results[0]?.item.id).toBe("watermark-pdf");
  });

  it("does not treat extract pages from pdf as conversion intent", () => {
    const result = searchTools(realTools, {
      query: "extract pages from pdf",
      modality: "all",
      limit: 8,
    });

    expect(result.results[0]?.item.id).toBe("extract-pages");
  });

  // #4899: a tool that shares one word with the query used to stay in the list
  // whenever its score cleared the threshold.
  describe("drops tools missing a query word", () => {
    const search = (query: string) => searchTools(realTools, { query, modality: "all", limit: 12 });
    const ids = (results: { item: ToolSearchItem }[]) => results.map((result) => result.item.id);

    it("keeps only the two erasers for remove watermark", () => {
      const result = search("remove watermark");
      expect(ids(result.results).sort()).toEqual(["erase-object", "remove-text-watermark"]);
      expect(result.related).toEqual([]);
      expect(result.hasConfidentMatch).toBe(true);
    });

    it("keeps only the redaction tools for redact image", () => {
      const result = search("redact image");
      expect(ids(result.results)).toEqual(["pixelate", "blur-faces"]);
      expect(ids(result.related)).toEqual([]);
    });

    it("finds the base64 tool for base64 decode", () => {
      const result = search("base64 decode");
      expect(ids(result.results)[0]).toBe("base64");
    });

    it.each(["curve text"])("shows the empty state for %j", (query) => {
      const result = search(query);
      expect(result.results).toEqual([]);
      expect(result.related).toEqual([]);
      expect(result.totalMatches).toBe(0);
      expect(result.hasConfidentMatch).toBe(false);
    });

    it("offers no close tools for text to audio", () => {
      // transcribe-audio has both words but goes the other way. It stays below
      // the confident bar, so ToolGrid shows the request prompt.
      const result = search("Text to Audio");
      expect(ids(result.results)).toEqual(["transcribe-audio"]);
      expect(result.related).toEqual([]);
      expect(result.hasConfidentMatch).toBe(false);
    });

    it.each([
      ["combine pdf", "merge-pdf"],
      ["remove bg", "remove-background"],
      ["cutout", "remove-gif-background"],
      ["shrink pdf", "compress-pdf"],
    ])("still finds an alias match: %j keeps %s", (query, id) => {
      expect(ids(search(query).results)).toContain(id);
    });

    // #5190: "files" was a required word no tool has, and a reordered query
    // ("pdf merge") only earned token points.
    it.each([
      ["merge pdf", "merge-pdf"],
      ["merge pdf files", "merge-pdf"],
      ["merge pdfs", "merge-pdf"],
      ["pdf merge", "merge-pdf"],
      ["pdf files merge", "merge-pdf"],
      ["pdf compress", "compress-pdf"],
      ["videos merge", "merge-videos"],
      ["csv merge", "merge-csvs"],
    ])("ranks the named tool first in any word order: %j leads with %s", (query, id) => {
      const result = search(query);
      expect(ids(result.results)[0]).toBe(id);
      expect(result.hasConfidentMatch).toBe(true);
    });

    // #5028: an alias only kept the tool in the list; it has to rank it too, or
    // ToolGrid shows the request prompt instead of the tool.
    it.each([
      ["combine pdf", "merge-pdf"],
      ["join pdf", "merge-pdf"],
      ["join pdf files", "merge-pdf"],
      ["pdf join", "merge-pdf"],
      ["merge pdf", "merge-pdf"],
      ["shrink pdf", "compress-pdf"],
      ["black out pdf", "redact-pdf"],
    ])("ranks the alias target first: %j leads with %s", (query, id) => {
      const result = search(query);
      expect(ids(result.results)[0]).toBe(id);
      expect(result.hasConfidentMatch).toBe(true);
    });

    it("scores a tool's id in typed order above the same words reordered", () => {
      const mergePdf = realTools.find((tool) => tool.id === "merge-pdf");
      if (!mergePdf) throw new Error("Missing merge-pdf");
      expect(scoreTool("merge pdf", mergePdf).score).toBeGreaterThan(
        scoreTool("pdf merge", mergePdf).score,
      );
    });

    it("does not lift a conversion preset for the reverse direction", () => {
      expect(ids(search("png to jpg").results)).not.toContain("jpg-to-png");
    });

    it("does not swap aliases into a conversion query", () => {
      // "batch convert log" as "multiple files convert log" pulled in every
      // merge tool, none of which converts anything.
      const result = search("batch convert log");
      expect(ids(result.results)).toEqual([]);
      expect(ids(result.related)).toEqual([]);
    });

    it("keeps a converter that names the format only in acceptedInputs", () => {
      expect(ids(search("orf to gif").results)).toContain("convert");
    });
  });
});

describe("buildToolRequestDiscussionUrl", () => {
  it("builds an Ideas discussion URL with encoded title and body", () => {
    const url = new URL(buildToolRequestDiscussionUrl("convert figma file to layered psd"));
    expect(url.origin + url.pathname).toBe(
      "https://github.com/snapotter-hq/snapotter/discussions/new",
    );
    expect(url.searchParams.get("category")).toBe("ideas");
    expect(url.searchParams.get("title")).toBe("Tool request: convert figma file to layered psd");
    expect(url.searchParams.get("body")).toContain(
      "I searched SnapOtter for:\n\n> convert figma file to layered psd",
    );
    expect(url.searchParams.get("body")).not.toContain("I searched SnapOtter for: `");
  });

  it("strips title newlines and collapses whitespace", () => {
    const url = new URL(buildToolRequestDiscussionUrl("  convert\n\nfoo\tto   bar  "));
    expect(url.searchParams.get("title")).toBe("Tool request: convert foo to bar");
  });

  it("truncates long title queries", () => {
    const long = "x".repeat(200);
    const url = new URL(buildToolRequestDiscussionUrl(long));
    expect(url.searchParams.get("title")).toBe(`Tool request: ${"x".repeat(120)}`);
    expect(url.searchParams.get("body")).toContain("x".repeat(200));
  });

  it("uses a generic title for empty queries", () => {
    const url = new URL(buildToolRequestDiscussionUrl("   "));
    expect(url.searchParams.get("title")).toBe("Tool request");
    expect(url.searchParams.get("body")).not.toContain("I searched SnapOtter for:");
  });

  it("renders backtick queries without an inline code span", () => {
    const url = new URL(buildToolRequestDiscussionUrl("convert `pdf` to docx"));
    expect(url.searchParams.get("body")).toContain(
      "I searched SnapOtter for:\n\n> convert `pdf` to docx",
    );
    expect(url.searchParams.get("body")).not.toContain("I searched SnapOtter for: `");
  });
});
