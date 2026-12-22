import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { en, SOCIAL_MEDIA_PRESETS } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { ru } from "@snapotter/shared/i18n/ru.js";
import { describe, expect, it } from "vitest";
import { getSettingsSummary } from "@/components/tools/pipeline-step-summary";
import { memeBoxText, memeCategoryLabel, memeLayoutHint, memeLayoutLabel } from "@/lib/meme-labels";
import { exifLabel, formatExifValue } from "@/lib/metadata-utils";
import { batchStageText, serverStageText } from "@/lib/server-stage";
import { socialPresetLabel } from "@/lib/social-preset-label";
import { CATEGORIES, PRESET_LAYOUTS, type TextLayout } from "@/stores/meme-store";

// Labels that live in .ts helpers and data tables instead of JSX. They shipped
// in English to every language because no JSX scan sees them.

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/src");

describe("progress stages", () => {
  it("shows the server's own words in English", () => {
    expect(serverStageText(en, "en", "Step 1/2: Resizing...")).toBe("Step 1/2: Resizing...");
    expect(serverStageText(en, "en", undefined)).toBeUndefined();
  });

  it.each([
    ["Processing...", de.tools.processing.stageProcessing],
    ["Loading model", de.tools.processing.stageLoadingModel],
    ["Loading DDColor model", de.tools.processing.stageLoadingModel],
    ["Loading images", de.tools.processing.stagePreparing],
    ["Preparing pipeline...", de.tools.processing.stagePreparing],
    ["Downloading face detection model", de.tools.processing.stageDownloadingModel],
    ["Scanning for faces", de.tools.processing.stageAnalyzing],
    ["Saving result", de.tools.processing.stageSaving],
    ["Step 2/3: Resizing...", "Verarbeitung 2/3"],
    ["Processing tile 4/9", "Verarbeitung 4/9"],
    ["Correcting eye 1 of 2", "Verarbeitung 1/2"],
  ])("maps %s to a German stage", (stage, expected) => {
    expect(serverStageText(de, "de", stage)).toBe(expected);
  });

  it("drops a stage it has no words for instead of showing English", () => {
    expect(serverStageText(de, "de", "Falling back to GFPGAN")).toBeUndefined();
  });

  it("names the file a batch is on", () => {
    const frame = { completedFiles: 1, totalFiles: 2 };
    expect(batchStageText(en, { ...frame, currentFile: "b.png" })).toBe("Processing b.png (1/2)");
    expect(batchStageText(de, { ...frame, currentFile: "b.png" })).toBe(
      "b.png wird verarbeitet (1/2)",
    );
    expect(batchStageText(en, frame)).toBe("Processing 1/2");
  });
});

describe("pipeline step summaries", () => {
  it.each([
    ["resize", { width: 800 }, "800 px breit"],
    ["compress", { quality: 80 }, "Qualität 80"],
    ["remove-background", {}, "Hintergrund entfernen"],
    [
      "aspect-pad",
      { target: "4:5", fill: "crop" },
      `4:5 (${de.toolSettings["aspect-pad"].fillCrop})`,
    ],
    ["rotate-video", { transform: "cw90" }, de.toolSettings["rotate-video"].cw90],
    [
      "audio-channels",
      { mode: "stereo-to-mono" },
      de.toolSettings["audio-channels"]["stereo-to-mono"],
    ],
    ["chart-maker", { kind: "pie" }, de.toolSettings["chart-maker"].kindPie],
    ["compress-video", { quality: "balanced" }, de.toolSettings["compress-video"].balanced],
  ])("translates the %s summary", (toolId, settings, expected) => {
    expect(getSettingsSummary(toolId, settings, de, "de")).toBe(expected);
  });

  it("picks the Russian plural form for redaction terms", () => {
    const summary = (count: number) =>
      getSettingsSummary("redact-pdf", { terms: Array(count).fill("x") }, ru, "ru");
    expect([summary(1), summary(3), summary(5)]).toEqual(["1 слово", "3 слова", "5 слов"]);
  });
});

describe("label tables", () => {
  it("keeps every English meme label in step with its data", () => {
    for (const category of CATEGORIES) {
      expect(memeCategoryLabel(en, category.id)).toBe(category.label);
    }
    for (const [id, layout] of Object.entries(PRESET_LAYOUTS)) {
      expect(memeLayoutLabel(en, id as TextLayout)).toBe(layout.label);
      expect(memeLayoutHint(en, id as TextLayout)).toBe(layout.description);
      for (const box of layout.boxes) {
        expect(memeBoxText(en, box)).toBe(box.defaultText);
        expect(memeBoxText(de, box)).not.toBe(box.defaultText);
      }
    }
  });

  it("leaves a template's own placeholder text alone", () => {
    expect(memeBoxText(de, { id: "a", defaultText: "When you..." })).toBe("When you...");
    expect(memeBoxText(de, { id: "a" })).toBe("a");
  });

  it("has a translated name for every social preset", () => {
    // Each English value equals the preset's own name, so a new preset without
    // a key falls back to English in German and shows up here.
    const cognates = new Set(["Header", "Banner", "Story / Reel", "Pin"]);
    for (const preset of SOCIAL_MEDIA_PRESETS) {
      expect(socialPresetLabel(en, preset)).toBe(preset.name);
      if (!cognates.has(preset.name)) {
        expect(socialPresetLabel(de, preset), preset.id).not.toBe(preset.name);
      }
    }
  });

  it("labels metadata fields and long value lists", () => {
    expect(exifLabel(en, "Make")).toBe("Camera Make");
    expect(exifLabel(de, "Make")).toBe("Kamerahersteller");
    expect(exifLabel(de, "ISOSpeedRatings")).toBe("ISO");
    expect(exifLabel(de, "SomeVendorTag")).toBe("SomeVendorTag");
    expect(formatExifValue("X", [1, 2, 3, 4, 5, 6, 7], de)).toBe("[7 Werte]");
  });
});

describe("hardcoded English in component source", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".tsx"),
  );

  it("finds the components", () => {
    expect(files.length).toBeGreaterThan(200);
  });

  // Two or more words, or "e.g.", in an attribute people read.
  const PROSE_ATTRIBUTE =
    /\b(?:placeholder|title|aria-label|alt|label|hint|badge|description|suffix)="(e\.g\.[^"]*|[A-Z][a-z]+(?: [A-Za-z]+)+)"/g;
  const ENGLISH_STAGE = /set\w*Stage\(["`](?:\$\{\w+\})?[A-Z][a-z]|stage: ["`][A-Z][a-z]/g;

  it("keeps prose out of string attributes and stage lines", () => {
    const found: string[] = [];
    for (const file of files) {
      const source = readFileSync(join(SRC, file), "utf8");
      for (const match of source.matchAll(PROSE_ATTRIBUTE)) {
        if (match[1] !== "Data URI") found.push(`${file}: ${match[0]}`);
      }
    }
    for (const file of readdirSync(join(SRC, "hooks"))
      .map((file) => join("hooks", file))
      .concat(files)) {
      const source = readFileSync(join(SRC, file), "utf8");
      for (const match of source.matchAll(ENGLISH_STAGE)) found.push(`${file}: ${match[0]}`);
    }
    expect(found).toEqual([]);
  });

  it("formats dates in the app's language, not the browser's", () => {
    const found = files.filter((file) =>
      /\.toLocale(?:Date|Time)?String\(\)/.test(readFileSync(join(SRC, file), "utf8")),
    );
    expect(found).toEqual([]);
  });
});
