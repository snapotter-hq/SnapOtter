import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { dirname, resolve } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));

vi.mock("sharp", () => ({
  default: vi.fn(),
}));

function createMockProcess(): {
  process: ChildProcess;
  stdin: Writable;
  stdout: EventEmitter;
  stderr: EventEmitter;
  emitEvent: (event: string, ...args: unknown[]) => void;
} {
  const stdin = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const proc = new EventEmitter() as unknown as ChildProcess;
  Object.assign(proc, {
    stdin,
    stdout,
    stderr,
    pid: 12345,
    killed: false,
    kill: vi.fn(() => {
      (proc as { killed: boolean }).killed = true;
      return true;
    }),
  });
  return {
    process: proc,
    stdin,
    stdout,
    stderr,
    emitEvent: (event: string, ...args: unknown[]) => proc.emit(event, ...args),
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.mocked(spawn).mockReset();
});

afterEach(async () => {
  const mod = await import("../../../packages/ai/src/bridge.js");
  mod.shutdownDispatcher();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("bridge AI GPU runtime status", () => {
  it("records the sidecar's actual execution device and fallback state", async () => {
    const mock = createMockProcess();
    vi.mocked(spawn).mockReturnValue(mock.process);
    const bridge = await import("../../../packages/ai/src/bridge.js");

    const ready = bridge.initDispatcher();
    mock.stderr.emit("data", Buffer.from('{"ready":true,"gpu":true}\n'));
    await ready;

    mock.stderr.emit(
      "data",
      Buffer.from('{"runtime":{"device":"cpu","gpuExpected":true,"gpuFallback":true}}\n'),
    );

    expect(bridge.getDispatcherStatus()).toMatchObject({
      device: "cpu",
      gpuExpected: true,
      gpuFallback: true,
    });

    mock.stderr.emit("data", Buffer.from('{"runtime":{"device":"cuda"}}\n'));
    expect(bridge.getDispatcherStatus()).toMatchObject({
      device: "cuda",
      gpuFallback: false,
    });

    bridge.shutdownDispatcher();
    expect(bridge.getDispatcherStatus()).toMatchObject({
      device: null,
      gpuExpected: false,
      gpuFallback: false,
    });
  });

  it("ignores malformed runtime events instead of corrupting the status", async () => {
    const mock = createMockProcess();
    vi.mocked(spawn).mockReturnValue(mock.process);
    const bridge = await import("../../../packages/ai/src/bridge.js");

    const ready = bridge.initDispatcher();
    mock.stderr.emit("data", Buffer.from('{"ready":true,"gpu":true}\n'));
    await ready;

    mock.stderr.emit(
      "data",
      Buffer.from('{"runtime":{"device":"tpu","gpuExpected":"yes","gpuFallback":1}}\n'),
    );

    expect(bridge.getDispatcherStatus()).toMatchObject({
      device: null,
      gpuExpected: false,
      gpuFallback: false,
    });
  });

  it("maps the sidecar's GPU_REQUIRED refusal to a coded 503 SafeError", async () => {
    const bridge = await import("../../../packages/ai/src/bridge.js");
    const err = bridge.toSidecarError(
      "GPU_REQUIRED: GPU acceleration is required (AI_REQUIRE_GPU=1), but CUDA is not available.",
      "Background removal failed",
    );
    expect(err).toMatchObject({
      name: "SafeError",
      kind: "operational",
      code: "GPU_REQUIRED",
      statusCode: 503,
    });
    expect(err.message).toMatch(/AI_REQUIRE_GPU/);
    expect(err.message).toMatch(/CUDA/);
  });

  it("forwards and canonicalizes AI_REQUIRE_GPU to the Python sidecar", async () => {
    const bridge = await import("../../../packages/ai/src/bridge.js");

    vi.stubEnv("AI_REQUIRE_GPU", "true");
    expect(bridge.buildMinimalEnv().AI_REQUIRE_GPU).toBe("1");

    vi.stubEnv("AI_REQUIRE_GPU", "0");
    expect(bridge.buildMinimalEnv().AI_REQUIRE_GPU).toBe("0");

    vi.stubEnv("AI_REQUIRE_GPU", "");
    expect(bridge.buildMinimalEnv().AI_REQUIRE_GPU).toBe("0");
  });
});

describe.skipIf(!hasPython)("gpu fallback runtime state in Python", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const pyDir = resolve(here, "../../../packages/ai/python");

  it("emits one warning and a runtime event on CPU fallback, and fails in strict mode", () => {
    const res = spawnSync(
      pythonBin as string,
      [
        "-c",
        `
import io, json, os, sys

sys.path.insert(0, ${JSON.stringify(pyDir)})
import gpu

os.environ.pop("SNAPOTTER_GPU", None)
os.environ.pop("CUDA_VISIBLE_DEVICES", None)
os.environ.pop("AI_REQUIRE_GPU", None)
gpu.gpu_disabled_by_env = lambda: False
gpu.gpu_available = lambda: True
gpu._nvidia_device_visible = lambda: True
gpu.reset_runtime_state()

buf = io.StringIO()
saved = sys.stderr
sys.stderr = buf
try:
    gpu.record_execution_device("cpu")
    gpu.record_execution_device("cpu")
finally:
    sys.stderr = saved
lines = [json.loads(line) for line in buf.getvalue().splitlines() if line.startswith("{")]
assert {k for event in lines for k in event} == {"runtime", "warning"}, lines
assert sum("runtime" in event for event in lines) == 1, lines
assert sum("warning" in event for event in lines) == 1, lines
runtime = next(event["runtime"] for event in lines if "runtime" in event)
assert runtime == {"device": "cpu", "gpuExpected": True, "gpuFallback": True}, runtime

os.environ["AI_REQUIRE_GPU"] = "1"
gpu.reset_runtime_state()
buf = io.StringIO()
saved = sys.stderr
sys.stderr = buf
try:
    try:
        gpu.record_execution_device("cpu")
    except gpu.GpuRequiredError as exc:
        assert str(exc).startswith("GPU_REQUIRED:"), str(exc)
    else:
        raise AssertionError("strict GPU mode accepted CPU execution")
finally:
    sys.stderr = saved

print("GPU_FALLBACK_RUNTIME_OK")
`,
      ],
      { encoding: "utf8", timeout: 15_000 },
    );
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("GPU_FALLBACK_RUNTIME_OK");
  });
});
