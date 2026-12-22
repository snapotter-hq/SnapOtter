// @vitest-environment jsdom

import type { FeatureBundleState } from "@snapotter/shared";
import { en } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The jsdom env here has no working localStorage; the provider reads the
// stored locale choice from it, so give it a real in-memory one.
const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

const trackMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/lazy-analytics", () => ({
  withAnalytics: (use: (analytics: { track: typeof trackMock }) => void) =>
    use({ track: trackMock }),
}));

const apiPostMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, apiPost: apiPostMock };
});

const esInstances = vi.hoisted(() => ({
  list: [] as Array<{
    onmessage: ((event: { data: string }) => void) | null;
    onerror: (() => void) | null;
    close: () => void;
  }>,
}));
vi.stubGlobal(
  "EventSource",
  class {
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    readyState = 1;
    constructor() {
      esInstances.list.push(this);
    }
    close() {}
  },
);

import { FeatureInstallPrompt } from "@/components/features/feature-install-prompt";
import { I18nProvider, localeLoaders } from "@/contexts/i18n-context";
import { useFeaturesStore } from "@/stores/features-store";

// The earlier tests here replace store actions with vi.fn()s to assert the
// click wiring; the ETA tests drive the real install flow.
const realInstallBundle = useFeaturesStore.getState().installBundle;

function makeBundleState(overrides: Partial<FeatureBundleState> = {}): FeatureBundleState {
  return {
    id: "background-removal",
    name: "Background Removal",
    description: "Remove backgrounds",
    status: "not_installed",
    installedVersion: null,
    estimatedSize: "4-5 GB",
    enablesTools: ["remove-background", "passport-photo"],
    progress: null,
    error: null,
    ...overrides,
  };
}

