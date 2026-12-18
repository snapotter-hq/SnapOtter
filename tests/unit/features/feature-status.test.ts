import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const ocrRuntime = vi.hoisted(() => ({
  getCapability: vi.fn(),
  getEffectiveMemory: vi.fn(),
  hasDescriptor: vi.fn(),
  loadTrustKeys: vi.fn(),
  selectTarget: vi.fn(),
}));

const fsFaults = vi.hoisted(() => ({
  denyOwnerOnlyMutationPath: null as string | null,
  denyRecursiveRemovePath: null as string | null,
  denyRecursiveRemoveCode: "EPERM",
  denyReaddirPath: null as string | null,
  denyReaddirCode: "EPERM",
  denyUnlinkPath: null as string | null,
  denyUnlinkCode: "EPERM",
  onRenameDestMatch: null as {
    match: string;
    callback: (src: string, dest: string) => void;
  } | null,
  existsSequencePath: null as string | null,
  existsSequence: [] as boolean[],
  forceNonDocker: false,
  // Override existsSync for the two image-only reseed inputs. null = real fs.
  bakedBaseVenv: null as boolean | null,
  reseedScript: null as boolean | null,
  closeSyncErrorOnNextOpenPathMatch: null as {
    match: string;
    code: string;
    targetFd: number | null;
    closeCalls: number;
  } | null,
  fstatSyncErrorOnTargetFd: null as {
    match: string;
    code: string;
    targetFd: number | null;
    fstatCalls: number;
    closeCalls: number;
  } | null,
  fsyncSyncErrorCode: null as string | null,
}));

const childProcessFaults = vi.hoisted(() => ({
  nextKernelLockFailure: null as string | null,
  nextPipInstallTimeout: false,
  reseedOutcomes: [] as Array<"fail" | "success">,
  reseedCalls: [] as Array<{ stdio: unknown }>,
}));

const RESEED_SCRIPT = "/usr/local/bin/reseed-ai-venv.sh";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    execFileSync: (...args: Parameters<typeof actual.execFileSync>) => {
      if (args[0] === RESEED_SCRIPT) {
        childProcessFaults.reseedCalls.push({
          stdio: (args[1] as { stdio?: unknown } | undefined)?.stdio,
        });
        const outcome = childProcessFaults.reseedOutcomes.shift();
        if (outcome === "fail") throw new Error("simulated reseed failure");
        if (outcome === "success") return Buffer.alloc(0);
      }
      return actual.execFileSync(...args);
    },
    spawnSync: (...args: Parameters<typeof actual.spawnSync>) => {
      if (childProcessFaults.nextKernelLockFailure !== null) {
        const detail = childProcessFaults.nextKernelLockFailure;
        childProcessFaults.nextKernelLockFailure = null;
        return {
          error: undefined,
          output: [null, Buffer.alloc(0), Buffer.from(detail)],
          pid: 42,
          signal: null,
          status: 1,
          stderr: Buffer.from(detail),
          stdout: Buffer.alloc(0),
        };
      }
      if (
        childProcessFaults.nextPipInstallTimeout &&
        Array.isArray(args[1]) &&
        args[1].includes("pip") &&
        args[1].includes("install")
      ) {
        childProcessFaults.nextPipInstallTimeout = false;
        const timeoutErr = Object.assign(new Error("spawnSync pip ETIMEDOUT"), {
          code: "ETIMEDOUT",
        });
        return {
          error: timeoutErr,
          output: [null, "", ""],
          pid: 43,
          signal: "SIGTERM",
          status: null,
          stderr: "",
          stdout: "",
        };
      }
      return actual.spawnSync(...args);
    },
  };
});

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const permissionError = (code = "EPERM") =>
    Object.assign(new Error(`operation not permitted for non-owner (${code})`), { code });
  return {
    ...actual,
    existsSync: (...args: Parameters<typeof actual.existsSync>) => {
      if (args[0] === fsFaults.existsSequencePath && fsFaults.existsSequence.length > 0) {
        return fsFaults.existsSequence.shift() ?? false;
      }
      if (args[0] === "/.dockerenv" && fsFaults.forceNonDocker) return false;
      if (args[0] === "/opt/venv" && fsFaults.bakedBaseVenv !== null) {
        return fsFaults.bakedBaseVenv;
      }
      if (args[0] === RESEED_SCRIPT && fsFaults.reseedScript !== null) {
        return fsFaults.reseedScript;
      }
      return actual.existsSync(...args);
    },
    fchmodSync: (...args: Parameters<typeof actual.fchmodSync>) => {
      if (fsFaults.denyOwnerOnlyMutationPath !== null) {
        try {
          const fdInfo = actual.fstatSync(args[0]);
          const pathInfo = actual.statSync(fsFaults.denyOwnerOnlyMutationPath);
          if (fdInfo.dev === pathInfo.dev && fdInfo.ino === pathInfo.ino) throw permissionError();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EPERM") throw error;
        }
      }
      return actual.fchmodSync(...args);
    },
    futimesSync: (...args: Parameters<typeof actual.futimesSync>) => {
      return actual.futimesSync(...args);
    },
    rmSync: (...args: Parameters<typeof actual.rmSync>) => {
      if (args[0] === fsFaults.denyRecursiveRemovePath) {
        throw permissionError(fsFaults.denyRecursiveRemoveCode);
      }
      return actual.rmSync(...args);
    },
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      if (
        fsFaults.onRenameDestMatch &&
        String(args[1]).includes(fsFaults.onRenameDestMatch.match)
      ) {
        fsFaults.onRenameDestMatch.callback(String(args[0]), String(args[1]));
      }
      return actual.renameSync(...args);
    },
    unlinkSync: (...args: Parameters<typeof actual.unlinkSync>) => {
      if (args[0] === fsFaults.denyUnlinkPath) throw permissionError(fsFaults.denyUnlinkCode);
      return actual.unlinkSync(...args);
    },
    readdirSync: ((...args: Parameters<typeof actual.readdirSync>) => {
      if (args[0] === fsFaults.denyReaddirPath) throw permissionError(fsFaults.denyReaddirCode);
      return actual.readdirSync(...args);
    }) as typeof actual.readdirSync,
    openSync: (...args: Parameters<typeof actual.openSync>) => {
      const fd = actual.openSync(...args);
      if (
        fsFaults.closeSyncErrorOnNextOpenPathMatch &&
        fsFaults.closeSyncErrorOnNextOpenPathMatch.targetFd === null &&
        String(args[0]).includes(fsFaults.closeSyncErrorOnNextOpenPathMatch.match)
      ) {
        fsFaults.closeSyncErrorOnNextOpenPathMatch.targetFd = fd;
      }
      if (
        fsFaults.fstatSyncErrorOnTargetFd &&
        fsFaults.fstatSyncErrorOnTargetFd.targetFd === null &&
        String(args[0]).includes(fsFaults.fstatSyncErrorOnTargetFd.match)
      ) {
        fsFaults.fstatSyncErrorOnTargetFd.targetFd = fd;
      }
      return fd;
    },
    fstatSync: ((...args: Parameters<typeof actual.fstatSync>) => {
      const fault = fsFaults.fstatSyncErrorOnTargetFd;
      if (fault && args[0] === fault.targetFd) {
        fault.fstatCalls += 1;
        throw Object.assign(new Error(`${fault.code}: fstatSync failed`), {
          code: fault.code,
        });
      }
      return actual.fstatSync(...args);
    }) as typeof actual.fstatSync,
    fsyncSync: (...args: Parameters<typeof actual.fsyncSync>) => {
      if (fsFaults.fsyncSyncErrorCode !== null) {
        const code = fsFaults.fsyncSyncErrorCode;
        fsFaults.fsyncSyncErrorCode = null;
        throw Object.assign(new Error(`${code}: fsyncSync failed`), { code });
      }
      return actual.fsyncSync(...args);
    },
    closeSync: (...args: Parameters<typeof actual.closeSync>) => {
      if (
        fsFaults.fstatSyncErrorOnTargetFd &&
        args[0] === fsFaults.fstatSyncErrorOnTargetFd.targetFd
      ) {
        fsFaults.fstatSyncErrorOnTargetFd.closeCalls += 1;
      }
      const fault = fsFaults.closeSyncErrorOnNextOpenPathMatch;
      if (fault && args[0] === fault.targetFd) {
        fault.closeCalls += 1;
        if (fault.closeCalls === 1) {
          actual.closeSync(...args);
        }
        throw Object.assign(new Error(`${fault.code}: closeSync failed`), {
          code: fault.code,
        });
      }
      return actual.closeSync(...args);
    },
  };
});

vi.mock("@snapotter/ai", () => ({
  acquireVenvLock: async () => () => {},
  buildInstallerEnv: (extra: Record<string, string> = {}) => ({
    PATH: process.env.PATH ?? "",
    ...extra,
  }),
  buildOfflineInstallerEnv: (extra: Record<string, string> = {}) => ({
    PATH: process.env.PATH ?? "",
    ...extra,
  }),
  getOcrRuntimeEffectiveMemoryBytes: ocrRuntime.getEffectiveMemory,
  getOcrRuntimeCapability: ocrRuntime.getCapability,
  hasActiveOcrRuntimeDescriptor: ocrRuntime.hasDescriptor,
  loadOcrRuntimeTrustKeys: ocrRuntime.loadTrustKeys,
  selectOcrRuntimeTarget: ocrRuntime.selectTarget,
  resolveAiVenvPath: () => process.env.PYTHON_VENV_PATH || "/opt/venv",
}));

let mod: typeof import("../../../apps/api/src/lib/feature-status.js");
let tempDir: string;
let aiDir: string;
let modelsDir: string;
let installedPath: string;
let lockPath: string;
let kernelLockPath: string;
let mutationEpochPath: string;
let logger: typeof import("../../../apps/api/src/lib/logger.js").logger;

beforeEach(async () => {
  vi.resetModules();
  fsFaults.denyOwnerOnlyMutationPath = null;
  fsFaults.denyRecursiveRemovePath = null;
  fsFaults.denyRecursiveRemoveCode = "EPERM";
  fsFaults.denyReaddirPath = null;
  fsFaults.denyReaddirCode = "EPERM";
  fsFaults.denyUnlinkPath = null;
  fsFaults.denyUnlinkCode = "EPERM";
  fsFaults.onRenameDestMatch = null;
  fsFaults.existsSequencePath = null;
  fsFaults.existsSequence.length = 0;
  fsFaults.forceNonDocker = false;
  fsFaults.bakedBaseVenv = null;
  fsFaults.reseedScript = null;
  fsFaults.closeSyncErrorOnNextOpenPathMatch = null;
  fsFaults.fstatSyncErrorOnTargetFd = null;
  fsFaults.fsyncSyncErrorCode = null;
  childProcessFaults.nextKernelLockFailure = null;
  childProcessFaults.nextPipInstallTimeout = false;
  childProcessFaults.reseedOutcomes.length = 0;
  childProcessFaults.reseedCalls.length = 0;
  ocrRuntime.getCapability.mockReset();
  ocrRuntime.getEffectiveMemory.mockReset();
  ocrRuntime.hasDescriptor.mockReset();
  ocrRuntime.loadTrustKeys.mockReset();
  ocrRuntime.selectTarget.mockReset();
  ocrRuntime.getCapability.mockReturnValue({
    available: false,
    status: "missing",
    reason: "descriptor-missing",
    qualities: [],
    providers: [],
  });
  ocrRuntime.selectTarget.mockReturnValue(
    process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312",
  );
  ocrRuntime.getEffectiveMemory.mockReturnValue(8 * 1024 ** 3);
  ocrRuntime.hasDescriptor.mockReturnValue(false);
  ocrRuntime.loadTrustKeys.mockReturnValue([
    { keyId: "test-key", algorithm: "ed25519", publicKey: "test-public-key" },
  ]);
  tempDir = mkdtempSync(join(tmpdir(), "snapotter-test-"));
  aiDir = join(tempDir, "ai");
  modelsDir = join(aiDir, "models");
  installedPath = join(aiDir, "installed.json");
  lockPath = join(aiDir, "install.lock");
  kernelLockPath = join(aiDir, "install.flock");
  mutationEpochPath = join(aiDir, "install-mutation.epoch");
  mkdirSync(modelsDir, { recursive: true });

  process.env.DATA_DIR = tempDir;
  // The shared venv is resolveAiVenvPath(); pin it under the temp dir so these
  // tests keep their own venv instead of whatever the host has.
  process.env.PYTHON_VENV_PATH = join(aiDir, "venv");
  process.env.FEATURE_MANIFEST_PATH = join(tempDir, "feature-manifest.json");

  mod = await import("../../../apps/api/src/lib/feature-status.js");
  logger = (await import("../../../apps/api/src/lib/logger.js")).logger;
});

afterEach(() => {
  mod.stopInterruptedInstallRecovery?.();
  mod.releaseInstallLock();
  delete process.env.DATA_DIR;
  delete process.env.AI_DATA_DIR;
  delete process.env.FEATURE_MANIFEST_PATH;
  delete process.env.PYTHON_VENV_PATH;
  rmSync(tempDir, { recursive: true, force: true });
});

/** The official image: a baked base venv plus the script that copies it. */
function markOfficialImage() {
  fsFaults.bakedBaseVenv = true;
  fsFaults.reseedScript = true;
}

/** Nothing to reseed from, whatever happens to sit at /opt on the runner. */
function markNoReseedAvailable() {
  fsFaults.bakedBaseVenv = false;
  fsFaults.reseedScript = false;
}

function writeTestManifest(
  bundles: Record<
    string,
    {
      models: Array<{ id: string; path?: string; minSize?: number }>;
      pendingPublication?: boolean;
    }
  >,
) {
  const manifestPath = process.env.FEATURE_MANIFEST_PATH ?? "";
  writeFileSync(manifestPath, JSON.stringify({ bundles }));
}

function acquireKernelFlock(fd: number): void {
  const result = existsSync("/usr/bin/flock")
    ? spawnSync("/usr/bin/flock", ["--nonblock", "3"], {
        stdio: ["ignore", "ignore", "pipe", fd],
      })
    : spawnSync(
        "/usr/bin/python3",
        ["-c", "import fcntl; fcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)"],
        { stdio: ["ignore", "ignore", "pipe", fd] },
      );
  expect(result.status, result.stderr?.toString()).toBe(0);
}

