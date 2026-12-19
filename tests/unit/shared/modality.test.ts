import {
  detectModalityFromMime,
  MODALITIES,
  MODALITY_POOL,
  PYTHON_SIDECAR_TOOLS,
  pipelineStepMismatch,
  TOOLS,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { required } from "../../helpers/narrow.js";

describe("modality metadata", () => {
  it("defines five modalities with UI metadata", () => {
    expect(MODALITIES.map((m) => m.id)).toEqual(["image", "video", "audio", "document", "file"]);
    for (const m of MODALITIES) {
      expect(m.name).toBeTruthy();
      expect(m.icon).toBeTruthy();
    }
  });

  it("maps every modality to a worker pool", () => {
    expect(MODALITY_POOL.image).toBe("image");
    expect(MODALITY_POOL.video).toBe("media");
    expect(MODALITY_POOL.audio).toBe("media");
    expect(MODALITY_POOL.document).toBe("docs");
    expect(MODALITY_POOL.file).toBe("docs");
  });

  it("every tool declares a valid modality, acceptedInputs and executionHint", () => {
    const validModalities = ["image", "video", "audio", "document", "file"];
    expect(TOOLS.length).toBeGreaterThanOrEqual(53);
    for (const tool of TOOLS) {
      expect(validModalities).toContain(tool.modality);
      expect(Array.isArray(tool.acceptedInputs)).toBe(true);
      // Empty acceptedInputs is valid for file-modality tools that accept any file
      // (e.g. create-zip); the factory 415 gate skips when the list is empty.
      if (tool.modality !== "file" || tool.acceptedInputs.length > 0) {
        expect(tool.acceptedInputs.length).toBeGreaterThan(0);
      }
      expect(["fast", "long"]).toContain(tool.executionHint);
    }
  });

  it("pdf-to-image is a document-modality tool", () => {
    const pdfToImage = required(
      TOOLS.find((t) => t.id === "pdf-to-image"),
      "the pdf-to-image tool",
    );
    expect(pdfToImage.modality).toBe("document");
    expect(pdfToImage.category).toBe("pdf-organize");
    expect(pdfToImage.acceptedInputs).toEqual([".pdf"]);
  });

  it("AI (sidecar) tools are hinted long (except pure-CV ones)", () => {
    const sidecar = new Set<string>(PYTHON_SIDECAR_TOOLS as readonly string[]);
    const ai = TOOLS.filter((t) => sidecar.has(t.id));
    expect(ai.length).toBeGreaterThan(0);
    // image-enhancement uses pure sharp/CV (only the optional deepEnhance hits a
    // model); it is not a sidecar tool, but keep the guard explicit.
    const pureCvAiTools = new Set(["image-enhancement"]);
    for (const t of ai) {
      if (pureCvAiTools.has(t.id)) {
        expect(t.executionHint).toBe("fast");
      } else {
        expect(t.executionHint).toBe("long");
      }
    }
  });

  it("accepts Sony's .hif wherever it accepts .heif (#4825)", () => {
    const heifTools = TOOLS.filter((t) => t.acceptedInputs.includes(".heif"));
    expect(heifTools.map((t) => t.id)).toContain("heic-to-jpg");
    for (const t of heifTools) {
      expect(t.acceptedInputs, t.id).toContain(".hif");
    }
  });

  it("detects modality from mime", () => {
    expect(detectModalityFromMime("image/png")).toBe("image");
    expect(detectModalityFromMime("video/mp4")).toBe("video");
    expect(detectModalityFromMime("audio/mpeg")).toBe("audio");
    expect(detectModalityFromMime("application/pdf")).toBe("document");
    expect(detectModalityFromMime("text/csv")).toBe("file");
    expect(detectModalityFromMime("")).toBe("file");
  });
});

describe("pipelineStepMismatch (#4932)", () => {
  const audio = { modality: "audio" as const };

  it("accepts output matching any accepted extension, not only the first", () => {
    expect(
      pipelineStepMismatch(audio, { modality: "video", acceptedInputs: [".mp4", ".mp3"] }),
    ).toBeNull();
  });

  it("reports the first-listed input modality when nothing matches", () => {
    expect(pipelineStepMismatch(audio, { modality: "image", acceptedInputs: [".png"] })).toEqual({
      expects: "image",
      receives: "audio",
    });
  });

  it("uses the declared output modality over the tool modality", () => {
    const toImage = { modality: "document" as const, outputModality: "image" as const };
    expect(
      pipelineStepMismatch(toImage, { modality: "image", acceptedInputs: [".png"] }),
    ).toBeNull();
  });

  it("treats document and file as one family", () => {
    const file = { modality: "file" as const };
    expect(
      pipelineStepMismatch(file, { modality: "document", acceptedInputs: [".pdf"] }),
    ).toBeNull();
  });

  it("never judges a tool that accepts any input", () => {
    expect(pipelineStepMismatch(audio, { modality: "file", acceptedInputs: [] })).toBeNull();
  });
});
