import {
  filterRelevantTools,
  preferGeneralToolsForBareModality,
  type SearchableTool,
  TOOLS,
  unnamedFormatKeywords,
  withConverterFallback,
  withinOneEdit,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";

function tool(id: string, extra: Partial<SearchableTool> = {}): SearchableTool {
  return {
    id,
    name: id.replace(/-/g, " "),
    description: "",
    category: "misc",
    modality: "image",
    acceptedInputs: [],
    ...extra,
  };
}

describe("withinOneEdit", () => {
  it.each([
    ["crop", "crop"],
    ["crp", "crop"],
    ["cropp", "crop"],
    ["crap", "crop"],
    ["corp", "crop"],
  ])("%s is within one edit of %s", (a, b) => {
    expect(withinOneEdit(a, b)).toBe(true);
  });

  it.each([
    ["cr", "crop"],
    ["cpro", "crop"],
    ["font", "content"],
  ])("%s is not within one edit of %s", (a, b) => {
    expect(withinOneEdit(a, b)).toBe(false);
  });
});

describe("filterRelevantTools", () => {
  const watermark = tool("watermark-image", { description: "Overlay a logo as watermark" });
  const eraser = tool("erase-object", { keywords: ["remove watermark"] });
  const crop = tool("crop", { description: "Cut an image down" });

  it("drops a tool missing any query word", () => {
    expect(filterRelevantTools("remove watermark", [watermark, eraser])).toEqual([eraser]);
  });

  it("keeps result order", () => {
    const blurFaces = tool("blur-faces");
    const blurPad = tool("blur-pad");
    expect(filterRelevantTools("blur", [blurPad, blurFaces])).toEqual([blurPad, blurFaces]);
  });

  it("returns nothing when no tool has the words", () => {
    expect(filterRelevantTools("font", [watermark, eraser, crop])).toEqual([]);
  });

  it("falls back to typo matches only when nothing matches as typed", () => {
    expect(filterRelevantTools("crp", [crop])).toEqual([crop]);
    const png = tool("jpg-to-png");
    const raw = tool("convert", { keywords: ["dng"] });
    expect(filterRelevantTools("dng", [png, raw])).toEqual([raw]);
    expect(filterRelevantTools("dng", [png])).toEqual([]);
  });

  it("matches a word as a prefix and a plural as its singular", () => {
    expect(filterRelevantTools("compres", [tool("compress")])).toHaveLength(1);
    expect(filterRelevantTools("watermarks", [watermark])).toEqual([watermark]);
  });

  it("matches a plural of an aliased word in its canonical form", () => {
    const imageToPdf = tool("image-to-pdf");
    expect(filterRelevantTools("photos to pdf", [imageToPdf])).toEqual([imageToPdf]);
  });

  it("ignores connectives, stop words and one- or two-letter words", () => {
    const sign = tool("sign-pdf", { keywords: ["fill and sign"] });
    expect(filterRelevantTools("fill and sign", [sign])).toEqual([sign]);
    const bg = tool("remove-background");
    expect(filterRelevantTools("remove bg", [bg])).toEqual([bg]);
  });

  // #5190: no tool names "files", so "merge pdf files" dropped merge-pdf.
  it("does not require file or files", () => {
    const merge = tool("merge-pdf", { description: "Combine multiple PDFs into one" });
    expect(filterRelevantTools("merge pdf files", [merge])).toEqual([merge]);
    expect(filterRelevantTools("merge pdf file", [merge])).toEqual([merge]);
  });

  it("still requires the other words of a file query", () => {
    const zip = tool("zip-files", { modality: "file" });
    const crop = tool("crop");
    expect(filterRelevantTools("zip files", [zip, crop])).toEqual([zip]);
  });

  it("keeps everything for a query made only of filler", () => {
    expect(filterRelevantTools("the", [watermark, crop])).toEqual([watermark, crop]);
  });

  describe("with alias groups (#4899)", () => {
    const groups = [
      ["merge", "combine", "join"],
      ["remove background", "background remover", "cutout"],
    ];
    const merge = tool("merge-pdf", { description: "Merge PDF files into one" });
    const compressPdf = tool("compress-pdf");
    const bg = tool("remove-background");

    it("matches a query word through another phrase of its group", () => {
      expect(filterRelevantTools("combine pdf", [merge, compressPdf], groups)).toEqual([merge]);
      expect(filterRelevantTools("cutout", [bg, crop], groups)).toEqual([bg]);
    });

    it("needs every word of the alternative phrase", () => {
      const removePages = tool("remove-pages");
      expect(filterRelevantTools("cutout", [removePages], groups)).toEqual([]);
    });

    it("only expands words whose whole phrase is in the query", () => {
      // "remove" alone is not "remove background", so watermark-image can't
      // borrow the group's "cutout".
      const cutoutWatermark = tool("watermark-image", { keywords: ["cutout"] });
      expect(filterRelevantTools("remove watermark", [cutoutWatermark], groups)).toEqual([]);
    });

    it("leaves the default behaviour alone without groups", () => {
      expect(filterRelevantTools("combine pdf", [merge])).toEqual([]);
    });
  });

  // #5796: the required word has to be the English one the tools carry, or a
  // native query drops every tool before ranking starts.
  it.each([
    ["komprimieren", "de"],
    ["圧縮", "ja"],
    ["compresser", "fr"],
    ["comprimir", "es"],
  ])("canonicalizes %j before requiring it in %s", (query, locale) => {
    const compress = tool("compress", { name: "Compress Image", keywords: ["compress"] });
    expect(filterRelevantTools(query, [compress], [], locale)).toEqual([compress]);
  });

  // #5856: splitting on [^a-z0-9] left "größe" as ["gr", "e"], so neither
  // fragment was required and every fuzzy hit survived.
  it("keeps a diacritic query word whole and folds it for matching", () => {
    const resize = tool("resize", { name: "Größe ändern" });
    const crop = tool("crop");
    expect(filterRelevantTools("größe", [resize, crop], [], "de")).toEqual([resize]);
    expect(filterRelevantTools("größe", [crop], [], "de")).toEqual([]);
    expect(filterRelevantTools("grosse", [resize], [], "de")).toEqual([resize]);
  });

  // #5856: a two-character CJK word names a whole task, so it gates a result
  // even though a Latin connective of the same length never does.
  it("requires a two-character Japanese word", () => {
    const imageInfo = tool("image-info", { keywords: ["画像"] });
    const crop = tool("crop");
    expect(filterRelevantTools("画像", [imageInfo, crop], [], "ja")).toEqual([imageInfo]);
    expect(filterRelevantTools("画像", [crop], [], "ja")).toEqual([]);
  });

  it("ignores a one-character Japanese particle", () => {
    const merge = tool("merge-pdf", { keywords: ["結合"] });
    const crop = tool("crop");
    expect(filterRelevantTools("の 結合", [merge, crop], [], "ja")).toEqual([merge]);
  });

  it("leaves scripts whose vowel signs are combining marks alone", () => {
    // Stripping Devanagari marks would reduce "हिंदी" and "हद" to the same word.
    const hindi = tool("hindi-info", { keywords: ["हिंदी"] });
    const other = tool("other", { keywords: ["हद"] });
    expect(filterRelevantTools("हिंदी", [hindi, other], [], "hi")).toEqual([hindi]);
  });
});

describe("withConverterFallback", () => {
  const convertAudio = tool("convert-audio", { acceptedInputs: [".mp3", ".ogg", ".opus"] });
  const mp4ToMp3 = tool("mp4-to-mp3", { acceptedInputs: [".mp4"] });
  const oggToMp3 = tool("ogg-to-mp3", { acceptedInputs: [".ogg"] });
  const all = [convertAudio, mp4ToMp3, oggToMp3];

  it("leads with the converter that takes both formats", () => {
    expect(withConverterFallback("mp3 to ogg", [oggToMp3], all)).toEqual([convertAudio, oggToMp3]);
  });

  it("moves a converter already in the results to the front", () => {
    expect(withConverterFallback("mp3 to ogg", [oggToMp3, convertAudio], all)).toEqual([
      convertAudio,
      oggToMp3,
    ]);
  });

  it("leaves a pair with a dedicated tool alone", () => {
    expect(withConverterFallback("mp4 to mp3", [mp4ToMp3], all)).toEqual([mp4ToMp3]);
    const withKeyword = [
      tool("convert", { acceptedInputs: [".jpg", ".ico"] }),
      tool("favicon", { keywords: ["jpg to ico"] }),
    ];
    expect(withConverterFallback("jpg to ico", [], withKeyword)).toEqual([]);
  });

  // #5857: the pair regex only knows "to", so a native connective has to reach
  // the fallback through the normalizer.
  it.each([
    "mp3 nach ogg",
    "mp3 zu ogg",
    "mp3 till ogg",
    "mp3 naar ogg",
    "mp3 tot ogg",
    "mp3 vers ogg",
    "mp3 para ogg",
    "mp3 a ogg",
  ])("reads the native connective in %j", (query) => {
    expect(withConverterFallback(query, [oggToMp3], all)).toEqual([convertAudio, oggToMp3]);
  });

  it("offers nothing when no converter takes both formats", () => {
    expect(withConverterFallback("png to opus", [], all)).toEqual([]);
  });

  it("ignores queries that aren't a pair", () => {
    expect(withConverterFallback("opus", [mp4ToMp3], all)).toEqual([mp4ToMp3]);
    expect(withConverterFallback("mp3 to mp3", [mp4ToMp3], all)).toEqual([mp4ToMp3]);
  });
});

describe("preferGeneralToolsForBareModality", () => {
  const convert = tool("convert", { name: "Convert Image" });
  const compress = tool("compress", { name: "Compress Image" });
  const to20 = tool("compress-image-to-20kb", { name: "Compress Image to 20 KB" });
  const to50 = tool("compress-image-to-50kb", { name: "Compress Image to 50 KB" });
  const identity = (entry: SearchableTool) => entry;

  it("moves size presets behind the general tools for a bare modality word", () => {
    expect(
      preferGeneralToolsForBareModality("image", [to20, convert, to50, compress], identity),
    ).toEqual([convert, compress, to20, to50]);
  });

  it.each(["photo", "picture"])("reads %s as the image modality", (query) => {
    expect(preferGeneralToolsForBareModality(query, [to20, convert], identity)).toEqual([
      convert,
      to20,
    ]);
  });

  // #5857: the word only counts in its own locale, so "Bild" gets the rule and
  // an English "Bild" does not.
  it.each([
    ["Bild", "de"],
    ["Bilder", "de"],
    ["Foto", "de"],
    ["Afbeelding", "nl"],
    ["bild", "sv"],
    ["画像", "ja"],
  ])("reads %j as a bare image query in %s", (query, locale) => {
    expect(preferGeneralToolsForBareModality(query, [to20, convert], identity, locale)).toEqual([
      convert,
      to20,
    ]);
  });

  it("leaves a German task query alone so its preset still leads", () => {
    expect(
      preferGeneralToolsForBareModality("Bild komprimieren", [to20, convert], identity, "de"),
    ).toEqual([to20, convert]);
  });

  it("leaves a sized query alone so its preset still leads", () => {
    expect(
      preferGeneralToolsForBareModality("compress image to 50kb", [to20, convert], identity),
    ).toEqual([to20, convert]);
  });

  it("leaves a query that isn't a bare modality word alone", () => {
    expect(preferGeneralToolsForBareModality("compress image", [to20, convert], identity)).toEqual([
      to20,
      convert,
    ]);
  });

  it("returns the same order when there is no preset to move", () => {
    expect(preferGeneralToolsForBareModality("video", [compress, convert], identity)).toEqual([
      compress,
      convert,
    ]);
  });

  it("moves both compress and conversion presets behind base tools for a bare format word", () => {
    const compressPdfTo100 = tool("compress-pdf-to-100kb", { name: "Compress PDF to 100 KB" });
    const pdfToJpg = tool("pdf-to-jpg", { name: "PDF to JPG" });
    const pdfToPng = tool("pdf-to-png", { name: "PDF to PNG" });
    const rotatePdf = tool("rotate-pdf", { name: "Rotate PDF" });
    const signPdf = tool("sign-pdf", { name: "Sign PDF" });
    expect(
      preferGeneralToolsForBareModality(
        "pdf",
        [compressPdfTo100, pdfToJpg, rotatePdf, pdfToPng, signPdf],
        identity,
      ),
    ).toEqual([rotatePdf, signPdf, compressPdfTo100, pdfToJpg, pdfToPng]);
  });

  it.each(["pdf to jpg", "pdf2jpg", "convert pdf", "convert to pdf", "compress pdf to 100kb"])(
    "leaves directed or verb-led query %j alone so presets stay in place",
    (query) => {
      const pdfToJpg = tool("pdf-to-jpg", { name: "PDF to JPG" });
      const rotatePdf = tool("rotate-pdf", { name: "Rotate PDF" });
      expect(preferGeneralToolsForBareModality(query, [pdfToJpg, rotatePdf], identity)).toEqual([
        pdfToJpg,
        rotatePdf,
      ]);
    },
  );
});

describe("unnamedFormatKeywords", () => {
  it("gives a format nothing names to the converters that take it", () => {
    const tools = [
      tool("convert-audio", { acceptedInputs: [".mp3", ".opus"] }),
      tool("trim-audio", { acceptedInputs: [".mp3", ".opus"] }),
      tool("mp3-to-wav", { acceptedInputs: [".mp3"] }),
    ];
    expect(unnamedFormatKeywords(tools)).toEqual(new Map([["convert-audio", ["opus"]]]));
  });

  it("gives it to every tool that takes it when no converter does", () => {
    const tools = [
      tool("burn-subtitles", { acceptedInputs: [".mp4", ".vtt"] }),
      tool("embed-subtitles", { acceptedInputs: [".mp4", ".vtt"] }),
      tool("mp4-to-mp3", { acceptedInputs: [".mp4"] }),
    ];
    expect(unnamedFormatKeywords(tools)).toEqual(
      new Map([
        ["burn-subtitles", ["vtt"]],
        ["embed-subtitles", ["vtt"]],
      ]),
    );
  });

  it("skips a format a keyword already names", () => {
    const tools = [
      tool("convert", { acceptedInputs: [".ico"] }),
      tool("favicon", { acceptedInputs: [".png"], keywords: ["png to ico"] }),
    ];
    expect(unnamedFormatKeywords(tools).size).toBe(0);
  });

  it("is applied to the shipped catalog", () => {
    const keywordsOf = (id: string) => TOOLS.find((entry) => entry.id === id)?.keywords ?? [];
    expect(keywordsOf("convert-audio")).toEqual(expect.arrayContaining(["amr", "ac3"]));
    // The #1099 presets name opus and wma, so those rank the presets instead.
    expect(keywordsOf("convert-audio")).not.toContain("opus");
    expect(keywordsOf("convert")).toEqual(expect.arrayContaining(["nef", "arw", "cr2", "dng"]));
    expect(keywordsOf("convert")).not.toContain("png");
  });
});