describe("installed.json management", () => {
  it("reads missing file as empty {bundles: {}}", () => {
    const result = mod.isFeatureInstalled("background-removal");
    expect(result).toBe(false);
  });

  it("reads valid JSON correctly", () => {
    writeFileSync(
      installedPath,
      JSON.stringify({
        bundles: {
          "background-removal": {
            version: "1.0.0",
            installedAt: "2026-01-01T00:00:00.000Z",
            models: ["u2net.onnx"],
          },
        },
      }),
    );
    mod.invalidateCache();
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
  });

  it("reads corrupt JSON as empty (graceful degradation)", () => {
    writeFileSync(installedPath, "{{{{not valid json!!!!}}}}");
    mod.invalidateCache();
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
  });

  it("writes atomically (.tmp does not persist after write)", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    expect(existsSync(installedPath)).toBe(true);
    expect(existsSync(`${installedPath}.tmp`)).toBe(false);
  });

  it("markInstalled records bundleId, version, installedAt, and models", () => {
    mod.markInstalled("face-detection", "2.1.0", ["face_model.tflite"]);
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    const entry = data.bundles["face-detection"];
    expect(entry).toBeDefined();
    expect(entry.version).toBe("2.1.0");
    expect(entry.models).toEqual(["face_model.tflite"]);
    expect(new Date(entry.installedAt).toISOString()).toBe(entry.installedAt);
  });

  it("markUninstalled removes bundle entry, preserves others", () => {
    mod.markInstalled("face-detection", "1.0.0", []);
    mod.markInstalled("ocr", "1.0.0", []);
    mod.markUninstalled("face-detection");
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(data.bundles["face-detection"]).toBeUndefined();
    expect(data.bundles.ocr).toBeDefined();
  });

  it("multiple bundles can coexist in installed.json", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    mod.markInstalled("face-detection", "2.0.0", ["face.tflite"]);
    mod.markInstalled("ocr", "3.0.0", ["ppocr.onnx"]);
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(Object.keys(data.bundles)).toHaveLength(3);
  });

  it("round-trip: install 3 bundles, uninstall all, verify empty", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    mod.markInstalled("face-detection", "1.0.0", []);
    mod.markInstalled("ocr", "1.0.0", []);
    mod.markUninstalled("background-removal");
    mod.markUninstalled("face-detection");
    mod.markUninstalled("ocr");
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(Object.keys(data.bundles)).toHaveLength(0);
  });

  it("markInstalled with same bundleId overwrites (version update)", () => {
    mod.markInstalled("ocr", "1.0.0", ["old.onnx"]);
    mod.markInstalled("ocr", "2.0.0", ["new.onnx"]);
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(data.bundles.ocr.version).toBe("2.0.0");
    expect(data.bundles.ocr.models).toEqual(["new.onnx"]);
  });

  function failNextLedgerRename(): void {
    fsFaults.onRenameDestMatch = {
      match: installedPath,
      callback: () => {
        fsFaults.onRenameDestMatch = null;
        throw Object.assign(new Error("EROFS: read-only file system"), { code: "EROFS" });
      },
    };
  }

  it("markInstalled leaves the cached ledger matching disk when the write fails", () => {
    failNextLedgerRename();
    expect(() => mod.markInstalled("face-detection", "1.0.0", [])).toThrow(/EROFS/);
    expect(mod.isFeatureInstalled("face-detection")).toBe(false);
    expect(existsSync(installedPath)).toBe(false);
  });

  it("markUninstalled leaves the cached ledger matching disk when the write fails", () => {
    mod.markInstalled("face-detection", "1.0.0", []);
    failNextLedgerRename();
    expect(() => mod.markUninstalled("face-detection")).toThrow(/EROFS/);
    expect(mod.isFeatureInstalled("face-detection")).toBe(true);
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(data.bundles["face-detection"]).toBeDefined();
  });

  it("a read during the ledger write sees the last written state", () => {
    let seenDuringWrite: boolean | null = null;
    fsFaults.onRenameDestMatch = {
      match: installedPath,
      callback: () => {
        fsFaults.onRenameDestMatch = null;
        seenDuringWrite = mod.isFeatureInstalled("face-detection");
      },
    };
    mod.markInstalled("face-detection", "1.0.0", []);
    expect(seenDuringWrite).toBe(false);
    expect(mod.isFeatureInstalled("face-detection")).toBe(true);
  });
});

// Regression for NODE-12 (Sentry): installed.json that is *valid JSON* but
// whose shape lacks a usable `bundles` object (e.g. "{}", '{"bundles":null}',
// a top-level array, or an older format) used to crash at boot with
// "Cannot convert undefined or null to object" via Object.keys(data.bundles) in
// recoverInterruptedInstalls, `bundleId in data.bundles` in isFeatureInstalled,
// and installed.bundles[...] in getFeatureStates. readInstalled() must coerce
// any unusable shape to { bundles: {} } so these never throw.
describe("malformed installed.json shape (NODE-12 regression)", () => {
  const BAD_SHAPES: Array<[string, string]> = [
    ["object with no bundles key", JSON.stringify({})],
    ["bundles is null", JSON.stringify({ bundles: null })],
    ["bundles is an array", JSON.stringify({ bundles: [] })],
    ["bundles is a string", JSON.stringify({ bundles: "nope" })],
    ["top-level array", JSON.stringify([{ ocr: {} }])],
    ["top-level number", JSON.stringify(42)],
    ["top-level null", JSON.stringify(null)],
    ["unrelated shape", JSON.stringify({ version: 2, installed: ["ocr"] })],
  ];

  for (const [label, contents] of BAD_SHAPES) {
    it(`recoverInterruptedInstalls does not throw when installed.json is ${label}`, () => {
      // A present manifest is what drives the Object.keys(data.bundles) loop.
      writeTestManifest({ "background-removal": { models: [] } });
      writeFileSync(installedPath, contents);
      mod.invalidateCache();
      expect(() => mod.recoverInterruptedInstalls()).not.toThrow();
    });

    it(`isFeatureInstalled returns false (no throw) when installed.json is ${label}`, () => {
      writeFileSync(installedPath, contents);
      mod.invalidateCache();
      expect(() => mod.isFeatureInstalled("background-removal")).not.toThrow();
      expect(mod.isFeatureInstalled("background-removal")).toBe(false);
    });

    it(`getFeatureStates reports all not_installed (no throw) when installed.json is ${label}`, () => {
      writeFileSync(installedPath, contents);
      mod.invalidateCache();
      expect(() => mod.getFeatureStates()).not.toThrow();
      expect(mod.getFeatureStates().every((s) => s.status === "not_installed")).toBe(true);
    });
  }

  it("still reads a valid bundles object after rejecting bad shapes", () => {
    writeFileSync(
      installedPath,
      JSON.stringify({
        bundles: {
          "background-removal": {
            version: "1.0.0",
            installedAt: "2026-01-01T00:00:00.000Z",
            models: [],
          },
        },
      }),
    );
    mod.invalidateCache();
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
  });
});

describe("Cache behavior", () => {
  it("isFeatureInstalled reads from cache on second call", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    writeFileSync(installedPath, JSON.stringify({ bundles: {} }));
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
  });

  it("invalidateCache forces re-read", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    writeFileSync(installedPath, JSON.stringify({ bundles: {} }));
    mod.invalidateCache();
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
  });

  it("markInstalled invalidates cache", () => {
    mod.markInstalled("ocr", "1.0.0", []);
    writeFileSync(
      installedPath,
      JSON.stringify({
        bundles: { ocr: { version: "1.0.0", installedAt: "2026-01-01T00:00:00.000Z", models: [] } },
      }),
    );
    mod.markInstalled("face-detection", "1.0.0", []);
    expect(mod.isFeatureInstalled("face-detection")).toBe(true);
  });

  it("markUninstalled invalidates cache", () => {
    mod.markInstalled("ocr", "1.0.0", []);
    mod.markInstalled("face-detection", "1.0.0", []);
    mod.markUninstalled("ocr");
    expect(mod.isFeatureInstalled("ocr")).toBe(false);
    expect(mod.isFeatureInstalled("face-detection")).toBe(true);
  });

  it("invalidateCache is idempotent", () => {
    mod.invalidateCache();
    mod.invalidateCache();
    mod.invalidateCache();
    expect(mod.isFeatureInstalled("ocr")).toBe(false);
  });
});

