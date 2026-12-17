import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../packages/ai/src/bridge.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../packages/ai/src/bridge.js")>()),
  runPythonWithProgress: vi.fn(),
  parseStdoutJson: vi.fn(),
}));

import { parseStdoutJson, runPythonWithProgress } from "../../../packages/ai/src/bridge.js";
import { LOCAL_ONLY_AI_SCRIPTS } from "../../../packages/ai/src/remote-client.js";
import { separateStems } from "../../../packages/ai/src/stem-separation.js";

const FOUR_STEMS = ["drums", "bass", "other", "vocals"].map((name) => ({
  name,
  path: `/scratch/stems/${name}.f32le`,
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(runPythonWithProgress).mockResolvedValue({ stdout: "{}", stderr: "" });
  vi.mocked(parseStdoutJson).mockReturnValue({ success: true, stems: FOUR_STEMS });
});

describe("separateStems", () => {
  it("runs stem_separation.py with the raw mix path and the serialized options", async () => {
    await separateStems("/scratch/mix.f32le", "/scratch/stems", {
      model: "htdemucs_ft",
      mode: "four-stem",
      toolId: "stem-separation",
    });

    expect(runPythonWithProgress).toHaveBeenCalledWith(
      "stem_separation.py",
      [
        "/scratch/mix.f32le",
        JSON.stringify({ model: "htdemucs_ft", mode: "four-stem", outputDir: "/scratch/stems" }),
      ],
      expect.objectContaining({ toolId: "stem-separation", timeout: 60 * 60_000 }),
    );
  });

  it("returns the stems the sidecar wrote, in order", async () => {
    const result = await separateStems("/scratch/mix.f32le", "/scratch/stems", {
      model: "htdemucs",
      mode: "four-stem",
    });

    expect(result.stems).toEqual(FOUR_STEMS);
    expect(result.model).toBe("htdemucs");
    expect(result.mode).toBe("four-stem");
  });

  it("forwards the abort signal and the progress callback", async () => {
    const controller = new AbortController();
    const onProgress = vi.fn();

    await separateStems(
      "/scratch/mix.f32le",
      "/scratch/stems",
      { model: "htdemucs", mode: "two-stem", signal: controller.signal },
      onProgress,
    );

    expect(runPythonWithProgress).toHaveBeenCalledWith(
      "stem_separation.py",
      expect.any(Array),
      expect.objectContaining({ signal: controller.signal, onProgress }),
    );
  });

  it("throws the sidecar's message when separation fails", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: false,
      error: "The htdemucs model is missing at /opt/models/demucs-htdemucs.",
    });

    await expect(
      separateStems("/scratch/mix.f32le", "/scratch/stems", {
        model: "htdemucs",
        mode: "two-stem",
      }),
    ).rejects.toThrow(/htdemucs model is missing/);
  });

  it("throws when the sidecar reports success without any stems", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({ success: true, stems: [] });

    await expect(
      separateStems("/scratch/mix.f32le", "/scratch/stems", {
        model: "htdemucs",
        mode: "two-stem",
      }),
    ).rejects.toThrow(/no stems/);
  });

  it("drops malformed stem rows instead of passing them on", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: true,
      stems: [{ name: "vocals", path: "/scratch/stems/vocals.f32le" }, { name: 3 }, null],
    });

    const result = await separateStems("/scratch/mix.f32le", "/scratch/stems", {
      model: "htdemucs",
      mode: "two-stem",
    });

    expect(result.stems).toEqual([{ name: "vocals", path: "/scratch/stems/vocals.f32le" }]);
  });
});

describe("remote offload", () => {
  // The remote wire carries one output file per run; stem separation writes several.
  it("keeps stem_separation on the local sidecar", () => {
    expect(LOCAL_ONLY_AI_SCRIPTS.has("stem_separation")).toBe(true);
  });

  it("makes the bridge skip remote offload for those scripts", () => {
    const bridge = readFileSync(
      new URL("../../../packages/ai/src/bridge.ts", import.meta.url),
      "utf8",
    );
    expect(bridge).toMatch(
      /isRemoteAiConfigured\(\)\s*&&\s*!LOCAL_ONLY_AI_SCRIPTS\.has\(scriptName\.replace\(\/\\\.py\$\/, ""\)\)/,
    );
  });
});
