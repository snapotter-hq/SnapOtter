import { TOOLS } from "@snapotter/shared";
import Fuse from "fuse.js";
import { describe, expect, it } from "vitest";
import { FUSE_OPTIONS, searchToolList } from "@/hooks/use-fuse-search";

const fuse = new Fuse(TOOLS, FUSE_OPTIONS);

function search(q: string) {
  return searchToolList(fuse, TOOLS, q).map((tool) => tool.id);
}

describe("app fuzzy search finds converters by variation", () => {
  it.each([
    ["jpeg to png", "jpg-to-png"],
    ["jpg2png", "jpg-to-png"],
    ["heic jpg", "heic-to-jpg"],
    ["mov mp4", "mov-to-mp4"],
    ["convert mp4 to mp3", "mp4-to-mp3"],
    ["ico", "favicon"],
    ["jpg to ico", "favicon"],
    ["jpg2ico", "favicon"],
    ["png to ico", "favicon"],
    ["png2ico", "favicon"],
  ])("%s finds %s", (q, id) => {
    expect(search(q).slice(0, 5)).toContain(id);
  });
});

describe("font conversions lead with their dedicated preset (#5053)", () => {
  it.each([
    ["otf to ttf", "otf-to-ttf"],
    ["woff to ttf", "woff-to-ttf"],
    ["woff2 to ttf", "woff2-to-ttf"],
    ["ttf to woff2", "ttf-to-woff2"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });
});

describe("the normalizer keeps the words that name a tool (#1327)", () => {
  // "convert image" used to normalize to "image", which ranked the five
  // compress-image-to-N-kb presets first and Convert Image sixth.
  it.each([
    ["convert image", "convert"],
    ["Convert Image", "convert"],
    ["vectorize", "vectorize"],
    ["jpgtopng", "jpg-to-png"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });
});

describe("a plural alias searches like its singular (#4900)", () => {
  it("resize photos leads with resize", () => {
    expect(search("resize photos")[0]).toBe("resize");
  });
});

describe("a base tool outranks its presets on its own name (#1322)", () => {
  // The five compress-image-to-N-kb presets carry many "compress ..."
  // keywords; the base tool had none, so a bare "compress" ranked every
  // preset first and the pipeline picker's first match was the 20 KB preset.
  it.each([
    ["compress", "compress"],
    ["Compress", "compress"],
    ["compress image", "compress"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it.each([
    ["compress image to 50kb", "compress-image-to-50kb"],
    ["compress to 20 kb", "compress-image-to-20kb"],
    ["20kb", "compress-image-to-20kb"],
  ])("a sized query %s still leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });
});

describe("a bare modality word leads with a general tool, not the size presets (#1365)", () => {
  // The five presets repeat "image" across name, keywords and description, so
  // Fuse ranked them above the general image tools for a bare "image".
  it.each([
    ["image", "compress"],
    ["photo", "compress"],
    ["picture", "compress"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it("keeps every size preset out of the top five for a bare image query", () => {
    expect(
      search("image")
        .slice(0, 5)
        .filter((id) => id.startsWith("compress-image-to-")),
    ).toEqual([]);
  });

  it("still leads with a size preset when the query names one", () => {
    expect(search("compress image to 50kb")[0]).toBe("compress-image-to-50kb");
  });
});

describe("verb synonyms reach the tool that does the task (#5442)", () => {
  it.each([
    ["shrink pdf", "compress-pdf"],
    ["lighter pdf", "compress-pdf"],
    ["enlarge photo", "resize"],
    ["bigger image", "resize"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it("finds compress for 'make it smaller'", () => {
    expect(search("make it smaller")).toContain("compress-pdf");
    expect(search("make it smaller")).toContain("compress");
  });
});

describe("compress-pdf outranks its size presets (#1070)", () => {
  it.each([
    ["compress pdf", "compress-pdf"],
    ["shrink pdf", "compress-pdf"],
    ["reduce pdf size", "compress-pdf"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it.each([
    ["compress pdf to 100kb", "compress-pdf-to-100kb"],
    ["compress pdf to 1 mb", "compress-pdf-to-1mb"],
    ["pdf under 2mb", "compress-pdf-to-2mb"],
  ])("a sized query %s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });
});

describe("a format we accept finds a tool that takes it (#4818)", () => {
  it.each([
    ["amr", "convert-audio"],
    ["ac3", "convert-audio"],
    ["nef", "convert"],
    ["arw", "convert"],
    ["cr2", "convert"],
    ["dng", "convert"],
    ["orf", "convert"],
    ["raf", "convert"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  // The fixed list above can't catch the next format someone adds to
  // acceptedInputs, so every accepted extension is checked as a bare query.
  const extensions = [...new Set(TOOLS.flatMap((tool) => tool.acceptedInputs))].map((ext) =>
    ext.slice(1),
  );
  const handles = (tool: (typeof TOOLS)[number], ext: string) =>
    tool.acceptedInputs.includes(`.${ext}`) ||
    [tool.id, ...(tool.keywords ?? [])].some((text) => text.split(/[^a-z0-9]+/).includes(ext));
  it.each(extensions)("%s finds a tool that takes or produces it", (ext) => {
    const top = searchToolList(fuse, TOOLS, ext).slice(0, 5);
    expect(top.some((tool) => handles(tool, ext))).toBe(true);
  });
});

describe("an x-to-y query no preset handles leads with the converter (#4818)", () => {
  it.each([
    ["wav to aac", "convert-audio"],
    ["mp3 to opus", "convert-audio"],
    ["jpg to bmp", "convert"],
    ["nef to jpg", "convert"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it.each([
    ["hif to jpg", "heic-to-jpg"],
    ["hif2png", "heic-to-png"],
  ])("Sony's hif finds the HEIC converter: %s leads with %s (#4825)", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it("never offers a converter the caller filtered out (a disabled tool)", () => {
    const visible = TOOLS.filter((tool) => tool.id !== "convert-audio");
    const results = searchToolList(new Fuse(visible, FUSE_OPTIONS), visible, "wav to aac");
    expect(results.map((tool) => tool.id)).not.toContain("convert-audio");
  });

  it("leaves a pair with its own preset alone", () => {
    expect(search("mp4 to mp3")[0]).toBe("mp4-to-mp3");
    expect(search("jpg to png")[0]).toBe("jpg-to-png");
  });
});

describe("the audio preset matrix answers the searches that found nothing (#1099)", () => {
  it.each([
    ["opus to mp3", "opus-to-mp3"],
    ["mp3 to ogg", "mp3-to-ogg"],
    ["wav to flac", "wav-to-flac"],
    ["wma to mp3", "wma-to-mp3"],
  ])("%s leads with %s", (q, id) => {
    expect(search(q)[0]).toBe(id);
  });

  it.each(["opus", "wma", "aiff"])("a bare %s query leads with a preset that takes it", (ext) => {
    const top = searchToolList(fuse, TOOLS, ext)[0];
    expect(top?.acceptedInputs).toEqual(ext === "aiff" ? [".aiff", ".aif"] : [`.${ext}`]);
  });
});

describe("a remove query doesn't rank the tools that add the thing (#4818)", () => {
  it("remove watermark leads with an eraser and shows no add-watermark tool", () => {
    const results = search("remove watermark");
    expect(results.slice(0, 2).sort()).toEqual(["erase-object", "remove-text-watermark"]);
    expect(results.filter((id) => id.startsWith("watermark-"))).toEqual([]);
  });

  it("redact image surfaces pixelate and blur-faces, not the compress presets", () => {
    const top = search("redact image").slice(0, 2);
    expect(top).toEqual(expect.arrayContaining(["pixelate", "blur-faces"]));
  });
});

describe("a query with no real match reaches the empty state (#4818)", () => {
  // Tools we don't have: the empty state's feedback prompt is how we hear about them.
  it.each(["discord", "youtube", "curve text", "text to audio"])("%s finds nothing", (q) => {
    expect(search(q)).toEqual([]);
  });

  it("email finds merge-text now that it accepts .eml", () => {
    expect(search("email")[0]).toBe("merge-text");
  });

  it.each([
    ["crp image", "crop"],
    ["blr pad", "blur-pad"],
    ["wep to png", "webp-to-png"],
    ["compres", "compress"],
    ["combine pdf", "merge-pdf"],
    ["unzip", "extract-zip"],
    ["slow motion", "video-speed"],
    ["voice to text", "transcribe-audio"],
    ["change format", "convert"],
    ["png till ico", "favicon"],
    ["make image smaller", "compress"],
    ["make pdf smaller", "compress-pdf"],
    ["make video smaller", "compress-video"],
    ["jpg naar png", "jpg-to-png"],
    // #5857: the connective mapping is locale-independent, so the English
    // catalog answers a native "x to y" too.
    ["jpg nach bmp", "convert"],
    ["jpg naar bmp", "convert"],
    ["ttf to otf", "convert-font"],
    ["base64 decode", "base64"],
  ])("a typo or synonym like %s still finds %s", (q, id) => {
    expect(search(q).slice(0, 3)).toContain(id);
  });
});

describe("joining stills into an animation finds images-to-video (#4826)", () => {
  // These used to land on png-to-gif and jpg-to-gif, which turn one still
  // into one still GIF.
  it.each(["images to gif", "multiple png to gif", "animated gif", "animated webp", "gif maker"])(
    "%s finds images-to-video",
    (q) => {
      expect(search(q).slice(0, 5)).toContain("images-to-video");
    },
  );
});