describe("Install lock", () => {
  it("acquireInstallLock creates lock file with bundleId and startedAt", () => {
    mod.acquireInstallLock("ocr");
    const data = JSON.parse(readFileSync(lockPath, "utf-8"));
    expect(data.bundleId).toBe("ocr");
    expect(typeof data.startedAt).toBe("string");
  });

  it("acquireInstallLock returns true on success", () => {
    expect(mod.acquireInstallLock("ocr")).toBe(true);
  });

  it("reuses a group-shared kernel inode without requiring ownership", () => {
    writeFileSync(kernelLockPath, "", { mode: 0o660 });
    chmodSync(kernelLockPath, 0o660);
    fsFaults.denyOwnerOnlyMutationPath = kernelLockPath;

    expect(mod.acquireInstallLock("ocr")).toBe(true);
    expect(JSON.parse(readFileSync(lockPath, "utf-8")).bundleId).toBe("ocr");
  });

  // The fail-closed policy for a world-accessible foreign inode is deliberate;
  // what escaped was a raw "EPERM fchmod" the admin retried against 20 times
  // in a day (Sentry NODE-5E). The rejection has to say what to fix.
  it("rejects a world-accessible foreign kernel inode with an actionable operational error", () => {
    writeFileSync(kernelLockPath, "", { mode: 0o666 });
    chmodSync(kernelLockPath, 0o666);
    fsFaults.denyOwnerOnlyMutationPath = kernelLockPath;

    let thrown: unknown;
    try {
      mod.acquireInstallLock("ocr");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      isSafeMessage: true,
      kind: "operational",
      code: "install-lock-perms",
    });
    // The message must point the operator at the volume fix, not just EPERM.
    expect((thrown as Error).message).toMatch(/data volume/i);
    expect((thrown as Error).message).toMatch(/PUID|ownership/i);
  });

  it("preserves SafeError from openKernelInstallLockFile when closeSync throws in catch (#3929)", () => {
    writeFileSync(kernelLockPath, "", { mode: 0o666 });
    chmodSync(kernelLockPath, 0o666);
    fsFaults.denyOwnerOnlyMutationPath = kernelLockPath;
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.flock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };

    let thrown: unknown;
    try {
      mod.acquireInstallLock("ocr");
    } catch (error) {
      thrown = error;
    }
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    expect(thrown).toMatchObject({
      isSafeMessage: true,
      kind: "operational",
      code: "install-lock-perms",
    });
  });

  it("closes kernelFd once when acquireKernelInstallLock or claimInstallMarker returns false and closeSync throws (#3929)", () => {
    const externalFd = openSync(kernelLockPath, constants.O_RDWR | constants.O_CREAT, 0o660);
    acquireKernelFlock(externalFd);
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.flock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    try {
      expect(() => mod.acquireInstallLock("ocr")).toThrow(/EIO: closeSync failed/);
      expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    } finally {
      closeSync(externalFd);
    }

    const oldHolderFd = openSync(
      lockPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o660,
    );
    writeFileSync(
      oldHolderFd,
      JSON.stringify({ bundleId: "ocr", startedAt: new Date().toISOString() }),
    );
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.flock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    try {
      expect(() => mod.acquireInstallLock("face-detection")).toThrow(/EIO: closeSync failed/);
      expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    } finally {
      closeSync(oldHolderFd);
      unlinkSync(lockPath);
    }
  });

  it("ignores closeSync errors on existing.fd in claimInstallMarker when a fresh legacy marker is held (#3929)", () => {
    const oldHolderFd = openSync(
      lockPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o660,
    );
    writeFileSync(
      oldHolderFd,
      JSON.stringify({ bundleId: "ocr", startedAt: new Date().toISOString() }),
    );
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.lock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    try {
      expect(mod.acquireInstallLock("face-detection")).toBe(false);
      expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    } finally {
      closeSync(oldHolderFd);
      unlinkSync(lockPath);
    }
  });

  it("closes marker fd and preserves primary error when fstatSync or fsyncSync fails in createInstallMarker (#3929)", () => {
    fsFaults.fstatSyncErrorOnTargetFd = {
      match: "install.lock",
      code: "EIO",
      targetFd: null,
      fstatCalls: 0,
      closeCalls: 0,
    };
    expect(() => mod.acquireInstallLock("ocr")).toThrow(/EIO: fstatSync failed/);
    expect(fsFaults.fstatSyncErrorOnTargetFd.closeCalls).toBe(1);
    fsFaults.fstatSyncErrorOnTargetFd = null;
    if (existsSync(lockPath)) unlinkSync(lockPath);

    fsFaults.fsyncSyncErrorCode = "ENOSPC";
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.lock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    expect(() => mod.acquireInstallLock("ocr")).toThrow(/ENOSPC: fsyncSync failed/);
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("preserves marker validation error in openInstallMarker when closeSync throws in catch (#3929)", () => {
    writeFileSync(
      lockPath,
      JSON.stringify({ bundleId: "ocr", startedAt: new Date().toISOString() }),
    );
    const hardlinkPath = join(aiDir, "install.lock.hardlink");
    // Open a hardlinked install.lock so openInstallMarker rejects nlink !== 1
    // during claimInstallMarker's fallback path.
    spawnSync("/bin/ln", [lockPath, hardlinkPath]);
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.lock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    try {
      expect(() => mod.acquireInstallLock("face-detection")).toThrow(
        /AI install marker path is not a private regular file/,
      );
      expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    } finally {
      if (existsSync(hardlinkPath)) unlinkSync(hardlinkPath);
      if (existsSync(lockPath)) unlinkSync(lockPath);
    }
  });

  it("returns observed status in getInstallingBundle when closeSync throws on kernelFd or marker.fd (#3929)", () => {
    writeFileSync(
      lockPath,
      JSON.stringify({
        bundleId: "ocr",
        startedAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.flock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    expect(mod.getInstallingBundle()).toEqual({
      bundleId: "ocr",
      startedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);

    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install.lock",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    expect(mod.getInstallingBundle()).toEqual({
      bundleId: "ocr",
      startedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
  });

  it("heartbeats an owned lease so a long install cannot be stolen", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.now());
    try {
      expect(mod.acquireInstallLock("ocr")).toBe(true);
      const before = JSON.parse(readFileSync(lockPath, "utf-8"));
      // The heartbeat refreshes mtime with a real write, stamped by the
      // kernel's coarse clock, and fake timers fire it milliseconds after the
      // lock was created: both writes can share one timestamp (#1358). Age the
      // file first so a heartbeat that writes is measurably newer and one that
      // doesn't stays a minute old.
      const aged = new Date(Date.now() - 60_000);
      utimesSync(lockPath, aged, aged);
      const beforeMtime = statSync(lockPath).mtimeMs;
      await vi.advanceTimersByTimeAsync(30_000);
      const after = JSON.parse(readFileSync(lockPath, "utf-8"));

      expect(after.ownerToken).toBe(before.ownerToken);
      expect(statSync(lockPath).mtimeMs).toBeGreaterThan(beforeMtime);
      expect(mod.getInstallingBundle()?.bundleId).toBe("ocr");
    } finally {
      mod.releaseInstallLock();
      vi.useRealTimers();
    }
  });

  it("acquireInstallLock returns false when lock already exists", () => {
    mod.acquireInstallLock("ocr");
    expect(mod.acquireInstallLock("face-detection")).toBe(false);
  });

  it("honors a fresh install.lock created by an old replica", () => {
    const oldHolderFd = openSync(
      lockPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o660,
    );
    writeFileSync(
      oldHolderFd,
      JSON.stringify({ bundleId: "ocr", startedAt: new Date().toISOString() }),
    );

    try {
      expect(mod.acquireInstallLock("face-detection")).toBe(false);
      expect(JSON.parse(readFileSync(lockPath, "utf-8")).bundleId).toBe("ocr");
    } finally {
      closeSync(oldHolderFd);
      unlinkSync(lockPath);
    }
  });

  it("keeps install.lock present so an old O_EXCL acquirer cannot overlap", () => {
    expect(mod.acquireInstallLock("ocr")).toBe(true);

    expect(() =>
      openSync(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o660),
    ).toThrow(expect.objectContaining({ code: "EEXIST" }));
  });

  it("surfaces an install-lock helper failure instead of silently treating it as contention", () => {
    childProcessFaults.nextKernelLockFailure = "locking is unsupported on this filesystem";

    expect(() => mod.acquireInstallLock("ocr")).toThrow(/helper failed.*unsupported/i);
  });

  it("keeps the lease until an inherited mutator descriptor closes", async () => {
    const getChildFd = (mod as typeof mod & { getInstallLockFdForChild?: () => number })
      .getInstallLockFdForChild;
    expect(getChildFd).toBeTypeOf("function");
    expect(mod.acquireInstallLock("ocr")).toBe(true);

    const child = spawn("/bin/sleep", ["30"], {
      stdio: ["ignore", "ignore", "ignore", getChildFd?.()],
    });
    await once(child, "spawn");
    mod.releaseInstallLock();

    const contenderFd = openSync(kernelLockPath, constants.O_RDWR);
    try {
      const blocked = existsSync("/usr/bin/flock")
        ? spawnSync("/usr/bin/flock", ["--nonblock", "3"], {
            stdio: ["ignore", "ignore", "pipe", contenderFd],
          })
        : spawnSync(
            "/usr/bin/python3",
            ["-c", "import fcntl; fcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)"],
            { stdio: ["ignore", "ignore", "pipe", contenderFd] },
          );
      expect(blocked.status).toBe(1);

      child.kill("SIGTERM");
      await once(child, "close");
      acquireKernelFlock(contenderFd);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
      closeSync(contenderFd);
    }
  });

  it("never steals a kernel-owned lease even when its status metadata looks stale", () => {
    const externalFd = openSync(kernelLockPath, constants.O_RDWR | constants.O_CREAT, 0o600);
    acquireKernelFlock(externalFd);
    writeFileSync(
      lockPath,
      JSON.stringify({
        bundleId: "ocr",
        startedAt: "2026-01-01T00:00:00.000Z",
        ownerToken: "other-replica",
        pid: 1,
      }),
    );
    const stale = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(lockPath, stale, stale);

    try {
      expect(mod.acquireInstallLock("face-detection")).toBe(false);
      expect(JSON.parse(readFileSync(lockPath, "utf-8")).ownerToken).toBe("other-replica");
    } finally {
      closeSync(externalFd);
    }

    expect(mod.acquireInstallLock("face-detection")).toBe(true);
  });

  it("keeps one permanent flock inode and removes the legacy marker on release", () => {
    expect(mod.acquireInstallLock("ocr")).toBe(true);
    const inode = statSync(kernelLockPath).ino;

    mod.releaseInstallLock();

    expect(existsSync(kernelLockPath)).toBe(true);
    expect(statSync(kernelLockPath).ino).toBe(inode);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("lock file contains valid JSON with bundleId and startedAt fields", () => {
    mod.acquireInstallLock("background-removal");
    const data = JSON.parse(readFileSync(lockPath, "utf-8"));
    expect(data).toHaveProperty("bundleId", "background-removal");
    expect(data).toHaveProperty("startedAt");
    expect(data).toHaveProperty("pid", process.pid);
    expect(data.ownerToken).toMatch(/^[0-9a-f-]{36}$/i);
    expect(new Date(data.startedAt).toISOString()).toBe(data.startedAt);
  });

  it("releaseInstallLock removes the legacy marker but keeps the flock inode", () => {
    mod.acquireInstallLock("ocr");
    expect(existsSync(lockPath)).toBe(true);
    mod.releaseInstallLock();
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(kernelLockPath)).toBe(true);
  });

  it("releaseInstallLock is idempotent", () => {
    mod.releaseInstallLock();
    mod.releaseInstallLock();
    expect(existsSync(lockPath)).toBe(false);
  });

  it("does not remove a marker whose ownership token was replaced", () => {
    mod.acquireInstallLock("ocr");
    const lock = JSON.parse(readFileSync(lockPath, "utf-8"));
    writeFileSync(lockPath, JSON.stringify({ ...lock, ownerToken: "replacement-owner" }));

    mod.releaseInstallLock();

    expect(existsSync(lockPath)).toBe(true);
    expect(JSON.parse(readFileSync(lockPath, "utf-8")).ownerToken).toBe("replacement-owner");
  });

  it("getInstallingBundle returns null when no lock", () => {
    expect(mod.getInstallingBundle()).toBeNull();
  });

  it("getInstallingBundle returns {bundleId, startedAt} from lock file", () => {
    mod.acquireInstallLock("face-detection");
    const result = mod.getInstallingBundle();
    expect(result).not.toBeNull();
    expect(result?.bundleId).toBe("face-detection");
    expect(typeof result?.startedAt).toBe("string");
  });

  it("clears abandoned status metadata when no kernel lease remains", () => {
    writeFileSync(
      lockPath,
      JSON.stringify({
        bundleId: "ocr",
        startedAt: "2026-01-01T00:00:00.000Z",
        ownerToken: "crashed-replica",
      }),
    );

    expect(mod.getInstallingBundle()).toBeNull();
    expect(existsSync(lockPath)).toBe(false);
  });

  it("preserves partial legacy metadata until its compatibility timeout", () => {
    const externalFd = openSync(kernelLockPath, constants.O_RDWR | constants.O_CREAT, 0o660);
    acquireKernelFlock(externalFd);
    writeFileSync(lockPath, "not-valid-json{{{{");
    try {
      expect(mod.getInstallingBundle()).toMatchObject({ bundleId: "unknown" });
      expect(existsSync(lockPath)).toBe(true);
    } finally {
      closeSync(externalFd);
    }
    expect(mod.getInstallingBundle()).toMatchObject({ bundleId: "unknown" });
    const stale = new Date(Date.now() - 46 * 60 * 1000);
    utimesSync(lockPath, stale, stale);
    expect(mod.getInstallingBundle()).toBeNull();
  });
});

describe("resetAiEnvironment", () => {
  function markManagedEnvironment() {
    // isManagedAiEnvironment() checks for the manifest path, which the
    // beforeEach already points at a file under tempDir; write something
    // there so ensureAiDirs() actually recreates the skeleton afterward.
    writeFileSync(process.env.FEATURE_MANIFEST_PATH ?? "", JSON.stringify({ bundles: {} }));
    // A contributor with a venv at the conventional /opt/venv would otherwise
    // flip these tests into the reseed branch; markOfficialImage() opts in.
    markNoReseedAvailable();
  }

  /** A native install: bundles are managed, but no image to reseed from. */
  function markNativeEnvironment() {
    markManagedEnvironment();
    fsFaults.forceNonDocker = true;
    markNoReseedAvailable();
  }

  it("removes models and pip-cache directories", () => {
    markManagedEnvironment();
    const pipCacheDir = join(aiDir, "pip-cache");
    writeFileSync(join(modelsDir, "some-model.onnx"), "fake weights");
    mkdirSync(pipCacheDir, { recursive: true });
    writeFileSync(join(pipCacheDir, "cached.whl"), "fake wheel");

    mod.resetAiEnvironment();

    expect(existsSync(join(modelsDir, "some-model.onnx"))).toBe(false);
    expect(existsSync(join(pipCacheDir, "cached.whl"))).toBe(false);
  });

  it("reseeds the venv from the baked base and reports it", () => {
    markManagedEnvironment();
    markOfficialImage();
    childProcessFaults.reseedOutcomes.push("success");

    expect(mod.resetAiEnvironment()).toEqual({ venvReseeded: true });
    // venvReseeded: true has to mean the script ran, and ran holding the
    // install lock the child inherits on fd 3.
    expect(childProcessFaults.reseedCalls).toHaveLength(1);
    expect(childProcessFaults.reseedCalls[0].stdio).toEqual([
      "ignore",
      "ignore",
      "ignore",
      expect.any(Number),
    ]);
  });

  it("keeps the venv when a base venv exists but the reseed script does not", () => {
    // /opt/venv is also where a native install puts its own venv when
    // PYTHON_VENV_PATH is unset (resolveAiVenvPath), so its presence alone
    // proves nothing.
    markManagedEnvironment();
    fsFaults.bakedBaseVenv = true;
    fsFaults.reseedScript = false;
    const venvPython = join(aiDir, "venv", "bin", "python3");
    mkdirSync(join(aiDir, "venv", "bin"), { recursive: true });
    writeFileSync(venvPython, "#!/bin/sh\n");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    expect(mod.resetAiEnvironment()).toEqual({ venvReseeded: false });
    expect(childProcessFaults.reseedCalls).toHaveLength(0);
    expect(existsSync(venvPython)).toBe(true);
    warn.mockRestore();
  });

  it("keeps the shared venv when there is no baked base to reseed from", () => {
    markNativeEnvironment();
    const venvPython = join(aiDir, "venv", "bin", "python3");
    mkdirSync(join(aiDir, "venv", "bin"), { recursive: true });
    writeFileSync(venvPython, "#!/bin/sh\n");
    writeFileSync(join(modelsDir, "some-model.onnx"), "fake weights");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    const result = mod.resetAiEnvironment();

    // Deleting an interpreter we cannot rebuild is what made the next install
    // die with "spawn <venv>/bin/python3 ENOENT" on native installs (#796).
    expect(existsSync(venvPython)).toBe(true);
    expect(result).toEqual({ venvReseeded: false });
    // Everything that CAN be reset still is.
    expect(existsSync(join(modelsDir, "some-model.onnx"))).toBe(false);
    expect(JSON.parse(readFileSync(installedPath, "utf-8")).bundles).toEqual({});
    expect(warn.mock.calls.flat().join(" ")).toMatch(/venv/i);
    warn.mockRestore();
  });

  it("resets installed.json to empty", () => {
    markManagedEnvironment();
    mod.markInstalled("ocr", "2.0.0", ["paddleocr-server-det"]);
    mod.markInstalled("background-removal", "2.0.0", ["rembg-u2net"]);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);

    mod.resetAiEnvironment();

    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(data.bundles).toEqual({});
    expect(mod.isFeatureInstalled("ocr")).toBe(false);
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
  });

  it("advances the shared mutation epoch so older queued work is invalidated", () => {
    markManagedEnvironment();
    const before = mod.getAiMutationEpoch();

    mod.resetAiEnvironment();

    const after = mod.getAiMutationEpoch();
    expect(after).not.toBe(before);
    expect(readFileSync(mutationEpochPath, "utf-8").trim()).toBe(after);
  });

  it("recreates an empty directory skeleton so a fresh install has somewhere to write", () => {
    markManagedEnvironment();
    mod.resetAiEnvironment();

    expect(existsSync(join(aiDir, "venv"))).toBe(true);
    expect(existsSync(modelsDir)).toBe(true);
    expect(existsSync(join(aiDir, "pip-cache"))).toBe(true);
  });

  it("refuses to reset while a bundle install is in progress", () => {
    markManagedEnvironment();
    mod.acquireInstallLock("ocr");

    expect(() => mod.resetAiEnvironment()).toThrow(/install.*progress/i);

    // Nothing should have been torn down.
    expect(existsSync(lockPath)).toBe(true);
  });

  it("releases its own lock after completing", () => {
    markManagedEnvironment();
    mod.resetAiEnvironment();
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(kernelLockPath)).toBe(true);
    expect(mod.acquireInstallLock("ocr")).toBe(true);
  });
});

describe("AI mutation epoch", () => {
  it("uses a stable baseline before the first destructive mutation", () => {
    expect(mod.getAiMutationEpoch()).toBe("initial");
    expect(mod.getAiMutationEpoch()).toBe("initial");
  });

  it("can only be advanced while this process owns the install lease", () => {
    expect(() => mod.advanceAiMutationEpoch()).toThrow(/install lock.*held/i);
    expect(existsSync(mutationEpochPath)).toBe(false);
  });

  it("atomically publishes and persists a new epoch", () => {
    expect(mod.acquireInstallLock("__uninstall__")).toBe(true);
    const next = mod.advanceAiMutationEpoch();
    mod.releaseInstallLock();

    expect(next).toMatch(/^[0-9a-f-]{36}$/i);
    expect(mod.getAiMutationEpoch()).toBe(next);
    expect(readFileSync(mutationEpochPath, "utf-8").trim()).toBe(next);
  });

  it("closes the staging descriptor once and removes the temp file when closeSync throws in advanceAiMutationEpoch (#3869)", () => {
    expect(mod.acquireInstallLock("__uninstall__")).toBe(true);
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: ".install-mutation.",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };

    expect(() => mod.advanceAiMutationEpoch()).toThrow("EIO: closeSync failed");
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
    expect(existsSync(mutationEpochPath)).toBe(false);
    expect(readdirSync(aiDir).filter((name) => name.startsWith(".install-mutation."))).toEqual([]);
  });

  it("ignores closeSync errors in getAiMutationEpoch and preserves primary validation errors (#3929)", () => {
    expect(mod.acquireInstallLock("__uninstall__")).toBe(true);
    const next = mod.advanceAiMutationEpoch();
    mod.releaseInstallLock();

    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install-mutation.epoch",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    expect(mod.getAiMutationEpoch()).toBe(next);
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);

    writeFileSync(mutationEpochPath, "   \n");
    fsFaults.closeSyncErrorOnNextOpenPathMatch = {
      match: "install-mutation.epoch",
      code: "EIO",
      targetFd: null,
      closeCalls: 0,
    };
    expect(() => mod.getAiMutationEpoch()).toThrow("AI mutation epoch is empty");
    expect(fsFaults.closeSyncErrorOnNextOpenPathMatch.closeCalls).toBe(1);
  });
});

describe("Feature status queries", () => {
  it("isFeatureInstalled returns true for installed bundle", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
  });

  it("isFeatureInstalled returns false for not-installed bundle", () => {
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
  });

  it("isFeatureInstalled returns false for random string", () => {
    expect(mod.isFeatureInstalled("this-does-not-exist-at-all")).toBe(false);
  });

  it("isToolInstalled returns true when bundle is installed", () => {
    mod.markInstalled("face-detection", "1.0.0", []);
    expect(mod.isToolInstalled("blur-faces")).toBe(true);
  });

  it("isToolInstalled returns false when bundle not installed", () => {
    expect(mod.isToolInstalled("blur-faces")).toBe(false);
  });

  it("isToolInstalled returns true for non-AI tools like resize", () => {
    expect(mod.isToolInstalled("resize")).toBe(true);
  });

  it("isToolInstalled consistent after install then uninstall", () => {
    mod.markInstalled("face-detection", "1.0.0", []);
    expect(mod.isToolInstalled("blur-faces")).toBe(true);
    mod.markUninstalled("face-detection");
    expect(mod.isToolInstalled("blur-faces")).toBe(false);
  });

  // passport-photo needs TWO bundles: background-removal (its primary) and
  // face-detection (for face-landmark detection). Installing only one must not
  // report the tool as ready. This is the bug behind issue #327.
  it("isToolInstalled is false for passport-photo when only background-removal is installed", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    expect(mod.isToolInstalled("passport-photo")).toBe(false);
  });

  it("isToolInstalled is true for passport-photo only when both bundles are installed", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    mod.markInstalled("face-detection", "1.0.0", []);
    expect(mod.isToolInstalled("passport-photo")).toBe(true);
  });

  it("isToolInstalled is false for enhance-faces when only upscale-enhance is installed", () => {
    mod.markInstalled("upscale-enhance", "1.0.0", []);
    expect(mod.isToolInstalled("enhance-faces")).toBe(false);
  });

  it("getFirstMissingBundleForTool names face-detection for enhance-faces when only upscale-enhance is installed", () => {
    mod.markInstalled("upscale-enhance", "1.0.0", []);
    expect(mod.getFirstMissingBundleForTool("enhance-faces")).toBe("face-detection");
  });

  it("getFirstMissingBundleForTool names face-detection when only background-removal is installed", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    expect(mod.getFirstMissingBundleForTool("passport-photo")).toBe("face-detection");
  });

  it("getFirstMissingBundleForTool returns the primary bundle first when nothing is installed", () => {
    expect(mod.getFirstMissingBundleForTool("passport-photo")).toBe("background-removal");
  });

  it("getFirstMissingBundleForTool returns null when all required bundles are installed", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    mod.markInstalled("face-detection", "1.0.0", []);
    expect(mod.getFirstMissingBundleForTool("passport-photo")).toBeNull();
  });

  it("getFirstMissingBundleForTool returns null for non-AI tools", () => {
    expect(mod.getFirstMissingBundleForTool("resize")).toBeNull();
  });
});