describe("FeatureInstallPrompt", () => {
  beforeEach(() => {
    useFeaturesStore.setState({
      bundles: [],
      loaded: true,
      loadError: false,
      installing: {},
      errors: {},
      queued: [],
      installAllActive: false,
    });
  });

  afterEach(() => {
    cleanup();
    useFeaturesStore.setState({ bundles: [] });
    vi.restoreAllMocks();
  });

  it("uses the tool-aware install action when a tool id is provided", () => {
    const installTool = vi.fn();
    const installBundle = vi.fn();
    useFeaturesStore.setState({ installTool, installBundle });

    render(
      <FeatureInstallPrompt
        bundle={makeBundleState()}
        isAdmin
        toolId="passport-photo"
        toolName="Passport Photo"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Enable Passport Photo" }));

    expect(installTool).toHaveBeenCalledWith("passport-photo");
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("shows every required bundle and keeps installed dependencies clear", () => {
    const installTool = vi.fn();
    const installBundle = vi.fn();
    const backgroundRemoval = makeBundleState({ status: "installed" });
    const faceDetection = makeBundleState({
      id: "face-detection",
      name: "Face Detection",
      description: "Detect faces",
      status: "not_installed",
      estimatedSize: "200-300 MB",
      enablesTools: ["blur-faces", "red-eye-removal", "smart-crop"],
    });
    useFeaturesStore.setState({
      bundles: [backgroundRemoval, faceDetection],
      installTool,
      installBundle,
    });

    render(
      <FeatureInstallPrompt
        bundle={faceDetection}
        isAdmin
        toolId="passport-photo"
        toolName="Passport Photo"
      />,
    );

    expect(screen.getByText("Background Removal")).toBeTruthy();
    expect(screen.getByText("Face Detection")).toBeTruthy();
    expect(screen.getByText("Installed")).toBeTruthy();
    expect(screen.getByText("Not installed")).toBeTruthy();
    expect(screen.getByText("200-300 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Enable Passport Photo" }));

    expect(installTool).toHaveBeenCalledWith("passport-photo");
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("keeps the multi-bundle breakdown visible when one bundle is in the error/repair state", () => {
    const backgroundRemoval = makeBundleState({
      status: "error",
      error: "Checksum mismatch",
    });
    const faceDetection = makeBundleState({
      id: "face-detection",
      name: "Face Detection",
      description: "Detect faces",
      status: "installed",
      estimatedSize: "200-300 MB",
      enablesTools: ["blur-faces", "red-eye-removal", "smart-crop"],
    });
    useFeaturesStore.setState({
      bundles: [backgroundRemoval, faceDetection],
      installTool: vi.fn(),
      installBundle: vi.fn(),
    });

    render(
      <FeatureInstallPrompt
        bundle={backgroundRemoval}
        isAdmin
        toolId="passport-photo"
        toolName="Passport Photo"
      />,
    );

    // The breakdown must still render during repair so the user can see the
    // sibling bundle's state, not just the single failed one.
    expect(screen.getByText("Background Removal")).toBeTruthy();
    expect(screen.getByText("Face Detection")).toBeTruthy();
    expect(screen.getByText("Installed")).toBeTruthy();
    expect(screen.getByText("Repair")).toBeTruthy();
  });

  it.each(["remote-unauthorized", "remote-bundle-missing", "remote-unreachable"] as const)(
    "shows the not-installed badge, not Repair, for a remote-gated candidate (%s)",
    (reason) => {
      const backgroundRemoval = makeBundleState({
        status: "error",
        compatibilityReason: reason,
        error: "The AI worker refused the bundle",
      });
      const faceDetection = makeBundleState({
        id: "face-detection",
        name: "Face Detection",
        description: "Detect faces",
        status: "installed",
        estimatedSize: "200-300 MB",
        enablesTools: ["blur-faces", "red-eye-removal", "smart-crop"],
      });
      useFeaturesStore.setState({
        bundles: [backgroundRemoval, faceDetection],
        installTool: vi.fn(),
        installBundle: vi.fn(),
      });

      render(
        <FeatureInstallPrompt
          bundle={backgroundRemoval}
          isAdmin
          toolId="passport-photo"
          toolName="Passport Photo"
        />,
      );

      expect(screen.getByText("Not installed")).toBeTruthy();
      expect(screen.queryByText("Repair")).toBeNull();
    },
  );
});

// Without a provider `t` defaults to `en`, where the pre-#1145 hardcoded
// literals and the catalog values are byte-identical, so an English assertion
// can't tell them apart. Render under a stored `de` choice instead.
describe("FeatureInstallPrompt download ETA (#1050)", () => {
  const NOW = 1_700_000_000_000;
  const MB = 1024 * 1024;
  const BUNDLE_ID = "background-removal";

  beforeEach(() => {
    storage.set("snapotter-locale", "de");
    // The real de chunk import can outlast findBy's 1 s budget on a slow host (#5202).
    vi.spyOn(localeLoaders, "de").mockResolvedValue({ de });
    apiPostMock.mockResolvedValue({ jobId: "job-eta" });
    useFeaturesStore.setState({ installBundle: realInstallBundle });
  });

  afterEach(() => {
    storage.clear();
    esInstances.list.length = 0;
    useFeaturesStore.setState({ installing: {}, errors: {}, queued: [] });
    vi.restoreAllMocks();
  });

  /** Start a real install and replay the given download frames into its stream. */
  async function startInstallWithFrames(
    frames: Array<{ at: number; percent: number; bytes: number; total: number; stage: string }>,
  ) {
    const install = useFeaturesStore.getState().installBundle(BUNDLE_ID);
    await vi.waitFor(() => expect(esInstances.list).toHaveLength(1));
    const es = esInstances.list[0];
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

  it("renders the ETA the byte rate implies while a download streams", async () => {
    // 100 MB in 10 s is 10 MB/s; 1200 MB of the 1400 MB left is two minutes.
    await startInstallWithFrames([
      { at: NOW, percent: 40, bytes: 100 * MB, total: 1400 * MB, stage: "Downloading... 0.1 GB" },
      {
        at: NOW + 10_000,
        percent: 60,
        bytes: 200 * MB,
        total: 1400 * MB,
        stage: "Downloading... 0.2 GB",
      },
    ]);

    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={makeBundleState()} isAdmin />
      </I18nProvider>,
    );

    expect(await screen.findByText(de.features.minutesLeft.replace("{mins}", "2"))).toBeTruthy();
    expect(screen.queryByText(/\{mins\}/)).toBeNull();
  });

  it("shows no estimate for a recovered install with no rate history", () => {
    // The reload path gets one frame from the server and no samples, so the
    // old straight-line estimate read "less than a minute" at 60%.
    useFeaturesStore.setState({
      installing: {
        [BUNDLE_ID]: {
          percent: 60,
          stage: "Downloading... 2.0 GB",
          bytes: 2_000 * MB,
          total: 5_000 * MB,
        },
      },
    });

    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={makeBundleState()} isAdmin />
      </I18nProvider>,
    );

    expect(screen.queryByText(/verbleibend/)).toBeNull();
    expect(screen.queryByText(de.features.lessThanMinute)).toBeNull();
  });

  it("shows a translated stage and no estimate once the download ends", async () => {
    useFeaturesStore.setState({
      installing: {
        [BUNDLE_ID]: { percent: 88, stage: "Extracting packages and models..." },
      },
    });

    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={makeBundleState()} isAdmin />
      </I18nProvider>,
    );

    expect(await screen.findByText(de.tools.processing.stageProcessing)).toBeTruthy();
    expect(screen.queryByText("Extracting packages and models...")).toBeNull();
    expect(screen.queryByText(/verbleibend/)).toBeNull();
  });

  // #1254: the rotating line used to be a hardcoded English array.
  it("renders the rotating progress line from the active locale", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    // Byte counts mark this as a live download, which is when the rotating
    // line shows; the stage text takes over for the later stages.
    useFeaturesStore.setState({
      installing: { [BUNDLE_ID]: { percent: 50, stage: "", bytes: 1, total: 2 } },
    });

    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={makeBundleState()} isAdmin />
      </I18nProvider>,
    );

    expect(await screen.findByText(de.features.progressMessages[0])).toBeTruthy();
    expect(screen.queryByText("Almost there... probably...")).toBeNull();
  });
});

