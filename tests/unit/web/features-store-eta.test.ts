// @vitest-environment jsdom
// Issue #1050: the install ETA used to be a straight line from the bundle's
// start time. A page reload restarted that clock, so a bundle at 60% read
// "less than a minute", and every post-download stage parks the percent at a
// marker, so extracting a 10 GB bundle read "less than a minute" for minutes.
// These pin the replacement: a byte rate over recent download frames, and no
// estimate at all when a frame carries no byte counts.
import type { FeatureBundleState } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGetMock = vi.fn();
const apiPostMock = vi.fn();

vi.stubGlobal("fetch", vi.fn());
vi.mock("@/lib/api", () => ({
  apiGet: (...args: unknown[]) => apiGetMock(...args),
  apiPost: (...args: unknown[]) => apiPostMock(...args),
  translatedCodeMessage: () => undefined,
  userErrorMessage: (_t: unknown, err: unknown, fallback: string) =>
    err instanceof Error ? err.message : fallback,
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  closed = false;
  constructor() {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  static reset() {
    FakeEventSource.instances = [];
  }
}

vi.stubGlobal("EventSource", FakeEventSource);

import { useFeaturesStore } from "@/stores/features-store";

const MB = 1024 * 1024;
const NOW = 1_700_000_000_000;
const BUNDLE_ID = "background-removal";

function makeBundleState(
  overrides: Partial<FeatureBundleState> & { id: string },
): FeatureBundleState {
  return {
    name: overrides.id,
    description: "Test bundle",
    status: "not_installed",
    installedVersion: null,
    estimatedSize: "100 MB",
    enablesTools: [],
    progress: null,
    error: null,
    ...overrides,
  };
}

/** Start an install and replay frames into its progress stream. */
async function installWithFrames(
  frames: Array<{ at: number; percent: number; bytes?: number; total?: number; stage: string }>,
) {
  apiPostMock.mockResolvedValueOnce({ jobId: "job-eta" });
  const install = useFeaturesStore.getState().installBundle(BUNDLE_ID);
  await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
  const es = FakeEventSource.instances[0];
  const nowSpy = vi.spyOn(Date, "now");
  let last = NOW;
  for (const frame of frames) {
    last = frame.at;
    nowSpy.mockReturnValue(frame.at);
    es.onmessage?.({
      data: JSON.stringify({
        phase: "processing",
        percent: frame.percent,
        stage: frame.stage,
        bytes: frame.bytes,
        total: frame.total,
      }),
    });
  }
  await install;
  nowSpy.mockReturnValue(last);
}

describe("useFeaturesStore download ETA (#1050)", () => {
  beforeEach(() => {
    useFeaturesStore.setState({
      bundles: [],
      loaded: false,
      loadError: false,
      installing: {},
      errors: {},
      queued: [],
      canceling: [],
      installAllActive: false,
    });
    vi.clearAllMocks();
    FakeEventSource.reset();
  });

  afterEach(async () => {
    apiPostMock.mockResolvedValueOnce({ ok: true });
    await useFeaturesStore.getState().resetEnvironment();
    vi.restoreAllMocks();
  });

  it("drops the estimate after a reload instead of reading less than a minute", async () => {
    apiGetMock.mockResolvedValueOnce({
      bundles: [
        makeBundleState({
          id: BUNDLE_ID,
          status: "installing",
          progress: {
            percent: 60,
            stage: "Downloading... 2.0 GB",
            bytes: 2_000 * MB,
            total: 5_000 * MB,
          },
        }),
      ],
    });

    await useFeaturesStore.getState().fetch();

    // The server's frame is all the history a reload gets, and one frame is
    // not a rate, so the straight-line guess is gone until live frames land.
    expect(useFeaturesStore.getState().installing[BUNDLE_ID]).toMatchObject({
      percent: 60,
      bytes: 2_000 * MB,
      total: 5_000 * MB,
    });
    expect(useFeaturesStore.getState().downloadEtaMs(BUNDLE_ID)).toBeNull();
  });

  it("estimates the time left from the frames' byte rate", async () => {
    // 100 MB in 10 s is 10 MB/s; 1200 MB of the 1400 MB left is two minutes.
    await installWithFrames([
      { at: NOW, percent: 40, bytes: 100 * MB, total: 1400 * MB, stage: "Downloading... 0.1 GB" },
      {
        at: NOW + 10_000,
        percent: 60,
        bytes: 200 * MB,
        total: 1400 * MB,
        stage: "Downloading... 0.2 GB",
      },
    ]);

    expect(useFeaturesStore.getState().downloadEtaMs(BUNDLE_ID)).toBe(120_000);
  });

  it("clears the byte counts and the estimate on a post-download stage frame", async () => {
    await installWithFrames([
      { at: NOW, percent: 80, bytes: 600 * MB, total: 700 * MB, stage: "Downloading... 0.6 GB" },
      {
        at: NOW + 10_000,
        percent: 85,
        bytes: 680 * MB,
        total: 700 * MB,
        stage: "Downloading... 0.7 GB",
      },
      { at: NOW + 12_000, percent: 86, stage: "Verifying integrity..." },
    ]);

    const progress = useFeaturesStore.getState().installing[BUNDLE_ID];
    expect(progress.bytes).toBeUndefined();
    expect(progress.total).toBeUndefined();
    expect(progress.stage).toBe("Verifying integrity...");
    expect(useFeaturesStore.getState().downloadEtaMs(BUNDLE_ID)).toBeNull();
  });

  it("keeps the percent and byte count monotonic when an older frame arrives", async () => {
    await installWithFrames([
      { at: NOW, percent: 50, bytes: 300 * MB, total: 600 * MB, stage: "Downloading... 0.3 GB" },
      {
        at: NOW + 5_000,
        percent: 40,
        bytes: 200 * MB,
        total: 600 * MB,
        stage: "Downloading... 0.2 GB",
      },
    ]);

    expect(useFeaturesStore.getState().installing[BUNDLE_ID]).toMatchObject({
      percent: 50,
      bytes: 300 * MB,
      total: 600 * MB,
    });
  });

  it("forgets the previous run's samples when an install restarts", async () => {
    await installWithFrames([
      { at: NOW, percent: 40, bytes: 100 * MB, total: 1400 * MB, stage: "Downloading... 0.1 GB" },
      {
        at: NOW + 10_000,
        percent: 60,
        bytes: 200 * MB,
        total: 1400 * MB,
        stage: "Downloading... 0.2 GB",
      },
    ]);
    expect(useFeaturesStore.getState().downloadEtaMs(BUNDLE_ID)).not.toBeNull();

    apiPostMock.mockResolvedValueOnce({ jobId: "job-eta-2" });
    await useFeaturesStore.getState().installBundle(BUNDLE_ID);

    expect(useFeaturesStore.getState().downloadEtaMs(BUNDLE_ID)).toBeNull();
  });
});