describe("Model verification via getFeatureStates", () => {
  it("returns installed when all models exist and meet minSize", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx", minSize: 10 }],
      },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(1024));
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("installed");
  });

  it("returns error with message when model file missing", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx" }],
      },
    });
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("error");
    expect(bg?.error).toContain("u2net.onnx");
  });

  it("returns error when model file is undersized", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx", minSize: 1000 }],
      },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(10));
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("error");
    expect(bg?.error).toContain("undersized");
  });

  it("ignores models without path field", () => {
    mod.markInstalled("background-removal", "1.0.0", ["session"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "rembg-session" }],
      },
    });
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("installed");
  });

  it("returns installed when manifest is missing", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("installed");
  });

  it("returns installed when bundle not in manifest", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    writeTestManifest({ "some-other-bundle": { models: [] } });
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("installed");
  });

  it("error message identifies which model failed", () => {
    mod.markInstalled("background-removal", "1.0.0", ["a.onnx", "b.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [
          { id: "a", path: "a.onnx" },
          { id: "b", path: "b.onnx" },
        ],
      },
    });
    writeFileSync(join(modelsDir, "a.onnx"), Buffer.alloc(100));
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("error");
    expect(bg?.error).toContain("b.onnx");
  });

  it("checks minSize only when minSize > 0", () => {
    mod.markInstalled("background-removal", "1.0.0", ["small.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "small", path: "small.onnx", minSize: 0 }],
      },
    });
    writeFileSync(join(modelsDir, "small.onnx"), Buffer.alloc(1));
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const bg = states.find((s) => s.id === "background-removal");
    expect(bg?.status).toBe("installed");
  });
});

describe("Crash recovery - recoverInterruptedInstalls", () => {
  it("deletes .downloading files in models dir", () => {
    writeFileSync(join(modelsDir, "model.downloading"), "partial");
    mod.recoverInterruptedInstalls();
    expect(existsSync(join(modelsDir, "model.downloading"))).toBe(false);
  });

  it("deletes nested .downloading files", () => {
    const subdir = join(modelsDir, "subdir");
    mkdirSync(subdir, { recursive: true });
    writeFileSync(join(subdir, "nested.downloading"), "partial");
    mod.recoverInterruptedInstalls();
    expect(existsSync(join(subdir, "nested.downloading"))).toBe(false);
  });

  it("does NOT delete non-.downloading files", () => {
    writeFileSync(join(modelsDir, "real-model.onnx"), "model-data");
    mod.recoverInterruptedInstalls();
    expect(existsSync(join(modelsDir, "real-model.onnx"))).toBe(true);
  });

  it("deletes stale installed.json.tmp", () => {
    writeFileSync(`${installedPath}.tmp`, "stale");
    mod.recoverInterruptedInstalls();
    expect(existsSync(`${installedPath}.tmp`)).toBe(false);
  });

  it("deletes venv.bootstrapping/ directory", () => {
    const bootstrapping = join(aiDir, "venv.bootstrapping");
    mkdirSync(bootstrapping, { recursive: true });
    writeFileSync(join(bootstrapping, "somefile"), "data");
    mod.recoverInterruptedInstalls();
    expect(existsSync(bootstrapping)).toBe(false);
  });

  it("recovers stale-looking metadata when no kernel lease remains", () => {
    writeFileSync(
      lockPath,
      JSON.stringify({ bundleId: "ocr", startedAt: "2026-01-01T00:00:00.000Z" }),
    );
    const stale = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(lockPath, stale, stale);
    expect(mod.recoverInterruptedInstalls()).toBe(true);
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(kernelLockPath)).toBe(true);
  });

  it("defers recovery while a kernel-owned lease is held even if metadata is stale", () => {
    const externalFd = openSync(kernelLockPath, constants.O_RDWR | constants.O_CREAT, 0o600);
    acquireKernelFlock(externalFd);
    writeFileSync(
      lockPath,
      JSON.stringify({
        bundleId: "ocr",
        startedAt: "2026-01-01T00:00:00.000Z",
        ownerToken: "other-replica",
        pid: 1,
      }),
    );
    const stale = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(lockPath, stale, stale);
    const partial = join(modelsDir, "model.downloading");
    writeFileSync(partial, "live partial");

    try {
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      expect(existsSync(partial)).toBe(true);
      expect(JSON.parse(readFileSync(lockPath, "utf-8")).ownerToken).toBe("other-replica");
    } finally {
      closeSync(externalFd);
    }
  });

  it("retries deferred startup recovery after the owning replica exits", async () => {
    vi.useFakeTimers();
    const externalFd = openSync(kernelLockPath, constants.O_RDWR | constants.O_CREAT, 0o660);
    acquireKernelFlock(externalFd);
    writeFileSync(
      lockPath,
      JSON.stringify({
        bundleId: "ocr",
        startedAt: new Date().toISOString(),
        ownerToken: "other-replica",
      }),
    );
    const partial = join(modelsDir, "model.downloading");
    writeFileSync(partial, "live partial");
    const recovered = vi.fn();

    const startRecovery = (
      mod as typeof mod & {
        startInterruptedInstallRecovery?: (options: {
          retryMs: number;
          onRecovered: () => void;
        }) => void;
      }
    ).startInterruptedInstallRecovery;
    expect(startRecovery).toBeTypeOf("function");
    startRecovery?.({ retryMs: 25, onRecovered: recovered });
    expect(existsSync(partial)).toBe(true);
    expect(recovered).not.toHaveBeenCalled();

    closeSync(externalFd);
    await vi.advanceTimersByTimeAsync(25);

    expect(existsSync(partial)).toBe(false);
    expect(recovered).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("retries when post-recovery cleanup loses the lease handoff race", async () => {
    vi.useFakeTimers();
    try {
      const recovered = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });
      await vi.runAllTicks();
      expect(recovered).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(25);
      expect(recovered).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips post-recovery work when the AI data directory does not exist", () => {
    rmSync(aiDir, { recursive: true, force: true });
    const recovered = vi.fn();

    mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });

    expect(recovered).not.toHaveBeenCalled();
  });

  it("recovers when the AI data directory appears after startup", async () => {
    vi.useFakeTimers();
    try {
      rmSync(aiDir, { recursive: true, force: true });
      const recovered = vi.fn();

      mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });
      mkdirSync(modelsDir, { recursive: true });
      const partial = join(modelsDir, "late-model.downloading");
      writeFileSync(partial, "partial");

      await vi.advanceTimersByTimeAsync(25);

      expect(existsSync(partial)).toBe(false);
      expect(recovered).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not mistake a newly appeared AI directory for an already recovered one", async () => {
    vi.useFakeTimers();
    try {
      const partial = join(modelsDir, "racing-model.downloading");
      writeFileSync(partial, "partial");
      fsFaults.existsSequencePath = aiDir;
      fsFaults.existsSequence.push(false);
      const recovered = vi.fn();

      mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });

      expect(existsSync(partial)).toBe(true);
      expect(recovered).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(25);
      expect(existsSync(partial)).toBe(false);
      expect(recovered).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("polls for a missing AI data directory without logging", async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      rmSync(aiDir, { recursive: true, force: true });
      const recovered = vi.fn();

      mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });
      await vi.advanceTimersByTimeAsync(75);

      expect(recovered).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();

      mkdirSync(modelsDir, { recursive: true });
      await vi.advanceTimersByTimeAsync(25);
      expect(recovered).toHaveBeenCalledTimes(1);
    } finally {
      info.mockRestore();
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("retains venv.writing and reports incomplete recovery when Docker reseed fails", () => {
    writeTestManifest({});
    markOfficialImage();
    childProcessFaults.reseedOutcomes.push("fail");
    const marker = join(aiDir, "venv.writing");
    writeFileSync(
      marker,
      JSON.stringify({ bundleId: "transcription", startedAt: new Date().toISOString() }),
    );
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});

    expect(mod.recoverInterruptedInstalls()).toBe(false);
    expect(existsSync(marker)).toBe(true);
    expect(error.mock.calls.flat().join(" ")).toMatch(/reseed|interrupted/i);

    error.mockRestore();
  });

  it("retries a failed Docker reseed and clears the breadcrumb only after success", async () => {
    vi.useFakeTimers();
    try {
      writeTestManifest({ "background-removal": { models: [] } });
      mod.markInstalled("background-removal", "2.1.0", []);
      markOfficialImage();
      childProcessFaults.reseedOutcomes.push("fail", "success");
      const marker = join(aiDir, "venv.writing");
      writeFileSync(
        marker,
        JSON.stringify({ bundleId: "background-removal", startedAt: new Date().toISOString() }),
      );
      const error = vi.spyOn(logger, "error").mockImplementation(() => {});
      const recovered = vi.fn();

      mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });
      expect(existsSync(marker)).toBe(true);
      expect(recovered).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(25);

      expect(existsSync(marker)).toBe(false);
      expect(recovered).toHaveBeenCalledTimes(1);
      expect(JSON.parse(readFileSync(installedPath, "utf-8")).bundles).toEqual({});
      error.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns and consumes an unmanaged non-Docker venv.writing breadcrumb", () => {
    fsFaults.forceNonDocker = true;
    markNoReseedAvailable();
    const marker = join(aiDir, "venv.writing");
    writeFileSync(
      marker,
      JSON.stringify({ bundleId: "ocr", startedAt: "2026-01-01T00:00:00.000Z" }),
    );
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    expect(() => mod.recoverInterruptedInstalls()).not.toThrow();

    // The breadcrumb is always consumed so it can't retrigger recovery forever.
    expect(existsSync(marker)).toBe(false);
    // And the interruption is surfaced in the logs.
    expect(warn.mock.calls.flat().join(" ")).toMatch(/interrupted|venv/i);
    warn.mockRestore();
  });

  it("completes recovery on a managed install that has no baked base venv", () => {
    // A native install (the community-scripts LXC) configures a manifest but
    // has no image-baked /opt/venv. Keying the reseed off the manifest made
    // recovery retry a restore that can never succeed, so the breadcrumb
    // survived forever and every AI tool stayed flagged broken (#796).
    writeTestManifest({});
    fsFaults.forceNonDocker = true;
    markNoReseedAvailable();
    const marker = join(aiDir, "venv.writing");
    writeFileSync(
      marker,
      JSON.stringify({ bundleId: "background-removal", startedAt: new Date().toISOString() }),
    );
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});

    expect(mod.recoverInterruptedInstalls()).toBe(true);
    expect(existsSync(marker)).toBe(false);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/interrupted/i);
    // Nothing is retried, so nothing is logged as a recovery failure.
    expect(error).not.toHaveBeenCalled();

    warn.mockRestore();
    error.mockRestore();
  });

  it("names the interrupted bundle and drops only it from the ledger on a native install (#1136)", () => {
    // Without a base venv to reseed from, the venv may be half-written. The
    // ledger must stop claiming the interrupted bundle is installed, so the
    // Install button becomes the repair, and the warning must say which one.
    writeTestManifest({
      "background-removal": { models: [] },
      transcription: { models: [] },
    });
    mod.markInstalled("background-removal", "2.1.0", []);
    mod.markInstalled("transcription", "2.1.0", []);
    fsFaults.forceNonDocker = true;
    markNoReseedAvailable();
    const marker = join(aiDir, "venv.writing");
    writeFileSync(
      marker,
      JSON.stringify({ bundleId: "background-removal", startedAt: "2026-01-01T00:00:00Z" }),
    );
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    expect(mod.recoverInterruptedInstalls()).toBe(true);

    expect(existsSync(marker)).toBe(false);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/background-removal/);
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
    expect(mod.isFeatureInstalled("transcription")).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(installedPath, "utf-8")).bundles)).toEqual([
      "transcription",
    ]);
    warn.mockRestore();
  });

  it("retains the marker and defers recovery when the ledger cannot be rewritten (#1136)", () => {
    writeTestManifest({ "background-removal": { models: [] } });
    mod.markInstalled("background-removal", "2.1.0", []);
    fsFaults.forceNonDocker = true;
    markNoReseedAvailable();
    const marker = join(aiDir, "venv.writing");
    writeFileSync(marker, JSON.stringify({ bundleId: "background-removal" }));
    fsFaults.onRenameDestMatch = {
      match: installedPath,
      callback: () => {
        throw Object.assign(new Error("EROFS: read-only file system"), { code: "EROFS" });
      },
    };
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});

    expect(mod.recoverInterruptedInstalls()).toBe(false);

    expect(existsSync(marker)).toBe(true);
    expect(error.mock.calls.flat().join(" ")).toMatch(/installed\.json/);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    warn.mockRestore();
    error.mockRestore();
  });

  it.each([
    ["empty", ""],
    ["truncated", '{"bundleId":"backgr'],
    ["missing bundleId", JSON.stringify({ startedAt: "2026-01-01T00:00:00Z" })],
    ["non-string bundleId", JSON.stringify({ bundleId: 42 })],
    ["a JSON array", "[]"],
  ])("keeps the ledger and warns without a name when the marker is %s (#1136)", (_label, body) => {
    writeTestManifest({ "background-removal": { models: [] } });
    mod.markInstalled("background-removal", "2.1.0", []);
    fsFaults.forceNonDocker = true;
    markNoReseedAvailable();
    const marker = join(aiDir, "venv.writing");
    writeFileSync(marker, body);
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});

    expect(mod.recoverInterruptedInstalls()).toBe(true);

    expect(existsSync(marker)).toBe(false);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/interrupted/i);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });

  it("completes recovery when a base venv exists but the reseed script does not", () => {
    // /opt/venv doubles as a native install's own venv path, so gating the
    // reseed on the directory alone put that host straight back into the
    // retained-breadcrumb loop this fix exists to remove.
    writeTestManifest({});
    fsFaults.forceNonDocker = true;
    fsFaults.bakedBaseVenv = true;
    fsFaults.reseedScript = false;
    const marker = join(aiDir, "venv.writing");
    writeFileSync(
      marker,
      JSON.stringify({ bundleId: "background-removal", startedAt: new Date().toISOString() }),
    );
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});

    expect(mod.recoverInterruptedInstalls()).toBe(true);
    expect(existsSync(marker)).toBe(false);
    expect(childProcessFaults.reseedCalls).toHaveLength(0);
    expect(error).not.toHaveBeenCalled();

    warn.mockRestore();
    error.mockRestore();
  });

  it("stops retrying and runs post-recovery startup work on a native install", async () => {
    // The reported harm was not the return value: a retained breadcrumb re-runs
    // recovery every few seconds forever and never lets onRecovered (the OCR
    // startup reconciliation) fire, so every AI tool stays flagged broken.
    vi.useFakeTimers();
    try {
      writeTestManifest({});
      fsFaults.forceNonDocker = true;
      markNoReseedAvailable();
      const marker = join(aiDir, "venv.writing");
      writeFileSync(
        marker,
        JSON.stringify({ bundleId: "background-removal", startedAt: new Date().toISOString() }),
      );
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
      const recovered = vi.fn(() => true);

      mod.startInterruptedInstallRecovery({ retryMs: 25, onRecovered: recovered });

      expect(existsSync(marker)).toBe(false);
      expect(recovered).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(200);
      expect(recovered).toHaveBeenCalledTimes(1);

      warn.mockRestore();
    } finally {
      mod.stopInterruptedInstallRecovery();
      vi.useRealTimers();
    }
  });

  it("handles missing directories gracefully", async () => {
    vi.resetModules();
    const emptyTemp = mkdtempSync(join(tmpdir(), "snapotter-empty-"));
    process.env.DATA_DIR = emptyTemp;
    const freshMod = await import("../../../apps/api/src/lib/feature-status.js");
    expect(() => freshMod.recoverInterruptedInstalls()).not.toThrow();
    rmSync(emptyTemp, { recursive: true, force: true });
  });

  it("preserves valid installed.json through recovery", () => {
    writeFileSync(
      installedPath,
      JSON.stringify({
        bundles: {
          ocr: { version: "1.0.0", installedAt: "2026-01-01T00:00:00.000Z", models: [] },
        },
      }),
    );
    mod.recoverInterruptedInstalls();
    const data = JSON.parse(readFileSync(installedPath, "utf-8"));
    expect(data.bundles.ocr).toBeDefined();
  });

  it("invalidates cache after recovery", () => {
    mod.markInstalled("background-removal", "1.0.0", []);
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    writeFileSync(installedPath, JSON.stringify({ bundles: {} }));
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    mod.recoverInterruptedInstalls();
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
  });

  it("deletes staging-{bundleId}/ directories", () => {
    const staging = join(aiDir, "staging-ocr");
    mkdirSync(staging, { recursive: true });
    writeFileSync(join(staging, "somefile"), "data");
    mod.recoverInterruptedInstalls();
    expect(existsSync(staging)).toBe(false);
  });

  it("deletes multiple staging directories", () => {
    mkdirSync(join(aiDir, "staging-ocr"), { recursive: true });
    mkdirSync(join(aiDir, "staging-upscale-enhance"), { recursive: true });
    mod.recoverInterruptedInstalls();
    expect(existsSync(join(aiDir, "staging-ocr"))).toBe(false);
    expect(existsSync(join(aiDir, "staging-upscale-enhance"))).toBe(false);
  });

  it.each(["EPERM", "EACCES"])(
    "keeps recovery pending and logs when a staging-* directory cannot be removed (%s) (#1594)",
    (code) => {
      const staging = join(aiDir, "staging-ocr");
      mkdirSync(staging, { recursive: true });
      fsFaults.denyRecursiveRemovePath = staging;
      fsFaults.denyRecursiveRemoveCode = code;
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
      try {
        expect(mod.recoverInterruptedInstalls()).toBe(false);
        const logged = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
        expect(logged).toContain("staging-ocr");
        expect(logged).toContain(code);
        expect(existsSync(staging)).toBe(true);
      } finally {
        warn.mockRestore();
        fsFaults.denyRecursiveRemovePath = null;
      }
    },
  );

  it("continues past a staging-* directory it cannot remove (#1594)", () => {
    const stuck = join(aiDir, "staging-ocr");
    const removable = join(aiDir, "staging-upscale-enhance");
    mkdirSync(stuck, { recursive: true });
    mkdirSync(removable, { recursive: true });
    fsFaults.denyRecursiveRemovePath = stuck;
    try {
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      expect(existsSync(stuck)).toBe(true);
      expect(existsSync(removable)).toBe(false);
    } finally {
      fsFaults.denyRecursiveRemovePath = null;
    }
  });

  it("stays quiet when the AI directory disappears before the staging sweep (#1594)", () => {
    // A rolling upgrade can remove AI_DIR between the existence check and the
    // two staging sweeps. ENOENT there is expected, not a recovery failure.
    fsFaults.denyReaddirPath = aiDir;
    fsFaults.denyReaddirCode = "ENOENT";
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      expect(mod.recoverInterruptedInstalls()).toBe(true);
      const logged = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(logged).not.toContain("incomplete extractions");
    } finally {
      warn.mockRestore();
      fsFaults.denyReaddirPath = null;
    }
  });

  it("does not warn when AI_DIR does not exist at all (#1594)", async () => {
    vi.resetModules();
    const emptyTemp = mkdtempSync(join(tmpdir(), "snapotter-empty-"));
    process.env.DATA_DIR = emptyTemp;
    try {
      const freshMod = await import("../../../apps/api/src/lib/feature-status.js");
      const freshLogger = (await import("../../../apps/api/src/lib/logger.js")).logger;
      const warn = vi.spyOn(freshLogger, "warn").mockImplementation(() => {});
      expect(freshMod.recoverInterruptedInstalls()).toBe(true);
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    } finally {
      rmSync(emptyTemp, { recursive: true, force: true });
    }
  });

  it("deletes crash-stranded lock-owned import staging", () => {
    const offlineUpload = join(aiDir, ".offline-import-v2-abandoned");
    const legacyExtraction = join(aiDir, "import-abandoned");
    for (const directory of [offlineUpload, legacyExtraction]) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "payload"), "data");
    }

    expect(mod.recoverInterruptedInstalls()).toBe(true);

    expect(existsSync(offlineUpload)).toBe(false);
    expect(existsSync(legacyExtraction)).toBe(false);
  });

  it("age-gates pre-lock offline staging from older rolling replicas", () => {
    const legacyUpload = join(aiDir, ".offline-import-legacy-replica");
    mkdirSync(legacyUpload, { recursive: true });
    writeFileSync(join(legacyUpload, "payload"), "data");

    mod.recoverInterruptedInstalls();
    expect(existsSync(legacyUpload)).toBe(true);

    const stale = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(legacyUpload, stale, stale);
    mod.recoverInterruptedInstalls();
    expect(existsSync(legacyUpload)).toBe(false);
  });

  it("keeps recovery pending until orphaned import staging can be removed", () => {
    const offlineUpload = join(aiDir, ".offline-import-v2-permission-retry");
    mkdirSync(offlineUpload, { recursive: true });
    writeFileSync(join(offlineUpload, "payload"), "data");
    fsFaults.denyRecursiveRemovePath = offlineUpload;

    expect(mod.recoverInterruptedInstalls()).toBe(false);
    expect(existsSync(offlineUpload)).toBe(true);

    fsFaults.denyRecursiveRemovePath = null;
    expect(mod.recoverInterruptedInstalls()).toBe(true);
    expect(existsSync(offlineUpload)).toBe(false);
  });

  it("logs the entry and errno when orphaned import staging can't be removed (#1565)", () => {
    const offlineUpload = join(aiDir, ".offline-import-v2-logged-failure");
    mkdirSync(offlineUpload, { recursive: true });
    fsFaults.denyRecursiveRemovePath = offlineUpload;
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      const logged = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(logged).toContain(".offline-import-v2-logged-failure");
      expect(logged).toContain("EPERM");
      expect(existsSync(offlineUpload)).toBe(true);

      // Startup recovery retries every few seconds; the same stuck entry and
      // errno must not be warned about again on each attempt.
      const warnsForEntry = () =>
        warn.mock.calls.filter((call) =>
          call.map(String).join(" ").includes(".offline-import-v2-logged-failure"),
        ).length;
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      expect(warnsForEntry()).toBe(1);
    } finally {
      warn.mockRestore();
      fsFaults.denyRecursiveRemovePath = null;
    }
  });

  it("logs the errno when the AI directory can't be listed for import staging (#1565)", () => {
    fsFaults.denyReaddirPath = aiDir;
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      const logged = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(logged).toContain("interrupted import staging");
      expect(logged).toContain("EPERM");
    } finally {
      warn.mockRestore();
      fsFaults.denyReaddirPath = null;
    }
  });

  it("does NOT delete non-staging directories", () => {
    const venvDir = join(aiDir, "venv");
    mkdirSync(venvDir, { recursive: true });
    writeFileSync(join(venvDir, "file"), "data");
    mod.recoverInterruptedInstalls();
    expect(existsSync(venvDir)).toBe(true);
  });

  it("deletes stale download files in staging/", () => {
    const staging = join(aiDir, "staging");
    mkdirSync(staging, { recursive: true });
    writeFileSync(join(staging, "bundle.tar.gz.partial"), "partial");
    writeFileSync(join(staging, "bundle.tar.gz.meta"), '{"bytesDownloaded":0}');
    mod.recoverInterruptedInstalls();
    expect(existsSync(join(staging, "bundle.tar.gz.partial"))).toBe(false);
    expect(existsSync(join(staging, "bundle.tar.gz.meta"))).toBe(false);
  });

  it("deletes orphaned .tar.gz in staging when bundle not installed", () => {
    const staging = join(aiDir, "staging");
    mkdirSync(staging, { recursive: true });
    writeFileSync(join(staging, "background-removal-amd64-gpu.tar.gz"), "tar-data");
    mod.recoverInterruptedInstalls();
    expect(existsSync(join(staging, "background-removal-amd64-gpu.tar.gz"))).toBe(false);
  });

  it.each(["EPERM", "EACCES"])(
    "keeps recovery pending and logs when a staging/ download file cannot be removed (%s) (#1594)",
    (code) => {
      const staging = join(aiDir, "staging");
      mkdirSync(staging, { recursive: true });
      const partial = join(staging, "bundle.tar.gz.partial");
      writeFileSync(partial, "partial");
      fsFaults.denyUnlinkPath = partial;
      fsFaults.denyUnlinkCode = code;
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
      try {
        expect(mod.recoverInterruptedInstalls()).toBe(false);
        const logged = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
        expect(logged).toContain("bundle.tar.gz.partial");
        expect(logged).toContain(code);
        expect(existsSync(partial)).toBe(true);
      } finally {
        warn.mockRestore();
        fsFaults.denyUnlinkPath = null;
      }
    },
  );

  it("continues past a staging/ download file it cannot remove (#1594)", () => {
    const staging = join(aiDir, "staging");
    mkdirSync(staging, { recursive: true });
    const stuck = join(staging, "first.tar.gz.partial");
    const removable = join(staging, "second.tar.gz.partial");
    writeFileSync(stuck, "partial");
    writeFileSync(removable, "partial");
    fsFaults.denyUnlinkPath = stuck;
    try {
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      expect(existsSync(stuck)).toBe(true);
      expect(existsSync(removable)).toBe(false);
    } finally {
      fsFaults.denyUnlinkPath = null;
    }
  });

  it("keeps recovery pending and logs when staging/ cannot be listed (#1594)", () => {
    const staging = join(aiDir, "staging");
    mkdirSync(staging, { recursive: true });
    fsFaults.denyReaddirPath = staging;
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      expect(mod.recoverInterruptedInstalls()).toBe(false);
      const logged = warn.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(logged).toContain(staging);
      expect(logged).toContain("EPERM");
    } finally {
      warn.mockRestore();
      fsFaults.denyReaddirPath = null;
    }
  });
});

