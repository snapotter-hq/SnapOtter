import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sharp", () => {
  const mockSharp = vi.fn(() => ({
    resize: vi.fn().mockReturnThis(),
    png: vi.fn().mockReturnThis(),
    toBuffer: vi.fn().mockResolvedValue(Buffer.from("mock-png-data")),
  }));
  return { default: mockSharp };
});

vi.mock("../../../packages/ai/src/scratch-io.js", () => ({
  writeScratchInput: vi.fn().mockResolvedValue(undefined),
  readScratchOutput: vi.fn(),
}));

vi.mock("../../../packages/ai/src/bridge.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../packages/ai/src/bridge.js")>()),
  runPythonWithProgress: vi.fn(),
  parseStdoutJson: vi.fn(),
}));

import sharp from "sharp";
import { altText } from "../../../packages/ai/src/alt-text.js";
import { parseStdoutJson, runPythonWithProgress } from "../../../packages/ai/src/bridge.js";
import { writeScratchInput } from "../../../packages/ai/src/scratch-io.js";

const FAKE_INPUT = Buffer.from("fake-image");
const FAKE_OUTPUT_DIR = "/tmp/test-alt-text";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(runPythonWithProgress).mockResolvedValue({ stdout: "{}", stderr: "" });
  vi.mocked(parseStdoutJson).mockReturnValue({
    success: true,
    caption: "A dog on a beach.",
    length: "short",
    style: "neutral",
    truncated: false,
  });
});

describe("altText", () => {
  it("downscales the input and stages it as a PNG", async () => {
    await altText(FAKE_INPUT, FAKE_OUTPUT_DIR);

    expect(sharp).toHaveBeenCalledWith(FAKE_INPUT);
    expect(writeScratchInput).toHaveBeenCalledWith(
      "alt-text",
      `${FAKE_OUTPUT_DIR}/input_alt_text.png`,
      Buffer.from("mock-png-data"),
    );
  });

  it("runs alt_text.py with the image path and serialized settings", async () => {
    await altText(FAKE_INPUT, FAKE_OUTPUT_DIR, { length: "medium", style: "descriptive" });

    expect(runPythonWithProgress).toHaveBeenCalledWith(
      "alt_text.py",
      [
        `${FAKE_OUTPUT_DIR}/input_alt_text.png`,
        JSON.stringify({ length: "medium", style: "descriptive" }),
      ],
      expect.any(Object),
    );
  });

  it("returns the caption and its length/style metadata", async () => {
    const result = await altText(FAKE_INPUT, FAKE_OUTPUT_DIR);
    expect(result).toEqual({
      caption: "A dog on a beach.",
      length: "short",
      style: "neutral",
      truncated: false,
    });
  });

  it("throws the sidecar error when generation fails", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: false,
      error: "The caption model returned an empty description. Try another image.",
    });

    await expect(altText(FAKE_INPUT, FAKE_OUTPUT_DIR)).rejects.toThrow(
      "The caption model returned an empty description. Try another image.",
    );
  });
});
