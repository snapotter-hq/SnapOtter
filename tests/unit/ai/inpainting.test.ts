import { readFile, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sharp", () => {
  const mockSharp = vi.fn(() => ({
    png: vi.fn().mockReturnThis(),
    toBuffer: vi.fn().mockResolvedValue(Buffer.from("mock-png-data")),
    metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
  }));
  return { default: mockSharp };
});

vi.mock("node:fs/promises", () => ({
  readFile: vi.fn().mockResolvedValue(Buffer.from("mock-output-data")),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../packages/ai/src/bridge.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../packages/ai/src/bridge.js")>()),
  runPythonWithProgress: vi.fn(),
  parseStdoutJson: vi.fn(),
}));

import sharp from "sharp";
import { parseStdoutJson, runPythonWithProgress } from "../../../packages/ai/src/bridge.js";
import { inpaint } from "../../../packages/ai/src/inpainting.js";

const FAKE_INPUT = Buffer.from("fake-image-data");
const FAKE_MASK = Buffer.from("fake-mask-data");
const FAKE_OUTPUT_DIR = "/tmp/test-inpaint";

/** The options argument of a bridge mock call, or a failure when the call never happened. */
function bridgeOptions(callIndex = 0) {
  const options = vi.mocked(runPythonWithProgress).mock.calls[callIndex]?.[2];
  if (!options) throw new Error(`runPythonWithProgress call ${callIndex} had no options`);
  return options;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readFile).mockResolvedValue(Buffer.from("mock-output-data"));
  vi.mocked(writeFile).mockResolvedValue(undefined);
  vi.mocked(runPythonWithProgress).mockResolvedValue({
    stdout: '{"success": true}',
    stderr: "",
  });
  vi.mocked(parseStdoutJson).mockReturnValue({ success: true });
  vi.mocked(sharp).mockImplementation(
    () =>
      ({
        png: vi.fn().mockReturnThis(),
        toBuffer: vi.fn().mockResolvedValue(Buffer.from("mock-png-data")),
        metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
      }) as unknown as ReturnType<typeof sharp>,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("inpaint", () => {
  describe("cancellation (#2092)", () => {
    it("hands the abort signal to the sidecar call", async () => {
      const { signal } = new AbortController();

      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR, undefined, "fast", { signal });

      expect(runPythonWithProgress).toHaveBeenCalledWith(
        "inpaint.py",
        expect.any(Array),
        expect.objectContaining({ signal }),
      );
    });
  });

  describe("request serialization", () => {
    it("calls inpaint.py with input, mask, and output paths", async () => {
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);

      expect(runPythonWithProgress).toHaveBeenCalledWith(
        "inpaint.py",
        [
          `${FAKE_OUTPUT_DIR}/input_inpaint.png`,
          `${FAKE_OUTPUT_DIR}/mask_inpaint.png`,
          `${FAKE_OUTPUT_DIR}/output_inpaint.png`,
        ],
        expect.any(Object),
      );
    });

    it("converts both input and mask to PNG via sharp", async () => {
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);

      // sharp is called for each buffer's size check and PNG conversion.
      expect(sharp).toHaveBeenCalledTimes(4);
      expect(sharp).toHaveBeenCalledWith(FAKE_INPUT);
      expect(sharp).toHaveBeenCalledWith(FAKE_MASK);
      expect(sharp).toHaveBeenCalledWith(FAKE_INPUT, { limitInputPixels: false });
      expect(sharp).toHaveBeenCalledWith(FAKE_MASK, { limitInputPixels: false });
    });

    it("refuses an image over the pixel cap before converting it", async () => {
      vi.mocked(sharp).mockImplementationOnce(
        () =>
          ({
            metadata: vi.fn().mockResolvedValue({ width: 200, height: 200 }),
          }) as unknown as ReturnType<typeof sharp>,
      );

      await expect(
        inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR, undefined, "fast", { maxPixels: 100 }),
      ).rejects.toMatchObject({
        isToolInputError: true,
        code: "IMAGE_TOO_LARGE",
        message: "Image exceeds the 100 pixel safety limit (200x200)",
      });
      expect(runPythonWithProgress).not.toHaveBeenCalled();
    });

    it("enforces the default 40 MP cap when no caller limit is passed", async () => {
      vi.mocked(sharp).mockImplementationOnce(
        () =>
          ({
            metadata: vi.fn().mockResolvedValue({ width: 7_500, height: 6_000 }),
          }) as unknown as ReturnType<typeof sharp>,
      );

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toMatchObject({
        isToolInputError: true,
        code: "IMAGE_TOO_LARGE",
        message: "Image exceeds the 40,000,000 pixel safety limit (7500x6000)",
      });
      expect(runPythonWithProgress).not.toHaveBeenCalled();
    });

    it("refuses an over-limit mask before converting either buffer", async () => {
      vi.mocked(sharp)
        .mockImplementationOnce(
          () =>
            ({
              metadata: vi.fn().mockResolvedValue({ width: 10, height: 10 }),
            }) as unknown as ReturnType<typeof sharp>,
        )
        .mockImplementationOnce(
          () =>
            ({
              metadata: vi.fn().mockResolvedValue({ width: 20, height: 20 }),
            }) as unknown as ReturnType<typeof sharp>,
        );

      await expect(
        inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR, undefined, "fast", { maxPixels: 100 }),
      ).rejects.toMatchObject({
        isToolInputError: true,
        code: "IMAGE_TOO_LARGE",
        message: "Mask exceeds the 100 pixel safety limit (20x20)",
      });
      expect(runPythonWithProgress).not.toHaveBeenCalled();
    });

    it("honors a caller cap above the 40 MP default", async () => {
      vi.mocked(sharp).mockImplementation(
        () =>
          ({
            metadata: vi.fn().mockResolvedValue({ width: 7_500, height: 6_000 }),
            png: vi.fn().mockReturnThis(),
            toBuffer: vi.fn().mockResolvedValue(Buffer.from("mock-png-data")),
          }) as unknown as ReturnType<typeof sharp>,
      );

      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR, undefined, "fast", {
        maxPixels: 50_000_000,
      });

      expect(runPythonWithProgress).toHaveBeenCalledOnce();
    });

    it("writes both input and mask files to disk", async () => {
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);

      expect(writeFile).toHaveBeenCalledTimes(2);
      expect(writeFile).toHaveBeenCalledWith(
        `${FAKE_OUTPUT_DIR}/input_inpaint.png`,
        Buffer.from("mock-png-data"),
      );
      expect(writeFile).toHaveBeenCalledWith(
        `${FAKE_OUTPUT_DIR}/mask_inpaint.png`,
        Buffer.from("mock-png-data"),
      );
    });

    it("does not pass any options argument (only 3 args)", async () => {
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);

      const args = vi.mocked(runPythonWithProgress).mock.calls[0][1];
      expect(args).toHaveLength(3);
    });
  });

  describe("response parsing", () => {
    it("returns output buffer on success", async () => {
      const inpaintedBuf = Buffer.from("inpainted-result");
      vi.mocked(readFile).mockResolvedValueOnce(inpaintedBuf);

      const result = await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);
      expect(result).toBe(inpaintedBuf);
    });

    it("reads from the correct output path", async () => {
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);

      expect(readFile).toHaveBeenCalledWith(`${FAKE_OUTPUT_DIR}/output_inpaint.png`);
    });
  });

  describe("error handling", () => {
    it("throws with custom error from Python", async () => {
      vi.mocked(parseStdoutJson).mockReturnValue({
        success: false,
        error: "Mask dimensions do not match input",
      });

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "Mask dimensions do not match input",
      );
    });

    it("throws fallback error when success: false without error string", async () => {
      vi.mocked(parseStdoutJson).mockReturnValue({ success: false });

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "Inpainting failed",
      );
    });

    it("propagates bridge timeout", async () => {
      vi.mocked(runPythonWithProgress).mockRejectedValue(new Error("Python script timed out"));

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow("timed out");
    });

    it("propagates bridge OOM", async () => {
      vi.mocked(runPythonWithProgress).mockRejectedValue(
        new Error("Process killed (out of memory)"),
      );

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "out of memory",
      );
    });

    it("propagates parseStdoutJson errors", async () => {
      vi.mocked(parseStdoutJson).mockImplementation(() => {
        throw new Error("No JSON response from Python script");
      });

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "No JSON response from Python script",
      );
    });

    it("propagates sharp conversion errors on input", async () => {
      let callCount = 0;
      vi.mocked(sharp).mockImplementation(() => {
        callCount++;
        // Calls 1 and 2 read dimensions; call 3 converts the input.
        if (callCount === 3) {
          return {
            metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
            png: vi.fn().mockReturnThis(),
            toBuffer: vi.fn().mockRejectedValue(new Error("Corrupt input image")),
          } as unknown as ReturnType<typeof sharp>;
        }
        return {
          metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
          png: vi.fn().mockReturnThis(),
          toBuffer: vi.fn().mockResolvedValue(Buffer.from("mock-png-data")),
        } as unknown as ReturnType<typeof sharp>;
      });

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "Corrupt input image",
      );
    });
  });

  describe("onProgress forwarding", () => {
    it("passes onProgress to bridge", async () => {
      const onProgress = vi.fn();
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR, onProgress);

      expect(runPythonWithProgress).toHaveBeenCalledWith(
        "inpaint.py",
        expect.any(Array),
        expect.objectContaining({ onProgress }),
      );
    });

    it("omits onProgress when not provided", async () => {
      await inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR);

      const options = bridgeOptions();
      expect(options.onProgress).toBeUndefined();
    });
  });

  describe("sharp conversion errors", () => {
    it("propagates sharp error on mask conversion", async () => {
      let callCount = 0;
      vi.mocked(sharp).mockImplementation(() => {
        callCount++;
        // Calls 1 and 2 read dimensions; call 4 converts the mask.
        if (callCount === 4) {
          return {
            metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
            png: vi.fn().mockReturnThis(),
            toBuffer: vi.fn().mockRejectedValue(new Error("Corrupt mask")),
          } as unknown as ReturnType<typeof sharp>;
        }
        return {
          metadata: vi.fn().mockResolvedValue({ width: 100, height: 100 }),
          png: vi.fn().mockReturnThis(),
          toBuffer: vi.fn().mockResolvedValue(Buffer.from("mock-png-data")),
        } as unknown as ReturnType<typeof sharp>;
      });

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow("Corrupt mask");
    });
  });

  describe("edge cases", () => {
    it("propagates segfault from bridge", async () => {
      vi.mocked(runPythonWithProgress).mockRejectedValue(
        new Error("Process crashed (segmentation fault)"),
      );

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "segmentation fault",
      );
    });

    it("propagates readFile error after successful Python run", async () => {
      vi.mocked(readFile).mockRejectedValueOnce(new Error("ENOENT: output missing"));

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow(
        "output missing",
      );
    });

    it("propagates writeFile error when writing input", async () => {
      vi.mocked(writeFile).mockRejectedValueOnce(new Error("ENOSPC: disk full"));

      await expect(inpaint(FAKE_INPUT, FAKE_MASK, FAKE_OUTPUT_DIR)).rejects.toThrow("disk full");
    });
  });
});
