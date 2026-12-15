// @vitest-environment node
import {
  FEATURE_BUNDLES,
  isCompressPresetId,
  isConversionPresetId,
  TOOLS,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  detectDroppedFileExtension,
  getToolIntent,
  HOME_SUGGESTION_INTENTS,
  suggestToolsForFiles,
} from "@/lib/home-file-suggestions";
import { TOOL_DISPLAY_MODES } from "@/lib/tool-display-modes";

const ALL_BUNDLES_INSTALLED = new Set(Object.keys(FEATURE_BUNDLES));

function suggest(
  files: Array<{ name: string; type: string }>,
  overrides: {
    disabledTools?: readonly string[];
    experimentalEnabled?: boolean;
    installedBundles?: ReadonlySet<string>;
  } = {},
) {
  return suggestToolsForFiles(files, TOOLS, {
    disabledTools: overrides.disabledTools ?? [],
    experimentalEnabled: overrides.experimentalEnabled ?? false,
    installedBundles: overrides.installedBundles ?? ALL_BUNDLES_INSTALLED,
  });
}

describe("detectDroppedFileExtension", () => {
  it("extracts lowercased extensions from filenames", () => {
    expect(detectDroppedFileExtension({ name: "IMG_1234.HEIC", type: "" })).toBe(".heic");
    expect(detectDroppedFileExtension({ name: "clip.MKV", type: "" })).toBe(".mkv");
    expect(detectDroppedFileExtension({ name: "photo.3FR", type: "" })).toBe(".3fr");
    expect(detectDroppedFileExtension({ name: "subtitles.SRT", type: "" })).toBe(".srt");
  });

  it("keeps the filename extension when a browser reports an ambiguous MIME type", () => {
    expect(
      detectDroppedFileExtension({ name: "report.csv", type: "application/vnd.ms-excel" }),
    ).toBe(".csv");
    expect(detectDroppedFileExtension({ name: "notes.md", type: "text/plain" })).toBe(".md");
  });

  it("falls back to MIME type when the filename has no usable extension", () => {
    expect(detectDroppedFileExtension({ name: "clipboard", type: "image/png" })).toBe(".png");
    expect(detectDroppedFileExtension({ name: "Report v1.2", type: "application/pdf" })).toBe(
      ".pdf",
    );
    expect(detectDroppedFileExtension({ name: "vector", type: "image/svg+xml" })).toBe(".svg");
    expect(detectDroppedFileExtension({ name: "track", type: "audio/mpeg" })).toBe(".mp3");
    expect(detectDroppedFileExtension({ name: "movie", type: "video/mp4" })).toBe(".mp4");
  });

  it("returns null when neither extension nor MIME identifies a file type", () => {
    expect(detectDroppedFileExtension({ name: "README", type: "" })).toBeNull();
    expect(detectDroppedFileExtension({ name: ".env", type: "" })).toBeNull();
  });
});

describe("getToolIntent", () => {
  it("maps every compatible non-preset tool to one of the four intent groups", () => {
    const validIntents = new Set(HOME_SUGGESTION_INTENTS);
    const compatible = TOOLS.filter(
      (tool) =>
        !isConversionPresetId(tool.id) &&
        !isCompressPresetId(tool.id) &&
        TOOL_DISPLAY_MODES[tool.id] !== "no-dropzone" &&
        tool.acceptedInputs.length > 0,
    );
    expect(compatible.length).toBeGreaterThan(100);
    for (const tool of compatible) {
      expect(validIntents.has(getToolIntent(tool))).toBe(true);
    }
  });
});