describe("FeatureInstallPrompt non-admin branch (#5446)", () => {
  beforeEach(() => {
    trackMock.mockClear();
    useFeaturesStore.setState({ installing: {}, errors: {}, queued: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it("names the tool, points to Settings > AI Features, and shows the size", () => {
    render(<FeatureInstallPrompt bundle={makeBundleState()} isAdmin={false} />);

    expect(
      screen.getByText(en.features.notInstalledTitle.replace("{name}", "Background Removal")),
    ).toBeTruthy();
    expect(screen.getByText(en.features.adminCanInstall)).toBeTruthy();
    expect(screen.getByText(en.features.requiresDownload.replace("{size}", "4-5 GB"))).toBeTruthy();
    expect(screen.queryByText(en.features.notEnabledDescription)).toBeNull();
  });

  it("uses the tool name when one is provided", () => {
    render(
      <FeatureInstallPrompt bundle={makeBundleState()} isAdmin={false} toolName="Passport Photo" />,
    );

    expect(
      screen.getByText(en.features.notInstalledTitle.replace("{name}", "Passport Photo")),
    ).toBeTruthy();
  });

  it("records a non-admin request that is distinct from the admin prompt", () => {
    render(
      <FeatureInstallPrompt
        bundle={makeBundleState({ id: "face-detection" })}
        isAdmin={false}
        toolId="passport-photo"
      />,
    );

    expect(trackMock).toHaveBeenCalledWith("ai_bundle_requested", {
      bundle_id: "face-detection",
      tool_id: "passport-photo",
    });
    expect(trackMock).not.toHaveBeenCalledWith("ai_bundle_prompted", expect.anything());
  });

  it("records nothing once the bundle is installed", () => {
    render(
      <FeatureInstallPrompt
        bundle={makeBundleState({ status: "installed" })}
        isAdmin={false}
        toolId="passport-photo"
      />,
    );

    expect(trackMock).not.toHaveBeenCalled();
  });
});

// #4819: a tool's opens could not be split into "stopped at the bundle gate"
// and the rest, because the prompt impression carried no tool id.
describe("FeatureInstallPrompt impression analytics (#4819)", () => {
  beforeEach(() => {
    trackMock.mockClear();
    useFeaturesStore.setState({ installing: {}, errors: {}, queued: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it("tags the prompt impression with the tool that showed it", () => {
    render(
      <FeatureInstallPrompt
        bundle={makeBundleState({ id: "face-detection" })}
        isAdmin
        toolId="passport-photo"
        toolName="Passport Photo"
      />,
    );

    expect(trackMock).toHaveBeenCalledWith("ai_bundle_prompted", {
      bundle_id: "face-detection",
      tool_id: "passport-photo",
    });
  });

  it("sends only the bundle id when the prompt is not tied to a tool", () => {
    render(<FeatureInstallPrompt bundle={makeBundleState()} isAdmin />);

    expect(trackMock).toHaveBeenCalledWith("ai_bundle_prompted", {
      bundle_id: "background-removal",
    });
  });
});