describe("Composite state - getFeatureStates", () => {
  it("keeps DATA_DIR authoritative when AI_DATA_DIR is also present", async () => {
    const customAiDir = join(tempDir, "custom-ai");
    process.env.AI_DATA_DIR = customAiDir;
    vi.resetModules();
    const customRootMod = await import("../../../apps/api/src/lib/feature-status.js");

    ocrRuntime.getCapability.mockClear();
    expect(customRootMod.getAiDir()).toBe(aiDir);
    expect(customRootMod.isFeatureInstalled("ocr")).toBe(false);
    expect(ocrRuntime.getCapability).toHaveBeenLastCalledWith({ aiDataDir: aiDir });
  });

  it("all bundles not_installed when installed.json is empty", () => {
    const states = mod.getFeatureStates();
    for (const state of states) {
      expect(state.status).toBe("not_installed");
    }
    expect(states.length).toBe(10);
  });

  it("exposes pendingPublication only for bundles the manifest marks pending", () => {
    writeTestManifest({
      "blip-image-captioning": { models: [], pendingPublication: true },
      "background-removal": { models: [] },
    });

    const states = mod.getFeatureStates();
    expect(states.find((state) => state.id === "blip-image-captioning")?.pendingPublication).toBe(
      true,
    );
    expect(states.find((state) => state.id === "background-removal")?.pendingPublication).toBe(
      undefined,
    );
  });

  it("bounds and flattens local bundle version labels", () => {
    mod.markInstalled("background-removal", `3.5.0\u202e\n${"v".repeat(500)}`, ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": { models: [{ id: "u2net", path: "u2net.onnx" }] },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(100));
    mod.invalidateCache();

    const backgroundRemoval = mod
      .getFeatureStates()
      .find((state) => state.id === "background-removal");

    const expected = `3.5.0 ${"v".repeat(58)}`;
    expect(backgroundRemoval?.installedVersion).toBe(expected);
    expect(backgroundRemoval?.localInstalledVersion).toBe(expected);
  });

  it("installed bundle with valid models returns installed with version", () => {
    mod.markInstalled("background-removal", "3.5.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": { models: [{ id: "u2net", path: "u2net.onnx" }] },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(100));
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const backgroundRemoval = states.find((s) => s.id === "background-removal");
    expect(backgroundRemoval?.status).toBe("installed");
    expect(backgroundRemoval?.installedVersion).toBe("3.5.0");
  });

  it("does not treat a legacy OCR ledger entry as a healthy accurate runtime", () => {
    mod.markInstalled("ocr", "2.1.0", ["legacy-paddle-model"]);

    expect(mod.isFeatureInstalled("ocr")).toBe(false);
    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "not_installed",
      installedVersion: null,
      compatibility: "compatible",
      compatibilityReason: "descriptor-missing",
      healthyGeneration: null,
      availableQualities: ["fast"],
    });
  });

  it("derives installed OCR state and accurate qualities from the healthy v3 descriptor", () => {
    ocrRuntime.getCapability.mockReturnValue({
      available: true,
      status: "ready",
      qualities: ["balanced", "best"],
      providers: ["CPUExecutionProvider"],
      descriptor: {
        generation: "ocr-3.0.0-cpu",
        artifact: {
          version: "3.0.0",
          target: process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312",
        },
      },
    });
    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          ocr: {
            models: [],
            archives: {
              [process.arch === "arm64" ? "arm64-cpu" : "amd64-gpu"]: {
                compressedSize: 293_000_000,
                extractedSize: 626_000_000,
              },
            },
          },
        },
      }),
    );

    expect(mod.isFeatureInstalled("ocr")).toBe(true);
    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "installed",
      installedVersion: "3.0.0",
      compatibility: "compatible",
      compatibilityReason: null,
      selectedTarget: process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312",
      missingDownloadBytes: 0,
      installedBytes: 626_000_000,
      healthyGeneration: "ocr-3.0.0-cpu",
      availableQualities: ["fast", "balanced", "best"],
    });
  });

  it("bounds and flattens local OCR runtime version labels", () => {
    ocrRuntime.getCapability.mockReturnValue({
      available: true,
      status: "ready",
      qualities: ["balanced", "best"],
      providers: ["CPUExecutionProvider"],
      descriptor: {
        generation: "ocr-3.0.0-cpu",
        artifact: {
          version: `3.0.0\u202e\n${"x".repeat(500)}`,
          target: process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312",
        },
      },
    });
    writeTestManifest({ ocr: { models: [] } });

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    const expected = `3.0.0 ${"x".repeat(58)}`;
    expect(ocr?.installedVersion).toBe(expected);
    expect(ocr?.localInstalledVersion).toBe(expected);
    expect(JSON.stringify(ocr)).not.toContain("x".repeat(100));
    expect(JSON.stringify(ocr)).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  it("drops a control-only local OCR runtime version label", () => {
    ocrRuntime.getCapability.mockReturnValue({
      available: true,
      status: "ready",
      qualities: ["balanced", "best"],
      providers: ["CPUExecutionProvider"],
      descriptor: {
        generation: "ocr-3.0.0-cpu",
        artifact: {
          version: "\u202e\u200b\n",
          target: process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312",
        },
      },
    });
    writeTestManifest({ ocr: { models: [] } });

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr?.installedVersion).toBeNull();
    expect(ocr?.localInstalledVersion).toBeNull();
  });

  it("surfaces a corrupt v3 descriptor as an OCR health error", () => {
    ocrRuntime.getCapability.mockReturnValue({
      available: false,
      status: "invalid",
      reason: "descriptor-invalid",
      qualities: [],
      providers: [],
    });
    ocrRuntime.hasDescriptor.mockReturnValue(true);

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "error",
      compatibility: "invalid",
      compatibilityReason: "descriptor-invalid",
      healthyGeneration: null,
      availableQualities: ["fast"],
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
    });
    expect(ocr?.error).toMatch(/descriptor.*invalid/i);
  });

  it("keeps a stale incompatible artifact repairable on a supported host", () => {
    const target = process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312";
    ocrRuntime.getCapability.mockReturnValue({
      available: false,
      status: "incompatible",
      reason: "artifact-incompatible",
      qualities: [],
      providers: [],
    });
    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          ocr: {
            models: [],
            targets: {
              [target]: {
                compressedSizeEstimate: 293_502_277,
                extractedSizeEstimate: 656_408_576,
              },
            },
          },
        },
      }),
    );

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "error",
      compatibility: "compatible",
      compatibilityReason: "artifact-incompatible",
      selectedTarget: target,
      missingDownloadBytes: 293_502_277,
      availableQualities: ["fast"],
    });
  });

  it("reports unsupported OCR hosts without inventing a selected target", () => {
    ocrRuntime.selectTarget.mockReturnValue(null);
    ocrRuntime.getCapability.mockReturnValue({
      available: false,
      status: "incompatible",
      reason: "unsupported-host",
      qualities: [],
      providers: [],
    });

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "error",
      compatibility: "incompatible",
      compatibilityReason: "unsupported-host",
      selectedTarget: null,
      missingDownloadBytes: null,
      availableQualities: ["fast"],
      localInstallPresent: false,
      localInstallBlocked: true,
    });
  });

  it("reports signed-manifest memory incompatibility before an accurate runtime download", () => {
    const target = process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312";
    ocrRuntime.getEffectiveMemory.mockReturnValue(3 * 1024 ** 3);
    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          ocr: {
            models: [],
            targets: {
              [target]: {
                compressedSizeEstimate: 217_000_000,
                extractedSizeEstimate: 429_000_000,
                minimumMemoryBytes: 4 * 1024 ** 3,
              },
            },
          },
        },
      }),
    );

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "not_installed",
      compatibility: "incompatible",
      compatibilityReason: "insufficient-memory",
      selectedTarget: target,
      missingDownloadBytes: null,
      requiredMemoryBytes: 4 * 1024 ** 3,
      effectiveMemoryBytes: 3 * 1024 ** 3,
      availableQualities: ["fast"],
    });
    expect(ocr?.error).toMatch(/4 GiB.*3 GiB.*Fast OCR remains available/i);
  });

  it("reports configured memory when an installed OCR runtime becomes incompatible", () => {
    const target = process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312";
    ocrRuntime.getCapability.mockReturnValue({
      available: false,
      status: "incompatible",
      reason: "insufficient-memory",
      qualities: [],
      providers: [],
    });
    ocrRuntime.getEffectiveMemory.mockReturnValue(3 * 1024 ** 3);
    writeFileSync(
      join(tempDir, "feature-manifest.json"),
      JSON.stringify({
        bundles: {
          ocr: {
            models: [],
            targets: {
              [target]: {
                compressedSizeEstimate: 217_000_000,
                extractedSizeEstimate: 429_000_000,
                minimumMemoryBytes: 4 * 1024 ** 3,
              },
            },
          },
        },
      }),
    );

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "error",
      compatibility: "incompatible",
      compatibilityReason: "insufficient-memory",
      selectedTarget: target,
      requiredMemoryBytes: 4 * 1024 ** 3,
      effectiveMemoryBytes: 3 * 1024 ** 3,
      availableQualities: ["fast"],
    });
    expect(ocr?.error).toMatch(/4 GiB.*3 GiB.*Fast OCR remains available/i);
  });

  it("keeps Fast available when the container memory controller cannot be inspected", async () => {
    const unreadable = new Error(
      "unable to read the process cgroup memory capacity from /sys/fs/cgroup/memory.max",
      { cause: new Error("EACCES: permission denied") },
    );
    ocrRuntime.getEffectiveMemory.mockImplementation(() => {
      throw unreadable;
    });
    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      status: "not_installed",
      compatibility: "incompatible",
      compatibilityReason: "memory-capacity-unknown",
      effectiveMemoryBytes: null,
      missingDownloadBytes: null,
      availableQualities: ["fast"],
    });
    expect(ocr?.error).toMatch(/cannot safely determine.*memory.*Fast OCR remains available/i);

    // The UI message is fixed; the cause goes to the log, once, not per poll (#1501).
    mod.getFeatureStates();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      { err: unreadable },
      "[ocr-runtime] Accurate OCR can't be offered: this container's memory limit couldn't be read",
    );

    // A different cause logs right away, even with the same message.
    ocrRuntime.getEffectiveMemory.mockImplementation(() => {
      throw new Error(unreadable.message, { cause: new Error("EIO: i/o error") });
    });
    mod.getFeatureStates();
    expect(warn).toHaveBeenCalledTimes(2);

    // A read that works in between clears it, so the next failure logs again.
    ocrRuntime.getEffectiveMemory.mockReturnValue(8 * 1024 ** 3);
    mod.getFeatureStates();
    ocrRuntime.getEffectiveMemory.mockImplementation(() => {
      throw unreadable;
    });
    mod.getFeatureStates();
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it.each([
    [
      "the runtime check already reported it",
      {
        available: false,
        status: "incompatible",
        reason: "memory-capacity-unknown",
        qualities: [],
        providers: [],
      },
    ],
    [
      "Accurate OCR is installed and working",
      {
        available: true,
        status: "ready",
        qualities: ["balanced", "best"],
        providers: ["CPUExecutionProvider"],
        descriptor: {
          generation: "ocr-3.0.0-cpu",
          artifact: {
            version: "3.0.0",
            // A target, so feature status does run its own memory read here.
            target: process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312",
          },
        },
      },
    ],
  ])(
    "leaves the memory failure to the runtime check when %s (#1501)",
    async (_label, capability) => {
      // Only a missing runtime makes the preflight decide what the UI shows, so
      // only then is its read worth a line; otherwise it's a duplicate or noise.
      ocrRuntime.getCapability.mockReturnValue(capability);
      ocrRuntime.getEffectiveMemory.mockImplementation(() => {
        throw new Error("unable to read the process cgroup memory capacity from /proc/self/cgroup");
      });
      const { logger } = await import("../../../apps/api/src/lib/logger.js");
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
      onTestFinished(() => warn.mockRestore());

      mod.getFeatureStates();

      expect(warn).not.toHaveBeenCalled();
    },
  );

  it("lock held for bundle returns installing", () => {
    mod.acquireInstallLock("ocr");
    const states = mod.getFeatureStates();
    const ocr = states.find((s) => s.id === "ocr");
    expect(ocr?.status).toBe("installing");
  });

  it("lock held + progress set returns installing with progress data", () => {
    mod.acquireInstallLock("ocr");
    mod.setInstallProgress("ocr", { percent: 42, stage: "downloading" }, null);
    const states = mod.getFeatureStates();
    const ocr = states.find((s) => s.id === "ocr");
    expect(ocr?.status).toBe("installing");
    expect(ocr?.progress).toEqual({ percent: 42, stage: "downloading" });
  });

  it("carries a download frame's byte counts through to the feature state", () => {
    // #1050: a reload recovers the install from this state, and the ETA needs
    // the byte counts that came with the frame.
    mod.acquireInstallLock("ocr");
    mod.setInstallProgress(
      "ocr",
      { percent: 42, stage: "Downloading... 1.2 GB", bytes: 1_200, total: 4_000 },
      null,
    );
    const ocr = mod.getFeatureStates().find((s) => s.id === "ocr");
    expect(ocr?.progress).toEqual({
      percent: 42,
      stage: "Downloading... 1.2 GB",
      bytes: 1_200,
      total: 4_000,
    });
  });

  it("lock held + progress with error returns error with message", () => {
    mod.acquireInstallLock("ocr");
    mod.setInstallProgress("ocr", { percent: 80, stage: "verifying" }, "Checksum mismatch");
    const states = mod.getFeatureStates();
    const ocr = states.find((s) => s.id === "ocr");
    expect(ocr?.status).toBe("error");
    expect(ocr?.error).toBe("Checksum mismatch");
  });

  it("installed bundle + missing model returns error with model error", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": { models: [{ id: "u2net", path: "u2net.onnx" }] },
    });
    mod.invalidateCache();
    const states = mod.getFeatureStates();
    const backgroundRemoval = states.find((s) => s.id === "background-removal");
    expect(backgroundRemoval?.status).toBe("error");
    expect(backgroundRemoval?.error).toContain("u2net.onnx");
  });

  it("not installed + stale error progress returns error", () => {
    mod.setInstallProgress("ocr", null, "Install failed: disk full");
    const states = mod.getFeatureStates();
    const ocr = states.find((s) => s.id === "ocr");
    expect(ocr?.status).toBe("error");
    expect(ocr?.error).toBe("Install failed: disk full");
  });

  it("reports a queued bundle as status 'queued'", async () => {
    // The queue is a leaf module feature-status imports FROM; enqueue via the
    // same (freshly reset) instance so getFeatureStates sees it.
    const queue = await import("../../../apps/api/src/lib/feature-install-queue.js");
    queue.enqueue({ bundleId: "ocr", jobId: "job-queued", mutationEpoch: "initial" });
    try {
      const states = mod.getFeatureStates();
      const ocr = states.find((s) => s.id === "ocr");
      expect(ocr?.status).toBe("queued");
      // Bundles not in the queue stay not_installed.
      const face = states.find((s) => s.id === "face-detection");
      expect(face?.status).toBe("not_installed");
    } finally {
      queue.resetQueueState();
    }
  });

  it("the currently-installing (lock) bundle takes precedence over queued", async () => {
    const queue = await import("../../../apps/api/src/lib/feature-install-queue.js");
    // ocr holds the lock (active install); face-detection is queued behind it.
    mod.acquireInstallLock("ocr");
    queue.enqueue({ bundleId: "face-detection", jobId: "job-2", mutationEpoch: "initial" });
    try {
      const states = mod.getFeatureStates();
      expect(states.find((s) => s.id === "ocr")?.status).toBe("installing");
      expect(states.find((s) => s.id === "face-detection")?.status).toBe("queued");
    } finally {
      queue.resetQueueState();
      mod.releaseInstallLock();
    }
  });

  it("each result has correct shape", () => {
    mod.markInstalled("ocr", "1.0.0", []);
    const states = mod.getFeatureStates();
    for (const state of states) {
      expect(state).toHaveProperty("id");
      expect(state).toHaveProperty("name");
      expect(state).toHaveProperty("description");
      expect(state).toHaveProperty("status");
      expect(state).toHaveProperty("installedVersion");
      expect(state).toHaveProperty("estimatedSize");
      expect(state).toHaveProperty("enablesTools");
      expect(state).toHaveProperty("progress");
      expect(state).toHaveProperty("error");
      expect(state.localInstallPresent).toBe(false);
      expect(typeof state.localInstallBlocked).toBe("boolean");
      expect(Array.isArray(state.enablesTools)).toBe(true);
    }

    const ocr = states.find((state) => state.id === "ocr");
    expect(ocr).toHaveProperty("compatibility");
    expect(ocr).toHaveProperty("compatibilityReason");
    expect(ocr).toHaveProperty("selectedTarget");
    expect(ocr).toHaveProperty("missingDownloadBytes");
    expect(ocr).toHaveProperty("healthyGeneration");
    expect(ocr).toHaveProperty("availableQualities");

    const faceDetection = states.find((state) => state.id === "face-detection");
    expect(faceDetection).not.toHaveProperty("compatibility");
    expect(faceDetection).not.toHaveProperty("availableQualities");
  });

  it("surfaces real per-arch download/on-disk sizes from the manifest", () => {
    // Write a manifest carrying archives for both arches; the API should
    // surface the entry matching this host's arch.
    const arch = process.arch === "arm64" ? "arm64-cpu" : "amd64-gpu";
    const other = arch === "arm64-cpu" ? "amd64-gpu" : "arm64-cpu";
    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          ocr: {
            models: [],
            archives: {
              [arch]: { compressedSize: 5_930_000_000, extractedSize: 9_370_000_000 },
              [other]: { compressedSize: 1, extractedSize: 2 },
            },
          },
          // extractedSize omitted / 0 must surface as null, not 0.
          "background-removal": {
            models: [],
            archives: { [arch]: { compressedSize: 4_810_000_000, extractedSize: 0 } },
          },
        },
      }),
    );
    const states = mod.getFeatureStates();
    const ocr = states.find((s) => s.id === "ocr");
    expect(ocr?.downloadBytes).toBe(5_930_000_000);
    expect(ocr?.installedBytes).toBe(9_370_000_000);
    const rembg = states.find((s) => s.id === "background-removal");
    expect(rembg?.downloadBytes).toBe(4_810_000_000);
    expect(rembg?.installedBytes).toBeNull();
    // A bundle with no archives entry surfaces both as null (not undefined/0).
    const transcription = states.find((s) => s.id === "transcription");
    expect(transcription?.downloadBytes).toBeNull();
    expect(transcription?.installedBytes).toBeNull();
  });

  it("surfaces v3 OCR target estimates before release archive metadata exists", () => {
    const target = process.arch === "arm64" ? "linux-arm64-cpu-py312" : "linux-amd64-cpu-py312";
    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          ocr: {
            models: [],
            targets: {
              [target]: {
                compressedSizeEstimate: 293_502_277,
                extractedSizeEstimate: 656_408_576,
              },
            },
          },
        },
      }),
    );

    const ocr = mod.getFeatureStates().find((state) => state.id === "ocr");

    expect(ocr).toMatchObject({
      selectedTarget: target,
      downloadBytes: 293_502_277,
      installedBytes: 656_408_576,
      missingDownloadBytes: 293_502_277,
    });
  });
});

