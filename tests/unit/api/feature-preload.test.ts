import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  queueMock: vi.fn(
    async () =>
      ({ bundleId: "", jobId: "job-1", queued: false }) as {
        bundleId: string;
        jobId: string;
        queued: boolean;
      } | null,
  ),
  ocrPreflightMock: vi.fn(() => null as { statusCode: 409 | 503; error: string } | null),
  hostUnsupportedMock: vi.fn(() => null as string | null),
  pendingPublicationMock: vi.fn((_id: string) => false),
  installedMock: vi.fn((_id: string) => false),
  statesMock: vi.fn(() => [] as Array<{ id: string; downloadBytes?: number | null }>),
  aiDir: "",
  infoMock: vi.fn(),
  warnMock: vi.fn(),
}));

vi.mock("../../../apps/api/src/lib/feature-install.js", () => ({
  queueBundleInstallIfNeeded: hoisted.queueMock,
  getOcrInstallPreflightError: hoisted.ocrPreflightMock,
}));

vi.mock("../../../apps/api/src/lib/feature-status.js", () => ({
  getAiDir: () => hoisted.aiDir,
  getBundleHostUnsupportedReason: hoisted.hostUnsupportedMock,
  getFeatureStates: hoisted.statesMock,
  isBundlePendingPublication: hoisted.pendingPublicationMock,
  isFeatureInstalled: hoisted.installedMock,
}));

vi.mock("../../../apps/api/src/lib/logger.js", () => ({
  logger: { info: hoisted.infoMock, warn: hoisted.warnMock },
}));

const { preloadBundles, projectPreloadDownloadBytes, reinstallPendingBundles } = await import(
  "../../../apps/api/src/lib/feature-preload.js"
);

beforeEach(() => {
  hoisted.aiDir = mkdtempSync(join(tmpdir(), "feature-preload-"));
  hoisted.queueMock.mockReset();
  hoisted.queueMock.mockResolvedValue({ bundleId: "", jobId: "job-1", queued: false });
  hoisted.ocrPreflightMock.mockReset();
  hoisted.ocrPreflightMock.mockReturnValue(null);
  hoisted.hostUnsupportedMock.mockReset();
  hoisted.hostUnsupportedMock.mockReturnValue(null);
  hoisted.pendingPublicationMock.mockReset();
  hoisted.pendingPublicationMock.mockReturnValue(false);
  hoisted.statesMock.mockReset();
  hoisted.statesMock.mockReturnValue([]);
  hoisted.installedMock.mockReset();
  hoisted.installedMock.mockReturnValue(false);
  hoisted.infoMock.mockReset();
  hoisted.warnMock.mockReset();
});

afterEach(() => {
  if (hoisted.aiDir) {
    rmSync(hoisted.aiDir, { recursive: true, force: true });
    hoisted.aiDir = "";
  }
});

