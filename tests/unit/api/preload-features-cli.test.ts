import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreloadResult } from "../../../apps/api/src/lib/feature-preload.js";

const hoisted = vi.hoisted(() => ({
  env: { AI_PRELOAD_BUNDLES: [] as string[] },
  preloadMock: vi.fn(
    async (ids: readonly string[]): Promise<PreloadResult[]> =>
      ids.map((bundleId) => ({ bundleId, outcome: "started", detail: "job-1" })),
  ),
  waitMock: vi.fn(async () => {}),
  installedMock: vi.fn(() => true),
  statesMock: vi.fn(() => [] as Array<{ id: string; status: string; error: string | null }>),
}));

vi.mock("../../../apps/api/src/config.js", () => ({ env: hoisted.env }));
vi.mock("../../../apps/api/src/db/index.js", () => ({ closeDb: vi.fn(async () => {}) }));
vi.mock("../../../apps/api/src/lib/feature-install.js", () => ({
  waitForInstallQueueIdle: hoisted.waitMock,
}));
vi.mock("../../../apps/api/src/lib/feature-preload.js", () => ({
  preloadBundles: hoisted.preloadMock,
}));
vi.mock("../../../apps/api/src/lib/feature-status.js", () => ({
  isFeatureInstalled: hoisted.installedMock,
  getFeatureStates: hoisted.statesMock,
}));

const { parsePreloadArgs, runPreloadCli } = await import(
  "../../../apps/api/src/scripts/preload-features.js"
);

let logSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  hoisted.env.AI_PRELOAD_BUNDLES = [];
  hoisted.preloadMock.mockReset();
  hoisted.preloadMock.mockImplementation(
    async (ids: readonly string[]): Promise<PreloadResult[]> =>
      ids.map((bundleId) => ({ bundleId, outcome: "started", detail: "job-1" })),
  );
  hoisted.waitMock.mockReset();
  hoisted.waitMock.mockResolvedValue(undefined);
  hoisted.installedMock.mockReset();
  hoisted.installedMock.mockReturnValue(true);
  hoisted.statesMock.mockReset();
  hoisted.statesMock.mockReturnValue([]);
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  logSpy.mockRestore();
  errorSpy.mockRestore();
});

describe("parsePreloadArgs", () => {
  it("defaults to the env value with no flags", () => {
    expect(parsePreloadArgs([])).toEqual({ ok: true, help: false, spec: null, dryRun: false });
  });

  it("accepts --bundles with a separate value", () => {
    expect(parsePreloadArgs(["--bundles", "all"])).toEqual({
      ok: true,
      help: false,
      spec: "all",
      dryRun: false,
    });
  });

  it("accepts --bundles=value with --dry-run in either order", () => {
    expect(parsePreloadArgs(["--dry-run", "--bundles=ocr,transcription"])).toEqual({
      ok: true,
      help: false,
      spec: "ocr,transcription",
      dryRun: true,
    });
  });

  it("rejects a missing or empty value", () => {
    expect(parsePreloadArgs(["--bundles"])).toEqual({
      ok: false,
      error: "--bundles needs a value, such as all or ocr,transcription",
    });
    expect(parsePreloadArgs(["--bundles", "--dry-run"])).toEqual({
      ok: false,
      error: "--bundles needs a value, such as all or ocr,transcription",
    });
    expect(parsePreloadArgs(["--bundles="])).toEqual({
      ok: false,
      error: "--bundles needs a value, such as all or ocr,transcription",
    });
  });

  it("rejects --bundles given twice", () => {
    const parsed = parsePreloadArgs(["--bundles", "all", "--bundles=ocr"]);
    expect(parsed).toEqual({ ok: false, error: "--bundles may be given only once" });
  });

  it("rejects an unknown flag", () => {
    expect(parsePreloadArgs(["--all"])).toEqual({
      ok: false,
      error: "Unknown argument: --all",
    });
  });

  it("recognizes --help and -h", () => {
    expect(parsePreloadArgs(["--help"])).toEqual({ ok: true, help: true });
    expect(parsePreloadArgs(["-h"])).toEqual({ ok: true, help: true });
  });
});

describe("runPreloadCli", () => {
  it("prints usage and exits non-zero with no command", async () => {
    expect(await runPreloadCli([])).toBe(1);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("snapotter-features preload"));
    expect(hoisted.preloadMock).not.toHaveBeenCalled();
  });

  it("prints help and exits zero", async () => {
    expect(await runPreloadCli(["help"])).toBe(0);
    expect(await runPreloadCli(["--help"])).toBe(0);
    expect(await runPreloadCli(["preload", "--help"])).toBe(0);
    expect(hoisted.preloadMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown command and an invalid flag", async () => {
    expect(await runPreloadCli(["install"])).toBe(1);
    expect(await runPreloadCli(["preload", "--all"])).toBe(1);
    expect(hoisted.preloadMock).not.toHaveBeenCalled();
  });

  it("refuses to guess when nothing is requested", async () => {
    expect(await runPreloadCli(["preload"])).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("AI_PRELOAD_BUNDLES"));
    expect(hoisted.preloadMock).not.toHaveBeenCalled();
  });

  it("falls back to AI_PRELOAD_BUNDLES", async () => {
    hoisted.env.AI_PRELOAD_BUNDLES = ["ocr"];
    expect(await runPreloadCli(["preload"])).toBe(0);
    expect(hoisted.preloadMock).toHaveBeenCalledWith(["ocr"], { dryRun: false });
  });

  it("rejects an unknown bundle id before queueing", async () => {
    expect(await runPreloadCli(["preload", "--bundles", "ocrl"])).toBe(1);
    expect(hoisted.preloadMock).not.toHaveBeenCalled();
  });

  it("does not wait in dry-run mode", async () => {
    hoisted.preloadMock.mockResolvedValue([
      { bundleId: "ocr", outcome: "would-install" },
      { bundleId: "transcription", outcome: "would-install" },
    ]);
    expect(await runPreloadCli(["preload", "--bundles", "all", "--dry-run"])).toBe(0);
    expect(hoisted.waitMock).not.toHaveBeenCalled();
  });

  it("waits for started installs and reports success", async () => {
    expect(await runPreloadCli(["preload", "--bundles", "all"])).toBe(0);
    expect(hoisted.preloadMock).toHaveBeenCalledWith(
      expect.arrayContaining(["ocr", "transcription"]),
      { dryRun: false },
    );
    expect(hoisted.waitMock).toHaveBeenCalledTimes(1);
  });

  it("exits non-zero when a finished install failed", async () => {
    hoisted.installedMock.mockReturnValue(false);
    hoisted.statesMock.mockReturnValue([
      { id: "ocr", status: "error", error: "download checksum mismatch" },
    ] as never);

    expect(await runPreloadCli(["preload", "--bundles", "ocr"])).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith("ocr: FAILED (download checksum mismatch)");
  });

  it("does not wait when every bundle was already installed", async () => {
    hoisted.preloadMock.mockResolvedValue([{ bundleId: "ocr", outcome: "already-installed" }]);
    expect(await runPreloadCli(["preload", "--bundles", "ocr"])).toBe(0);
    expect(hoisted.waitMock).not.toHaveBeenCalled();
  });
});
