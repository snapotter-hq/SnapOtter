import { CATEGORIES, SECTIONS, type Section, TOOLS, toolSection } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

describe("toolSection", () => {
  it("maps non-document modalities directly", () => {
    expect(toolSection({ modality: "image", acceptedInputs: [".png"] })).toBe("image");
    expect(toolSection({ modality: "video", acceptedInputs: [".mp4"] })).toBe("video");
    expect(toolSection({ modality: "audio", acceptedInputs: [".mp3"] })).toBe("audio");
    expect(toolSection({ modality: "file", acceptedInputs: [".csv"] })).toBe("files");
  });

  it("splits document modality by .pdf input", () => {
    expect(toolSection({ modality: "document", acceptedInputs: [".pdf"] })).toBe("pdf");
    expect(toolSection({ modality: "document", acceptedInputs: [".docx", ".odt"] })).toBe("files");
  });

  it("partitions the catalog into exactly 42 PDF and 35 Files tools", () => {
    const bySection = (s: Section) =>
      TOOLS.filter((t) => toolSection(t) === s)
        .map((t) => t.id)
        .sort();
    expect(TOOLS.filter((t) => toolSection(t) === "image")).toHaveLength(123);
    expect(TOOLS.filter((t) => toolSection(t) === "video")).toHaveLength(65);
    expect(TOOLS.filter((t) => toolSection(t) === "audio")).toHaveLength(59);
    expect(bySection("pdf")).toHaveLength(42);
    expect(bySection("files")).toHaveLength(35);
    expect(bySection("pdf")).toContain("sign-pdf");
    expect(bySection("pdf")).toContain("edit-pdf");
    expect(bySection("pdf")).toContain("merge-pdf");
    expect(bySection("pdf")).toContain("ocr-pdf");
    expect(bySection("files")).toContain("word-to-pdf");
    expect(bySection("files")).toContain("convert-spreadsheet");
    expect(bySection("files")).toContain("csv-json");
  });

  it("keeps video-* and audio-* categories inside their own section", () => {
    const strays = TOOLS.filter((t) => {
      const prefix = t.category.split("-")[0];
      return (prefix === "video" || prefix === "audio") && toolSection(t) !== prefix;
    }).map((t) => `${t.id} (${t.category} in ${toolSection(t)})`);
    expect(strays).toEqual([]);
  });

  it("exposes 5 ordered sections", () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(["image", "video", "audio", "pdf", "files"]);
  });
});

describe("CATEGORIES", () => {
  // #6066: a heading such as "Convert" appeared under Video, Audio and PDF, so
  // the same word pointed at three different groups.
  it("gives every category a display name no other category uses", () => {
    const owner = new Map<string, string>();
    const collisions: string[] = [];
    for (const category of CATEGORIES) {
      const existing = owner.get(category.name);
      if (existing) collisions.push(`${category.name}: ${existing} and ${category.id}`);
      else owner.set(category.name, category.id);
    }
    expect(collisions).toEqual([]);
  });
});