describe("preloadBundles", () => {
  it("does nothing for an empty list", async () => {
    await expect(preloadBundles([])).resolves.toEqual([]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
    expect(hoisted.infoMock).not.toHaveBeenCalled();
  });

  it("queues each id with no user, without an HTTP request", async () => {
    hoisted.queueMock
      .mockResolvedValueOnce({ bundleId: "background-removal", jobId: "job-a", queued: false })
      .mockResolvedValueOnce({ bundleId: "face-detection", jobId: "job-b", queued: true });

    const results = await preloadBundles(["background-removal", "face-detection"]);

    expect(results).toEqual([
      { bundleId: "background-removal", outcome: "started", detail: "job-a" },
      { bundleId: "face-detection", outcome: "queued", detail: "job-b" },
    ]);
    expect(hoisted.queueMock).toHaveBeenNthCalledWith(1, "background-removal", null);
    expect(hoisted.queueMock).toHaveBeenNthCalledWith(2, "face-detection", null);
  });

  it("treats an already-installed bundle as a no-op on the next boot", async () => {
    hoisted.queueMock.mockResolvedValue(null);

    const results = await preloadBundles(["transcription"]);

    expect(results).toEqual([{ bundleId: "transcription", outcome: "already-installed" }]);
    expect(hoisted.warnMock).not.toHaveBeenCalled();
  });

  it("dedupes repeated ids", async () => {
    await preloadBundles(["ocr", "ocr"]);
    expect(hoisted.queueMock).toHaveBeenCalledTimes(1);
  });

  it("skips an unknown id instead of throwing", async () => {
    const results = await preloadBundles(["not-a-bundle"]);

    expect(results).toEqual([
      { bundleId: "not-a-bundle", outcome: "skipped", detail: "unknown bundle id" },
    ]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
  });

  it("skips a bundle this host cannot run, with a warning", async () => {
    hoisted.hostUnsupportedMock.mockReturnValue("cpu-no-avx");

    const results = await preloadBundles(["background-removal"]);

    expect(results).toEqual([
      { bundleId: "background-removal", outcome: "skipped", detail: "cpu-no-avx" },
    ]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
    expect(hoisted.warnMock).toHaveBeenCalled();
  });

  it("skips a bundle pending publication, with a warning", async () => {
    hoisted.pendingPublicationMock.mockImplementation((id) => id === "blip-image-captioning");

    const results = await preloadBundles(["blip-image-captioning"]);

    expect(results).toEqual([
      { bundleId: "blip-image-captioning", outcome: "skipped", detail: "not published yet" },
    ]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
    expect(hoisted.warnMock).toHaveBeenCalled();
  });

  it("reports a bundle pending publication as skipped in dry-run mode", async () => {
    hoisted.pendingPublicationMock.mockImplementation((id) => id === "blip-image-captioning");

    const results = await preloadBundles(["blip-image-captioning"], { dryRun: true });

    expect(results).toEqual([
      { bundleId: "blip-image-captioning", outcome: "skipped", detail: "not published yet" },
    ]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
  });

  it("skips OCR when the signed runtime preflight refuses the host", async () => {
    hoisted.ocrPreflightMock.mockReturnValue({
      statusCode: 409,
      error: "Accurate OCR is not supported on this host",
    });

    const results = await preloadBundles(["ocr"]);

    expect(results).toEqual([
      {
        bundleId: "ocr",
        outcome: "skipped",
        detail: "Accurate OCR is not supported on this host",
      },
    ]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
  });

  it("queues OCR when the preflight passes", async () => {
    const results = await preloadBundles(["ocr"]);
    expect(results[0].outcome).toBe("started");
    expect(hoisted.queueMock).toHaveBeenCalledWith("ocr", null);
  });

  it("does not touch the queue in dry-run mode", async () => {
    const results = await preloadBundles(["background-removal", "ocr"], { dryRun: true });

    expect(results).toEqual([
      { bundleId: "background-removal", outcome: "would-install" },
      { bundleId: "ocr", outcome: "would-install" },
    ]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
  });

  it("reports an installed bundle as such in dry-run mode", async () => {
    hoisted.installedMock.mockReturnValue(true);

    const results = await preloadBundles(["transcription"], { dryRun: true });

    expect(results).toEqual([{ bundleId: "transcription", outcome: "already-installed" }]);
  });
});

describe("projectPreloadDownloadBytes", () => {
  it("sums the manifest download sizes for the requested ids", () => {
    hoisted.statesMock.mockReturnValue([
      { id: "ocr", downloadBytes: 200 },
      { id: "transcription", downloadBytes: 800 },
    ] as never);

    expect(projectPreloadDownloadBytes(["ocr", "transcription"])).toBe(1000);
  });

  it("skips installed bundles so the projection is what this boot downloads", () => {
    hoisted.statesMock.mockReturnValue([
      { id: "ocr", downloadBytes: 200 },
      { id: "transcription", downloadBytes: 800 },
    ] as never);
    hoisted.installedMock.mockImplementation((id: string) => id === "transcription");

    expect(projectPreloadDownloadBytes(["ocr", "transcription"])).toBe(200);
  });

  it("returns null when no size is known", () => {
    hoisted.statesMock.mockReturnValue([{ id: "ocr", downloadBytes: null }] as never);
    expect(projectPreloadDownloadBytes(["ocr"])).toBeNull();
  });

  it("returns null when the manifest read fails", () => {
    hoisted.statesMock.mockImplementation(() => {
      throw new Error("manifest unavailable");
    });
    expect(projectPreloadDownloadBytes(["ocr"])).toBeNull();
  });
});

describe("reinstallPendingBundles (#5798)", () => {
  it("returns [] when pending-reinstall.json does not exist", async () => {
    await expect(reinstallPendingBundles()).resolves.toEqual([]);
    expect(hoisted.queueMock).not.toHaveBeenCalled();
  });

  it("queues bundles from pending-reinstall.json and removes the marker file", async () => {
    mkdirSync(hoisted.aiDir, { recursive: true });
    const pendingPath = join(hoisted.aiDir, "pending-reinstall.json");
    writeFileSync(
      pendingPath,
      JSON.stringify({ bundles: ["background-removal", "face-detection"] }),
    );
    hoisted.queueMock
      .mockResolvedValueOnce({ bundleId: "background-removal", jobId: "job-1", queued: false })
      .mockResolvedValueOnce({ bundleId: "face-detection", jobId: "job-2", queued: true });

    const results = await reinstallPendingBundles();
    expect(results).toEqual([
      { bundleId: "background-removal", outcome: "started", detail: "job-1" },
      { bundleId: "face-detection", outcome: "queued", detail: "job-2" },
    ]);
    expect(hoisted.queueMock).toHaveBeenNthCalledWith(1, "background-removal", null);
    expect(hoisted.queueMock).toHaveBeenNthCalledWith(2, "face-detection", null);
    expect(existsSync(pendingPath)).toBe(false);
  });

  it("clears corrupt pending-reinstall.json and warns instead of throwing", async () => {
    mkdirSync(hoisted.aiDir, { recursive: true });
    const pendingPath = join(hoisted.aiDir, "pending-reinstall.json");
    writeFileSync(pendingPath, "{not-json");

    await expect(reinstallPendingBundles()).resolves.toEqual([]);
    expect(existsSync(pendingPath)).toBe(false);
    expect(hoisted.warnMock).toHaveBeenCalled();
    expect(hoisted.queueMock).not.toHaveBeenCalled();
  });

  it("retains pending-reinstall.json if queueing fails so the next boot retries", async () => {
    mkdirSync(hoisted.aiDir, { recursive: true });
    const pendingPath = join(hoisted.aiDir, "pending-reinstall.json");
    writeFileSync(pendingPath, JSON.stringify({ bundles: ["background-removal"] }));
    hoisted.queueMock.mockRejectedValueOnce(new Error("db unavailable"));

    await expect(reinstallPendingBundles()).rejects.toThrow("db unavailable");
    expect(existsSync(pendingPath)).toBe(true);
    expect(JSON.parse(readFileSync(pendingPath, "utf-8"))).toEqual({
      bundles: ["background-removal"],
    });
  });
});