describe("suggestToolsForFiles", () => {
  it("groups compatible tools by intent for a HEIC image and ranks popular tools first", () => {
    const result = suggest([{ name: "photo.heic", type: "" }]);

    expect(result.detectedExtensions).toEqual([".heic"]);
    expect(result.hasMixedTypes).toBe(false);
    expect(result.groups.map((g) => g.intent)).toEqual(["shrink", "convert", "edit", "extract"]);

    const byIntent = new Map(result.groups.map((g) => [g.intent, g.tools.map((t) => t.id)]));
    expect(byIntent.get("shrink")?.[0]).toBe("compress");
    expect(byIntent.get("convert")?.[0]).toBe("convert");
    expect(byIntent.get("edit")?.slice(0, 4)).toEqual([
      "remove-background",
      "resize",
      "crop",
      "rotate",
    ]);
    expect(byIntent.get("extract")).toContain("ocr");
  });

  it("suggests PDF tools grouped by intent with usage ordering", () => {
    const result = suggest([{ name: "scan.pdf", type: "application/pdf" }]);
    const byIntent = new Map(result.groups.map((g) => [g.intent, g.tools.map((t) => t.id)]));

    expect(byIntent.get("shrink")?.[0]).toBe("compress-pdf");
    expect(byIntent.get("convert")).toContain("pdf-to-word");
    expect(byIntent.get("edit")?.[0]).toBe("merge-pdf");
    expect(byIntent.get("extract")).toContain("ocr-pdf");
    expect(byIntent.get("extract")).toContain("extract-pages");
  });

  it("excludes presets, no-dropzone tools, disabled tools, experimental tools, and uninstalled AI tools", () => {
    const result = suggest([{ name: "photo.png", type: "image/png" }], {
      disabledTools: ["compress"],
      experimentalEnabled: false,
      installedBundles: new Set<string>(),
    });
    const ids = result.groups.flatMap((g) => g.tools.map((t) => t.id));

    expect(ids).not.toContain("compress");
    expect(ids).not.toContain("remove-background");
    expect(ids).not.toContain("upscale");
    expect(ids).not.toContain("qr-generate");
    expect(ids).not.toContain("collage");
    expect(ids).not.toContain("meme-generator");
    expect(ids).not.toContain("aspect-ratio-calculator");
    expect(ids).not.toContain("png-to-jpg");
    expect(ids).not.toContain("compress-image-to-50kb");
    expect(ids).not.toContain("create-zip");
    // Fast OCR works without installing the optional OCR bundle
    expect(ids).toContain("ocr");
    expect(ids).toContain("resize");
  });

  it("intersects acceptedInputs across multi-file drops", () => {
    const result = suggest([
      { name: "one.png", type: "image/png" },
      { name: "two.jpg", type: "image/jpeg" },
    ]);
    const ids = result.groups.flatMap((g) => g.tools.map((t) => t.id));

    expect(ids).toContain("compress");
    expect(ids).toContain("image-to-pdf");
    // .jpg is not accepted by remove-gif-background or optimize-svg
    expect(ids).not.toContain("remove-gif-background");
    expect(ids).not.toContain("optimize-svg");
  });

  it("suggests multi-modality tools when every dropped file fits their acceptedInputs", () => {
    const subtitleMix = suggest([
      { name: "clip.mp4", type: "video/mp4" },
      { name: "captions.srt", type: "" },
    ]);
    const subtitleIds = subtitleMix.groups.flatMap((g) => g.tools.map((t) => t.id));
    expect(subtitleIds).toEqual(["burn-subtitles", "embed-subtitles"]);

    const audioMix = suggest([
      { name: "clip.mp4", type: "video/mp4" },
      { name: "track.mp3", type: "audio/mpeg" },
    ]);
    expect(audioMix.groups.flatMap((g) => g.tools.map((t) => t.id))).toEqual(["replace-audio"]);
  });

  it("returns no matches and flags mixed types when no single tool accepts all dropped files", () => {
    const result = suggest([
      { name: "photo.png", type: "image/png" },
      { name: "report.pdf", type: "application/pdf" },
    ]);

    expect(result.totalMatches).toBe(0);
    expect(result.groups).toEqual([]);
    expect(result.hasMixedTypes).toBe(true);
  });

  it("returns no matches for unsupported single files", () => {
    const result = suggest([{ name: "installer.exe", type: "application/octet-stream" }]);

    expect(result.totalMatches).toBe(0);
    expect(result.groups).toEqual([]);
    expect(result.hasMixedTypes).toBe(false);
  });
});