describe("auto-repair state transition (install endpoint logic)", () => {
  it("markUninstalled clears stale entry when models are broken, allowing reinstall", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx" }],
      },
    });
    mod.invalidateCache();

    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    const modelError = mod.verifyBundleModels("background-removal");
    expect(modelError).not.toBeNull();

    mod.markUninstalled("background-removal");
    expect(mod.isFeatureInstalled("background-removal")).toBe(false);
  });

  it("does not clear entry when models are healthy", () => {
    mod.markInstalled("background-removal", "1.0.0", ["u2net.onnx"]);
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx" }],
      },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(1024));
    mod.invalidateCache();

    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
    const modelError = mod.verifyBundleModels("background-removal");
    expect(modelError).toBeNull();
    expect(mod.isFeatureInstalled("background-removal")).toBe(true);
  });
});

describe("verifyBundleModels", () => {
  it("returns null when all models exist and meet minSize", () => {
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx", minSize: 10 }],
      },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(1024));
    expect(mod.verifyBundleModels("background-removal")).toBeNull();
  });

  it("returns error string when model file is missing", () => {
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx" }],
      },
    });
    const result = mod.verifyBundleModels("background-removal");
    expect(result).toBe("Missing model file: u2net.onnx");
  });

  it("returns error string when model file is undersized", () => {
    writeTestManifest({
      "background-removal": {
        models: [{ id: "u2net", path: "u2net.onnx", minSize: 1000 }],
      },
    });
    writeFileSync(join(modelsDir, "u2net.onnx"), Buffer.alloc(10));
    const result = mod.verifyBundleModels("background-removal");
    expect(result).toContain("undersized");
  });

  it("returns null when manifest is missing", () => {
    expect(mod.verifyBundleModels("background-removal")).toBeNull();
  });

  it("returns null when bundle not in manifest", () => {
    writeTestManifest({ "some-other-bundle": { models: [] } });
    expect(mod.verifyBundleModels("background-removal")).toBeNull();
  });
});

