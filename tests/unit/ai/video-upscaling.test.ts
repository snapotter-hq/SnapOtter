/**
 * #1097: the Node side of Upscale Video. The sidecar call covers a whole clip,
 * so its timeout scales with the frame count, a missing GPU comes back as an
 * input error the route can show, and the call never goes to a remote AI
 * worker (the wire format carries single files, not a directory of frames).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isToolInputError } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../packages/ai/src/bridge.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../packages/ai/src/bridge.js")>()),
  runPythonWithProgress: vi.fn(),
  parseStdoutJson: vi.fn(),
}));

import { parseStdoutJson, runPythonWithProgress } from "../../../packages/ai/src/bridge.js";
import { upscaleFrames, upscaleFramesTimeoutMs } from "../../../packages/ai/src/video-upscaling.js";

beforeEach(() => {
  vi.mocked(runPythonWithProgress).mockReset();
  vi.mocked(parseStdoutJson).mockReset();
  vi.mocked(runPythonWithProgress).mockResolvedValue({ stdout: "{}", stderr: "" });
});

describe("upscaleFramesTimeoutMs", () => {
  it("scales with the frame count between a 5 minute floor and the 2 hour job ceiling", () => {
    expect(upscaleFramesTimeoutMs(1)).toBe(300_000);
    expect(upscaleFramesTimeoutMs(0)).toBe(300_000);
    expect(upscaleFramesTimeoutMs(900)).toBe(3_600_000);
    expect(upscaleFramesTimeoutMs(100_000)).toBe(7_200_000);
  });
});

describe("upscaleFrames", () => {
  it("runs one sidecar call for the whole clip with the scale and a frame-sized timeout", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: true,
      frames: 900,
      width: 3840,
      height: 2160,
    });
    const onProgress = vi.fn();
    const signal = new AbortController().signal;

    const result = await upscaleFrames(
      "/s/in",
      "/s/out",
      { scale: 4, frames: 900, signal },
      onProgress,
    );

    expect(result).toEqual({ frames: 900, width: 3840, height: 2160 });
    expect(runPythonWithProgress).toHaveBeenCalledTimes(1);
    const [script, args, options] = vi.mocked(runPythonWithProgress).mock.calls[0];
    expect(script).toBe("upscale_video.py");
    expect(args.slice(0, 2)).toEqual(["/s/in", "/s/out"]);
    expect(JSON.parse(args[2])).toEqual({ scale: 4 });
    expect(options).toMatchObject({ onProgress, signal, timeout: 3_600_000 });
  });

  it("turns the sidecar's no-GPU refusal into an input error", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: false,
      error: "Video upscaling needs a GPU and none is available to the AI sidecar.",
      gpuRequired: true,
    });
    const err = await upscaleFrames("/s/in", "/s/out", { scale: 2, frames: 10 }).catch((e) => e);
    expect(isToolInputError(err)).toBe(true);
    expect(err.message).toMatch(/needs a GPU/);
  });

  it("keys the GPU refusal off the sidecar's gpuRequired flag, not its wording", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: false,
      error: "Pick a host with CUDA before upscaling video.",
      gpuRequired: true,
    });
    const flagged = await upscaleFrames("/s/in", "/s/out", { scale: 2, frames: 10 }).catch(
      (e) => e,
    );
    expect(isToolInputError(flagged)).toBe(true);

    vi.mocked(parseStdoutJson).mockReturnValue({
      success: false,
      error: "Video upscaling needs a GPU in a message that is not the refusal.",
    });
    const unflagged = await upscaleFrames("/s/in", "/s/out", { scale: 2, frames: 10 }).catch(
      (e) => e,
    );
    expect(isToolInputError(unflagged)).toBe(false);
  });

  it("surfaces any other sidecar failure as a sidecar error", async () => {
    vi.mocked(parseStdoutJson).mockReturnValue({
      success: false,
      error: "Real-ESRGAN ran out of memory",
    });
    const err = await upscaleFrames("/s/in", "/s/out", { scale: 2, frames: 10 }).catch((e) => e);
    expect(isToolInputError(err)).toBe(false);
    expect(String(err.message)).toMatch(/out of memory/);
  });
});

describe("remote AI worker routing", () => {
  let dir: string;
  let server: Server;
  let hits: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "video-upscale-remote-"));
    mkdirSync(join(dir, "ai"), { recursive: true });
    hits = 0;
    server = createServer((_req, res) => {
      hits++;
      res.statusCode = 500;
      res.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    vi.stubEnv("DATA_DIR", dir);
    vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
  });

  afterEach(async () => {
    const bridge = await vi.importActual<typeof import("../../../packages/ai/src/bridge.js")>(
      "../../../packages/ai/src/bridge.js",
    );
    bridge.shutdownDispatcher();
    bridge.resetRemoteAiStateForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps upscale_video on this host while a single-image script is offered to the worker", async () => {
    const bridge = await vi.importActual<typeof import("../../../packages/ai/src/bridge.js")>(
      "../../../packages/ai/src/bridge.js",
    );
    const input = join(dir, "in.png");
    writeFileSync(input, Buffer.from("png"));

    // No bundle is installed here, so a local run stops at the feature gate
    // without starting Python; a remote run would reach the worker.
    await expect(
      bridge.runPythonWithProgress("upscale_video.py", [dir, join(dir, "out"), "{}"], {
        timeout: 5_000,
      }),
    ).rejects.toThrow();
    expect(hits).toBe(0);

    await expect(
      bridge.runPythonWithProgress("upscale.py", [input, join(dir, "o.png"), "{}"], {
        timeout: 5_000,
      }),
    ).rejects.toThrow();
    expect(hits).toBeGreaterThan(0);
  });
});

describe("probeLocalGpu", () => {
  it("waits for the sidecar's own probe before answering, then answers from it", async () => {
    const bridge = await vi.importActual<typeof import("../../../packages/ai/src/bridge.js")>(
      "../../../packages/ai/src/bridge.js",
    );
    const dispatcher = new bridge.PythonDispatcher({ profile: "ai" });
    const state = dispatcher as unknown as {
      gpuProbed: boolean;
      gpuAvail: boolean;
      gpuFrameworks: Record<string, boolean>;
      waitForReady: () => Promise<unknown>;
    };
    const wait = vi.spyOn(state, "waitForReady").mockImplementation(async () => {
      // A device node was present, but CUDA is not usable for torch.
      state.gpuProbed = true;
      state.gpuAvail = true;
      state.gpuFrameworks = { torch: false };
    });

    expect(await dispatcher.probeLocalGpu("torch")).toBe(false);
    expect(wait).toHaveBeenCalledTimes(1);

    // Already probed: no second start.
    expect(await dispatcher.probeLocalGpu("torch")).toBe(false);
    expect(wait).toHaveBeenCalledTimes(1);
  });
});