describe("ensureAiDirs", () => {
  it("creates AI directories when the manifest exists and DATA_DIR is writable", () => {
    writeTestManifest({});
    mod.ensureAiDirs();
    expect(existsSync(join(aiDir, "venv"))).toBe(true);
    expect(existsSync(modelsDir)).toBe(true);
    expect(existsSync(join(aiDir, "pip-cache"))).toBe(true);
  });

  it("warns instead of throwing when DATA_DIR is uncreatable", async () => {
    // Point DATA_DIR below a regular file so mkdir fails (ENOTDIR), the same
    // failure class as the default /data on a sealed macOS root (ENOENT).
    const blocker = join(tempDir, "blocker");
    writeFileSync(blocker, "not a directory");
    process.env.DATA_DIR = join(blocker, "data");
    writeTestManifest({});
    vi.resetModules();
    mod = await import("../../../apps/api/src/lib/feature-status.js");
    logger = (await import("../../../apps/api/src/lib/logger.js")).logger;

    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    expect(() => mod.ensureAiDirs()).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Cannot create AI directories"));
    errorSpy.mockRestore();
  });

  // /.dockerenv always exists inside the test container, which makes
  // isManagedAiEnvironment() true regardless of the manifest path; skip there.
  it.skipIf(existsSync("/.dockerenv"))(
    "is a no-op outside managed environments (no manifest, no /.dockerenv)",
    async () => {
      process.env.FEATURE_MANIFEST_PATH = join(tempDir, "missing-manifest.json");
      process.env.DATA_DIR = join(tempDir, "fresh-data");
      vi.resetModules();
      mod = await import("../../../apps/api/src/lib/feature-status.js");

      mod.ensureAiDirs();
      expect(existsSync(join(tempDir, "fresh-data"))).toBe(false);
    },
  );
});

describe("importBundleArchive fixups and smoke verification (#1237)", () => {
  function setupFakeVenv(
    options: {
      pipBehavior?: "ok" | "fail-stderr" | "fail-stdout" | "fail-empty";
      failImport?: string;
      // The fake interpreter kills itself with this signal, silently, at this step.
      killAt?: {
        step: "sysconfig" | "pip-install" | "pip-uninstall" | "import";
        signal: "KILL" | "TERM";
      };
    } = {},
  ): { venvPath: string; sitePackagesDir: string } {
    const venvPath = join(aiDir, "venv");
    const rawSitePackagesDir = join(venvPath, "lib", "python3.12", "site-packages");
    mkdirSync(rawSitePackagesDir, { recursive: true });
    mkdirSync(join(venvPath, "bin"), { recursive: true });
    const sitePackagesDir = realpathSync(rawSitePackagesDir);

    const pipMode = options.pipBehavior ?? "ok";
    const failMod = options.failImport ?? "";
    const killLine = (step: NonNullable<typeof options.killAt>["step"]) =>
      options.killAt?.step === step ? [`    kill -${options.killAt.signal} $$`] : [];
    const script = [
      "#!/bin/sh",
      'case "$*" in',
      "  *sysconfig*)",
      ...killLine("sysconfig"),
      `    echo ${JSON.stringify(sitePackagesDir)}`,
      "    exit 0",
      "    ;;",
      "  *-m\\ pip\\ install*)",
      ...killLine("pip-install"),
      pipMode === "ok"
        ? `    mkdir -p ${JSON.stringify(join(sitePackagesDir, "nccl_fixup"))}; printf '# installed by pip\\n' > ${JSON.stringify(join(sitePackagesDir, "nccl_fixup", "__init__.py"))}; exit 0`
        : pipMode === "fail-stderr"
          ? "    echo 'ERROR: fake_nccl-1.0.0-cp312-linux_x86_64.whl is not a supported wheel on this platform.' >&2; exit 1"
          : pipMode === "fail-stdout"
            ? "    echo 'ERROR: No matching distribution found for fake_nccl'; exit 1"
            : "    exit 2",
      "    ;;",
      "  *-m\\ pip\\ uninstall*)",
      ...killLine("pip-uninstall"),
      `    rm -rf ${JSON.stringify(join(sitePackagesDir, "nccl_fixup"))}`,
      "    exit 0",
      "    ;;",
      "  *import*)",
      ...killLine("import"),
      failMod
        ? `    case "$*" in *"import ${failMod}"*) echo "ImportError: libnccl.so.2: cannot open shared object file for ${failMod}" >&2; exit 1 ;; esac`
        : "    :",
      '    for arg in "$@"; do',
      '      case "$arg" in',
      "        import\\ *)",
      "          mod=$(printf '%s' \"$arg\" | sed 's/^import //')",
      `          if [ ! -d "${sitePackagesDir}/$mod" ] && [ ! -f "${sitePackagesDir}/$mod.py" ]; then`,
      "            echo \"ModuleNotFoundError: No module named '$mod'\" >&2",
      "            exit 1",
      "          fi",
      "          ;;",
      "      esac",
      "    done",
      "    exit 0",
      "    ;;",
      "esac",
      "exit 0",
      "",
    ].join("\n");

    const binPy = join(venvPath, "bin", "python3");
    writeFileSync(binPy, script);
    chmodSync(binPy, 0o755);
    return { venvPath, sitePackagesDir };
  }

  async function createTestArchive(options: {
    bundleId?: string;
    version?: string;
    models?: Record<string, string>;
    sitePackages?: Record<string, string>;
    fixups?: Record<string, string>;
  }): Promise<string> {
    const { createRequire } = await import("node:module");
    const apiRequire = createRequire(join(process.cwd(), "apps/api/package.json"));
    const tar = apiRequire("tar") as {
      create: (
        opts: { gzip: boolean; file: string; cwd: string },
        files: string[],
      ) => Promise<void>;
    };

    const buildDir = mkdtempSync(join(tempDir, "bundle-src-"));
    const bundleId = options.bundleId ?? "face-detection";
    const version = options.version ?? "2.0.0-test";
    const modelEntries = options.models ?? { "mediapipe/face.tflite": "model-weights" };

    writeFileSync(
      join(buildDir, "bundle.json"),
      JSON.stringify({
        bundleId,
        version,
        models: Object.keys(modelEntries),
      }),
    );

    for (const [rel, content] of Object.entries(modelEntries)) {
      const full = join(buildDir, "models", rel);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, content);
    }

    if (options.sitePackages) {
      for (const [rel, content] of Object.entries(options.sitePackages)) {
        const full = join(buildDir, "site-packages", rel);
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, content);
      }
    }

    if (options.fixups) {
      for (const [rel, content] of Object.entries(options.fixups)) {
        const full = join(buildDir, "fixups", rel);
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, content);
      }
    }

    const tarPath = join(
      tempDir,
      `archive-${Date.now()}-${Math.random().toString(16).slice(2)}.tar.gz`,
    );
    await tar.create({ gzip: true, file: tarPath, cwd: buildDir }, ["."]);
    return tarPath;
  }

  it("fails with ImportValidationError and leaves no models or site-packages behind when a fixup wheel fails to install", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "fail-stderr" });
    mkdirSync(join(sitePackagesDir, "mediapipe"), { recursive: true });
    writeFileSync(join(sitePackagesDir, "mediapipe", "__init__.py"), "# existing v1");

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# new v2",
        "extra_pkg/__init__.py": "# extra",
      },
      fixups: {
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "bad-wheel",
      },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/fake_nccl.*not a supported wheel/i);

    expect(mod.isFeatureInstalled("face-detection")).toBe(false);
    expect(existsSync(join(modelsDir, "mediapipe", "face.tflite"))).toBe(false);
    expect(existsSync(join(sitePackagesDir, "extra_pkg"))).toBe(false);
    expect(readFileSync(join(sitePackagesDir, "mediapipe", "__init__.py"), "utf-8")).toBe(
      "# existing v1",
    );
    expect(existsSync(join(aiDir, "venv.writing"))).toBe(false);
  });

  it("fails with ImportValidationError naming the module and stderr and rolls back when a smokeImports module fails", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok", failImport: "mediapipe" });
    mkdirSync(join(sitePackagesDir, "existing_pkg"), { recursive: true });
    writeFileSync(join(sitePackagesDir, "existing_pkg", "__init__.py"), "# keep me");

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# broken c-ext",
        "existing_pkg/__init__.py": "# overwritten by bundle",
      },
      fixups: {
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes",
      },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/mediapipe/);
    expect((err as Error).message).toMatch(/libnccl\.so\.2/);

    expect(mod.isFeatureInstalled("face-detection")).toBe(false);
    expect(existsSync(join(modelsDir, "mediapipe", "face.tflite"))).toBe(false);
    expect(existsSync(join(sitePackagesDir, "mediapipe"))).toBe(false);
    expect(existsSync(join(sitePackagesDir, "nccl_fixup"))).toBe(false);
    expect(readFileSync(join(sitePackagesDir, "existing_pkg", "__init__.py"), "utf-8")).toBe(
      "# keep me",
    );
  });

  it("ignores AppleDouble dotfile wheels in fixups/ and succeeds when fixups and smokeImports pass", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok" });

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe", "nccl_fixup"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# ok",
      },
      fixups: {
        "._fake_nccl-1.0.0-cp312-linux_x86_64.whl": "appledouble-junk",
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "valid-wheel",
      },
    });

    // If the ._fake_nccl dotfile were passed to pip, pkgName would be "._fake_nccl"
    // or if no real wheel ran, nccl_fixup would be missing and smokeImports would fail.
    const result = await mod.importBundleArchive(createReadStream(tarPath));
    expect(result.bundleId).toBe("face-detection");
    expect(mod.isFeatureInstalled("face-detection")).toBe(true);
    expect(existsSync(join(modelsDir, "mediapipe", "face.tflite"))).toBe(true);
    expect(existsSync(join(sitePackagesDir, "mediapipe", "__init__.py"))).toBe(true);
    expect(existsSync(join(sitePackagesDir, "nccl_fixup", "__init__.py"))).toBe(true);
  });

  it("honors SNAPOTTER_SKIP_INSTALL_SMOKE=1 for offline bundle imports", async () => {
    const { createReadStream } = await import("node:fs");
    setupFakeVenv({ pipBehavior: "ok", failImport: "mediapipe" });

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# skipped smoke check",
      },
    });

    await expect(mod.importBundleArchive(createReadStream(tarPath))).rejects.toThrow(
      mod.ImportValidationError,
    );
    expect(mod.isFeatureInstalled("face-detection")).toBe(false);

    process.env.SNAPOTTER_SKIP_INSTALL_SMOKE = "1";
    try {
      const result = await mod.importBundleArchive(createReadStream(tarPath));
      expect(result.bundleId).toBe("face-detection");
      expect(mod.isFeatureInstalled("face-detection")).toBe(true);
    } finally {
      delete process.env.SNAPOTTER_SKIP_INSTALL_SMOKE;
    }
  });

  it("fails before moving models or spawning pip when a fixups-only archive targets a venv with no interpreter", async () => {
    const { createReadStream } = await import("node:fs");
    mkdirSync(join(aiDir, "venv"), { recursive: true });

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      fixups: {
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes",
      },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/could not be queried/i);
    expect(mod.isFeatureInstalled("face-detection")).toBe(false);
    expect(existsSync(join(modelsDir, "mediapipe", "face.tflite"))).toBe(false);
  });

  it("reports a timeout and rolls back site-packages when a fixup wheel pip install times out", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok" });
    childProcessFaults.nextPipInstallTimeout = true;

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# staged",
      },
      fixups: {
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes",
      },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/Timed out while installing fixup wheel.*fake_nccl/i);
    expect(mod.isFeatureInstalled("face-detection")).toBe(false);
    expect(existsSync(join(modelsDir, "mediapipe", "face.tflite"))).toBe(false);
    expect(existsSync(join(sitePackagesDir, "mediapipe"))).toBe(false);
  });

  it("surfaces pip stdout or exit status when fixup wheel install fails without stderr", async () => {
    const { createReadStream } = await import("node:fs");
    setupFakeVenv({ pipBehavior: "fail-stdout" });

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarStdout = await createTestArchive({
      fixups: { "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes" },
    });
    await expect(mod.importBundleArchive(createReadStream(tarStdout))).rejects.toThrow(
      /No matching distribution found for fake_nccl/,
    );

    setupFakeVenv({ pipBehavior: "fail-empty" });
    const tarEmpty = await createTestArchive({
      fixups: { "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes" },
    });
    await expect(mod.importBundleArchive(createReadStream(tarEmpty))).rejects.toThrow(
      /pip exited with status 2/,
    );
  });

  describe("a silently signal-killed child (#4975)", () => {
    const fixupArchive = () =>
      createTestArchive({
        fixups: { "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes" },
      });

    function writeSmokeManifest(): void {
      writeFileSync(
        process.env.FEATURE_MANIFEST_PATH ?? "",
        JSON.stringify({
          bundles: {
            "face-detection": {
              models: [{ id: "face", path: "mediapipe/face.tflite" }],
              smokeImports: ["mediapipe"],
            },
          },
        }),
      );
    }

    async function importError(tarPath: string): Promise<Error> {
      const { createReadStream } = await import("node:fs");
      const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      return err as Error;
    }

    it("gives the memory hint when a fixup wheel pip install is SIGKILLed", async () => {
      setupFakeVenv({ killAt: { step: "pip-install", signal: "KILL" } });
      writeSmokeManifest();
      const err = await importError(await fixupArchive());
      expect(err.message).toMatch(/pip was killed by SIGKILL/);
      expect(err.message).toMatch(/memory limit/);
      expect(err.message).not.toMatch(/status null/);
    });

    it("names the signal when a smoke import is stopped by a non-KILL signal", async () => {
      setupFakeVenv({ killAt: { step: "import", signal: "TERM" } });
      writeSmokeManifest();
      const err = await importError(await fixupArchive());
      expect(err.message).toMatch(/python3 was stopped by signal SIGTERM/);
      expect(err.message).not.toMatch(/memory limit/);
      expect(err.message).not.toMatch(/status null/);
    });

    it("names the signal when the site-packages query is killed", async () => {
      setupFakeVenv({ killAt: { step: "sysconfig", signal: "KILL" } });
      writeSmokeManifest();
      const err = await importError(await fixupArchive());
      expect(err).toBeInstanceOf(mod.ImportValidationError);
      expect(err.message).toMatch(/python3 was killed by SIGKILL/);
      expect(err.message).not.toMatch(/status null/);
    });

    it("names the signal when the fixup wheel rollback uninstall is killed", async () => {
      setupFakeVenv({
        failImport: "mediapipe",
        killAt: { step: "pip-uninstall", signal: "KILL" },
      });
      writeSmokeManifest();
      const err = await importError(await fixupArchive());
      expect(err.message).toMatch(
        /fixup wheel rollback failed \(pip uninstall was killed by SIGKILL/,
      );
      expect(err.message).not.toMatch(/status null/);
    });
  });

  it("rejects malformed fixup wheel filenames and invalid smokeImport module names", async () => {
    const { createReadStream } = await import("node:fs");
    setupFakeVenv({ pipBehavior: "ok" });

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const badWheelTar = await createTestArchive({
      fixups: { "-flag_injection-1.0.0.whl": "wheel-bytes" },
    });
    await expect(mod.importBundleArchive(createReadStream(badWheelTar))).rejects.toThrow(
      /Invalid fixup wheel filename/i,
    );
    expect(existsSync(join(aiDir, "venv.writing"))).toBe(false);

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe; import os"],
          },
        },
      }),
    );

    const badSmokeTar = await createTestArchive({
      sitePackages: { "mediapipe/__init__.py": "# ok" },
    });
    await expect(mod.importBundleArchive(createReadStream(badSmokeTar))).rejects.toThrow(
      /invalid smokeImport module name/i,
    );
  });

  it("preserves a pre-existing fixup distribution on rollback and falls back to FEATURE_BUNDLES.smokeImports when manifest omits smokeImports", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok", failImport: "mediapipe" });

    // Pre-seed fake_nccl-1.0.0.dist-info and nccl_fixup so it looks already installed
    mkdirSync(join(sitePackagesDir, "fake_nccl-1.0.0.dist-info"), { recursive: true });
    mkdirSync(join(sitePackagesDir, "nccl_fixup"), { recursive: true });
    writeFileSync(join(sitePackagesDir, "nccl_fixup", "__init__.py"), "# pre-existing nccl");
    mkdirSync(join(sitePackagesDir, "existing_parent"), { recursive: true });
    writeFileSync(join(sitePackagesDir, "existing_parent", "keep.py"), "# keep");

    // Manifest entry omits smokeImports; importBundleArchive must fall back to
    // FEATURE_BUNDLES["face-detection"].smokeImports (["mediapipe"]).
    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# broken",
        "existing_parent/new_child/deep/mod.py": "# nested new",
      },
      fixups: {
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes",
      },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/mediapipe/);

    // Pre-existing fake_nccl distribution was NOT uninstalled by rollback
    expect(existsSync(join(sitePackagesDir, "nccl_fixup", "__init__.py"))).toBe(true);
    expect(existsSync(join(sitePackagesDir, "fake_nccl-1.0.0.dist-info"))).toBe(true);
    // Nested newly created directories were pruned, while existing_parent survived
    expect(existsSync(join(sitePackagesDir, "existing_parent", "new_child"))).toBe(false);
    expect(existsSync(join(sitePackagesDir, "existing_parent", "keep.py"))).toBe(true);
  });

  it("surfaces ENOSPC from fixup wheel install with code ENOSPC for 507 classification", async () => {
    const { createReadStream } = await import("node:fs");
    const { venvPath } = setupFakeVenv({ pipBehavior: "ok" });
    const binPy = join(venvPath, "bin", "python3");
    const script = readFileSync(binPy, "utf-8").replace(
      "printf '# installed by pip\\n'",
      "echo 'ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device' >&2; exit 1 #",
    );
    writeFileSync(binPy, script);
    chmodSync(binPy, 0o755);

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      fixups: { "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes" },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as NodeJS.ErrnoException).code).toBe("ENOSPC");
    expect((err as Error).message).toMatch(/No space left on device/i);
  });

  it("logs and appends rollback warnings when pip uninstall fails during rollback", async () => {
    const { createReadStream } = await import("node:fs");
    const { venvPath } = setupFakeVenv({ pipBehavior: "ok", failImport: "mediapipe" });
    const binPy = join(venvPath, "bin", "python3");
    const script = readFileSync(binPy, "utf-8").replace(
      /(\*-m\\ pip\\ uninstall\*[\s\S]*?)exit 0/,
      "$1echo 'ERROR: uninstall lock failure' >&2; exit 1",
    );
    writeFileSync(binPy, script);
    chmodSync(binPy, 0o755);

    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    onTestFinished(() => errorSpy.mockRestore());

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: { "mediapipe/__init__.py": "# fail" },
      fixups: { "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes" },
    });

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/rollback warnings:.*uninstall lock failure/i);
    expect(errorSpy).toHaveBeenCalled();
    expect(existsSync(join(aiDir, "venv.writing"))).toBe(true);
  });

  it("rejects archives where fixups, site-packages, or models is a regular file with ImportValidationError", async () => {
    const { createReadStream } = await import("node:fs");
    const { createRequire } = await import("node:module");
    const apiRequire = createRequire(join(process.cwd(), "apps/api/package.json"));
    const tar = apiRequire("tar") as {
      create: (
        opts: { gzip: boolean; file: string; cwd: string },
        files: string[],
      ) => Promise<void>;
    };

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const buildDir = mkdtempSync(join(tempDir, "bundle-file-fixups-"));
    writeFileSync(
      join(buildDir, "bundle.json"),
      JSON.stringify({ bundleId: "face-detection", version: "1.0.0", models: [] }),
    );
    writeFileSync(join(buildDir, "fixups"), "not-a-directory");
    const tarPath = join(tempDir, `file-fixups-${Date.now()}.tar.gz`);
    await tar.create({ gzip: true, file: tarPath, cwd: buildDir }, ["."]);

    const err = await mod.importBundleArchive(createReadStream(tarPath)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(mod.ImportValidationError);
    expect((err as Error).message).toMatch(/Archive entry "fixups" must be a directory/i);
  });

  it("brackets site-packages move and fixups pip install with venv.writing and clears it after import (#1238)", async () => {
    const { createReadStream } = await import("node:fs");
    const { venvPath, sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok" });
    const markerPath = join(aiDir, "venv.writing");
    const markerDuringPipPath = join(tempDir, "marker-during-pip.json");

    const binPy = join(venvPath, "bin", "python3");
    const script = readFileSync(binPy, "utf-8").replace(
      "  *-m\\ pip\\ install*)\n",
      `  *-m\\ pip\\ install*)\n    if [ -f ${JSON.stringify(markerPath)} ]; then cp ${JSON.stringify(markerPath)} ${JSON.stringify(markerDuringPipPath)}; fi\n`,
    );
    writeFileSync(binPy, script);
    chmodSync(binPy, 0o755);

    const markersSeenDuringMove: Array<{ bundleId: string; startedAt: string }> = [];
    fsFaults.onRenameDestMatch = {
      match: sitePackagesDir,
      callback: () => {
        if (existsSync(markerPath)) {
          markersSeenDuringMove.push(JSON.parse(readFileSync(markerPath, "utf-8")));
        }
      },
    };

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe", "nccl_fixup"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "mediapipe/__init__.py": "# ok",
      },
      fixups: {
        "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "valid-wheel",
      },
    });

    const result = await mod.importBundleArchive(createReadStream(tarPath));
    expect(result.bundleId).toBe("face-detection");
    expect(markersSeenDuringMove.length).toBeGreaterThan(0);
    expect(markersSeenDuringMove[0]).toMatchObject({
      bundleId: "face-detection",
      startedAt: expect.any(String),
    });
    expect(existsSync(markerDuringPipPath)).toBe(true);
    expect(JSON.parse(readFileSync(markerDuringPipPath, "utf-8"))).toMatchObject({
      bundleId: "face-detection",
      startedAt: expect.any(String),
    });
    expect(existsSync(markerPath)).toBe(false);
  });

  it("clears venv.writing when moving site-packages throws partway through and rollback succeeds (#1238)", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok" });
    const markerPath = join(aiDir, "venv.writing");

    let moveCount = 0;
    let markerSeenBeforeThrow = false;
    fsFaults.onRenameDestMatch = {
      match: sitePackagesDir,
      callback: () => {
        moveCount += 1;
        if (moveCount === 2) {
          markerSeenBeforeThrow = existsSync(markerPath);
          throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        }
      },
    };

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: {
        "first_pkg/__init__.py": "# 1",
        "second_pkg/__init__.py": "# 2",
      },
    });

    await expect(mod.importBundleArchive(createReadStream(tarPath))).rejects.toThrow(/ENOSPC/);
    expect(markerSeenBeforeThrow).toBe(true);
    expect(existsSync(markerPath)).toBe(false);
    expect(existsSync(join(sitePackagesDir, "first_pkg"))).toBe(false);
    expect(existsSync(join(sitePackagesDir, "second_pkg"))).toBe(false);
  });

  it("brackets venv rollback with venv.writing, clears it when rollback succeeds, and retains it when venv rollback fails (#1238)", async () => {
    const { createReadStream } = await import("node:fs");
    const { venvPath, sitePackagesDir } = setupFakeVenv({
      pipBehavior: "ok",
      failImport: "mediapipe",
    });
    const markerPath = join(aiDir, "venv.writing");
    const markerDuringUninstallPath = join(tempDir, "marker-during-uninstall.json");

    const binPy = join(venvPath, "bin", "python3");
    const script = readFileSync(binPy, "utf-8").replace(
      "  *-m\\ pip\\ uninstall*)\n",
      `  *-m\\ pip\\ uninstall*)\n    if [ -f ${JSON.stringify(markerPath)} ]; then cp ${JSON.stringify(markerPath)} ${JSON.stringify(markerDuringUninstallPath)}; fi\n`,
    );
    writeFileSync(binPy, script);
    chmodSync(binPy, 0o755);

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPath = await createTestArchive({
      sitePackages: { "mediapipe/__init__.py": "# fail" },
      fixups: { "fake_nccl-1.0.0-cp312-linux_x86_64.whl": "wheel-bytes" },
    });

    await expect(mod.importBundleArchive(createReadStream(tarPath))).rejects.toThrow(
      mod.ImportValidationError,
    );
    expect(existsSync(markerDuringUninstallPath)).toBe(true);
    expect(JSON.parse(readFileSync(markerDuringUninstallPath, "utf-8"))).toMatchObject({
      bundleId: "face-detection",
    });
    expect(existsSync(markerPath)).toBe(false);

    // Now simulate a failed venv rollback (e.g. rmSync on the placed site-packages
    // file fails with EPERM): venv.writing must stay on disk so next boot reseeds.
    fsFaults.denyRecursiveRemovePath = join(sitePackagesDir, "mediapipe", "__init__.py");
    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    onTestFinished(() => errorSpy.mockRestore());

    const tarPath2 = await createTestArchive({
      sitePackages: { "mediapipe/__init__.py": "# fail" },
    });
    const err2 = await mod.importBundleArchive(createReadStream(tarPath2)).catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(mod.ImportValidationError);
    expect((err2 as Error).message).toMatch(/rollback warnings/i);
    expect(existsSync(markerPath)).toBe(true);

    // And recoverInterruptedInstalls() on next boot heals the torn venv.
    fsFaults.denyRecursiveRemovePath = null;
    markOfficialImage();
    childProcessFaults.reseedOutcomes.push("success");
    expect(mod.recoverInterruptedInstalls()).toBe(true);
    expect(childProcessFaults.reseedCalls).toHaveLength(1);
    expect(existsSync(markerPath)).toBe(false);
  });

  it("retains venv.writing when a partial site-packages move fails its own rollback or when venv.writing cannot be unlinked (#1238)", async () => {
    const { createReadStream } = await import("node:fs");
    const { sitePackagesDir } = setupFakeVenv({ pipBehavior: "ok" });
    const markerPath = join(aiDir, "venv.writing");
    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    onTestFinished(() => errorSpy.mockRestore());

    // 1. Partial move throws on the 2nd file AND rollback fails to remove the 1st file
    let moveCount = 0;
    fsFaults.onRenameDestMatch = {
      match: sitePackagesDir,
      callback: () => {
        moveCount += 1;
        if (moveCount === 2) {
          fsFaults.denyRecursiveRemovePath = join(sitePackagesDir, "first_pkg", "__init__.py");
          throw Object.assign(new Error("ENOSPC mid-move"), { code: "ENOSPC" });
        }
      },
    };

    writeFileSync(
      process.env.FEATURE_MANIFEST_PATH ?? "",
      JSON.stringify({
        bundles: {
          "face-detection": {
            models: [{ id: "face", path: "mediapipe/face.tflite" }],
            smokeImports: ["mediapipe"],
          },
        },
      }),
    );

    const tarPartial = await createTestArchive({
      sitePackages: {
        "first_pkg/__init__.py": "# 1",
        "second_pkg/__init__.py": "# 2",
      },
    });

    const err1 = await mod
      .importBundleArchive(createReadStream(tarPartial))
      .catch((e: unknown) => e);
    expect((err1 as Error).message).toMatch(/ENOSPC mid-move.*rollback warnings/i);
    expect(existsSync(markerPath)).toBe(true);

    // Clean up and test 2: unlinkSync on venv.writing fails with EPERM after move
    fsFaults.onRenameDestMatch = null;
    fsFaults.denyRecursiveRemovePath = null;
    unlinkSync(markerPath);
    rmSync(join(sitePackagesDir, "first_pkg"), { recursive: true, force: true });

    fsFaults.denyUnlinkPath = markerPath;
    const tarUnlinkFail = await createTestArchive({
      sitePackages: { "mediapipe/__init__.py": "# ok" },
    });

    const err2 = await mod
      .importBundleArchive(createReadStream(tarUnlinkFail))
      .catch((e: unknown) => e);
    expect((err2 as Error).message).toMatch(/could not clear venv\.writing/i);
    expect(existsSync(join(sitePackagesDir, "mediapipe"))).toBe(false);
    expect(existsSync(markerPath)).toBe(true);
    fsFaults.denyUnlinkPath = null;
  });
});
