// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en, type FeatureBundleState } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useAuth = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-auth", () => ({ useAuth }));

const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

import { OcrQualityControl, useOcrQuality } from "@/components/tools/ocr-quality-control";
import { I18nProvider, localeLoaders } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { useFeaturesStore } from "@/stores/features-store";

function ocrBundle(overrides: Partial<FeatureBundleState> = {}): FeatureBundleState {
  return {
    id: "ocr",
    name: "OCR",
    description: "Accurate local OCR",
    status: "not_installed",
    installedVersion: null,
    estimatedSize: "300 MB",
    downloadBytes: 293_502_277,
    missingDownloadBytes: 293_502_277,
    compatibility: "compatible",
    compatibilityReason: "descriptor-missing",
    selectedTarget: "linux-amd64-cpu-py312",
    healthyGeneration: null,
    availableQualities: ["fast"],
    enablesTools: ["ocr", "ocr-pdf"],
    progress: null,
    error: null,
    ...overrides,
  };
}

function Harness({ initialLanguage = "auto" }: { initialLanguage?: string }) {
  const [language, setLanguage] = useState(initialLanguage);
  const { quality, setQuality, canRun } = useOcrQuality(language);
  return (
    <>
      <output data-testid="quality">{quality}</output>
      <output data-testid="can-run">{String(canRun)}</output>
      <output data-testid="language">{language}</output>
      <button type="button" onClick={() => setLanguage(language === "ko" ? "auto" : "ko")}>
        Toggle Korean
      </button>
      <OcrQualityControl quality={quality} language={language} onChange={setQuality} />
    </>
  );
}

beforeEach(() => {
  // The real de chunk import can outlast findBy's 1 s budget on a slow host (#5202).
  vi.spyOn(localeLoaders, "de").mockResolvedValue({ de });
  storage.clear();
  useAuth.mockReturnValue({ hasPermission: () => true });
  useFeaturesStore.setState({
    bundles: [ocrBundle()],
    loaded: true,
    loadError: false,
    installing: {},
    errors: {},
    queued: [],
    installAllActive: false,
    installBundle: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("OCR optional accurate pack control", () => {
  it("defaults to runnable Fast and offers an exact-size install for an accurate tier", () => {
    const installBundle = vi.fn();
    useFeaturesStore.setState({ installBundle });
    render(<Harness />);

    expect(screen.getByTestId("quality")).toHaveTextContent("fast");
    expect(screen.getByTestId("can-run")).toHaveTextContent("true");

    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByTestId("can-run")).toHaveTextContent("false");
    expect(screen.getByText(/279\.9 MB/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Enable OCR/ }));
    expect(installBundle).toHaveBeenCalledWith("ocr");
  });

  it("defaults to Best when a healthy accurate runtime advertises it", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "installed",
          installedVersion: "3.0.0",
          missingDownloadBytes: 0,
          healthyGeneration: "generation-1",
          availableQualities: ["fast", "balanced", "best"],
        }),
      ],
    });

    render(<Harness />);

    expect(screen.getByTestId("quality")).toHaveTextContent("best");
    expect(screen.getByTestId("can-run")).toHaveTextContent("true");
    expect(screen.queryByRole("button", { name: /Enable OCR/ })).toBeNull();
  });

  it("defaults to Balanced when it is the best healthy accurate tier", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "installed",
          installedVersion: "3.0.0",
          missingDownloadBytes: 0,
          healthyGeneration: "generation-1",
          availableQualities: ["fast", "balanced"],
        }),
      ],
    });

    render(<Harness />);

    expect(screen.getByTestId("quality")).toHaveTextContent("balanced");
    expect(screen.getByTestId("can-run")).toHaveTextContent("true");
  });

  it("disables Fast with accessible guidance and requires the accurate pack for Korean", () => {
    render(<Harness initialLanguage="ko" />);

    expect(screen.getByTestId("quality")).toHaveTextContent("best");
    expect(screen.getByTestId("can-run")).toHaveTextContent("false");
    expect(screen.getByRole("button", { name: "Fast" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Fast" })).toHaveAccessibleDescription(
      /does not support Korean.*Accurate OCR pack.*Balanced or Best/i,
    );
    expect(screen.getByRole("button", { name: /Enable OCR/ })).toBeInTheDocument();
  });

  it("derives Balanced for Korean when it is the only available accurate tier", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "installed",
          installedVersion: "3.0.0",
          missingDownloadBytes: 0,
          healthyGeneration: "generation-1",
          availableQualities: ["fast", "balanced"],
        }),
      ],
    });

    render(<Harness initialLanguage="ko" />);

    expect(screen.getByTestId("quality")).toHaveTextContent("balanced");
    expect(screen.getByTestId("can-run")).toHaveTextContent("true");
  });

  it("restores ordinary defaults after switching away from Korean", () => {
    render(<Harness />);

    expect(screen.getByTestId("quality")).toHaveTextContent("fast");
    fireEvent.click(screen.getByRole("button", { name: "Toggle Korean" }));
    expect(screen.getByTestId("quality")).toHaveTextContent("best");
    expect(screen.getByRole("button", { name: "Fast" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Toggle Korean" }));
    expect(screen.getByTestId("quality")).toHaveTextContent("fast");
    expect(screen.getByRole("button", { name: "Fast" })).toBeEnabled();
  });

  it("renders the localized incompatible message instead of raw compatibilityReason slug on incompatible hosts (#3995)", async () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          compatibility: "incompatible",
          compatibilityReason: "unsupported-host",
          missingDownloadBytes: null,
          error: null,
        }),
      ],
    });
    storage.set("snapotter-locale", "de");

    render(
      <I18nProvider>
        <Harness />
      </I18nProvider>,
    );

    const balancedButton = await screen.findByRole("button", {
      name: de.toolSettings["remove-gif-background"].qualityBalanced,
    });
    fireEvent.click(balancedButton);

    const expected = format(de.errors.featureIncompatible, {
      feature: de.featureBundles.ocr.name,
    });
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText("unsupported-host")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: format(de.features.enableButton, { name: de.featureBundles.ocr.name }),
      }),
    ).toBeNull();
  });

  it("preserves explicit bundle.error when an incompatible bundle carries one", () => {
    const explicitError =
      "Accurate OCR requires 4 GiB configured memory, but this container has 3 GiB; Fast OCR remains available";
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          compatibility: "incompatible",
          compatibilityReason: "insufficient-memory",
          missingDownloadBytes: null,
          error: explicitError,
        }),
      ],
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Best" }));

    expect(screen.getByText(explicitError)).toBeInTheDocument();
    expect(
      screen.queryByText(
        format(en.errors.featureIncompatible, { feature: en.featureBundles.ocr.name }),
      ),
    ).toBeNull();
  });

  it("shows non-admin guidance instead of the install button when the user lacks features:manage", () => {
    useAuth.mockReturnValue({ hasPermission: () => false });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByText(en.features.notEnabledDescription)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Enable OCR/ })).toBeNull();
  });

  it("disables the install button while installing or queued and renders installError", () => {
    useFeaturesStore.setState({
      installing: { ocr: { percent: 45, stage: "downloading" } },
      errors: { ocr: "Disk full" },
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    const installButton = screen.getByRole("button", {
      name: en.settings.aiFeatures.installing,
    });
    expect(installButton).toBeDisabled();
    expect(screen.getByText("Disk full")).toBeInTheDocument();
  });

  it("surfaces server bundle.error when compatibility is invalid or compatible (#3997)", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "invalid",
          compatibilityReason: "descriptor-invalid",
          missingDownloadBytes: null,
          error: "OCR runtime descriptor is invalid",
        }),
      ],
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByText("OCR runtime descriptor is invalid")).toBeInTheDocument();
  });

  it("names the worker and offers no download when the remote AI worker is unreachable", () => {
    const installBundle = vi.fn();
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "compatible",
          compatibilityReason: "remote-unreachable",
          missingDownloadBytes: 0,
          error:
            "The remote AI worker is unreachable; check the worker, AI_REMOTE_URL and AI_REMOTE_TOKEN",
        }),
      ],
      installBundle,
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByText(en.errors.remoteWorkerUnreachable)).toBeInTheDocument();
    expect(screen.queryByText(/requires an additional download/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Enable OCR/ })).toBeNull();
    expect(screen.queryByText(/remote AI worker is unreachable; check/)).toBeNull();
    expect(screen.getByTestId("can-run")).toHaveTextContent("false");

    fireEvent.click(screen.getByRole("button", { name: "Fast" }));
    expect(screen.getByTestId("quality")).toHaveTextContent("fast");
    expect(screen.getByTestId("can-run")).toHaveTextContent("true");
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("names the rejected token and offers no download when the worker rejects AI_REMOTE_TOKEN", () => {
    const installBundle = vi.fn();
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "compatible",
          compatibilityReason: "remote-unauthorized",
          missingDownloadBytes: 0,
          error: "The remote AI worker rejected AI_REMOTE_TOKEN; Fast OCR remains available",
        }),
      ],
      installBundle,
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByText(en.errors.remoteWorkerUnauthorized)).toBeInTheDocument();
    expect(screen.queryByText(/requires an additional download/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Enable OCR/ })).toBeNull();
    expect(screen.queryByText(/rejected AI_REMOTE_TOKEN; Fast/)).toBeNull();
    expect(screen.getByTestId("can-run")).toHaveTextContent("false");

    fireEvent.click(screen.getByRole("button", { name: "Fast" }));
    expect(screen.getByTestId("quality")).toHaveTextContent("fast");
    expect(screen.getByTestId("can-run")).toHaveTextContent("true");
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("names the rejected token ahead of a broken local runtime (#6526)", () => {
    const installBundle = vi.fn();
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "invalid",
          compatibilityReason: "remote-unauthorized",
          error: "OCR runtime descriptor is invalid",
        }),
      ],
      installBundle,
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByText(en.errors.remoteWorkerUnauthorized)).toBeInTheDocument();
    expect(screen.queryByText("OCR runtime descriptor is invalid")).toBeNull();
    expect(screen.queryByRole("button", { name: /Enable OCR/ })).toBeNull();
    expect(screen.getByTestId("can-run")).toHaveTextContent("false");
  });

  it("still offers the local pack when the worker is down and fallback allows local installs", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          compatibility: "compatible",
          compatibilityReason: "descriptor-missing",
          error: "The remote AI worker is unreachable; check the worker",
        }),
      ],
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));

    expect(screen.getByText(/requires an additional download/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Enable OCR/ })).toBeEnabled();
    expect(screen.queryByText(en.errors.remoteWorkerUnreachable)).toBeNull();
  });

  it("names the worker and offers no download when the worker lacks the OCR runtime", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "compatible",
          compatibilityReason: "remote-bundle-missing",
          missingDownloadBytes: 0,
          error:
            "The remote AI worker has no Accurate OCR runtime and AI_REMOTE_FALLBACK=none blocks local fallback; Fast OCR remains available",
        }),
      ],
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Best" }));

    expect(
      screen.getByText(
        format(en.errors.remoteWorkerBundleMissing, {
          feature: en.settings.aiFeatures.importOcr,
        }),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/requires an additional download/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Enable OCR/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Fast" })).toBeEnabled();
  });

  it("prefers local installError over server bundle.error and avoids duplicating bundle.error when incompatible (#3997)", () => {
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "compatible",
          compatibilityReason: "artifact-incompatible",
          error: "OCR runtime artifact is incompatible with this host or SnapOtter version",
        }),
      ],
    });

    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Best" }));
    expect(
      screen.getByText("OCR runtime artifact is incompatible with this host or SnapOtter version"),
    ).toBeInTheDocument();

    unmount();
    useFeaturesStore.setState({
      bundles: [
        ocrBundle({
          status: "error",
          compatibility: "compatible",
          compatibilityReason: "artifact-incompatible",
          error: "OCR runtime artifact is incompatible with this host or SnapOtter version",
        }),
      ],
      errors: { ocr: "Network timeout" },
    });

    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Best" }));
    expect(screen.getByText("Network timeout")).toBeInTheDocument();
    expect(
      screen.queryByText(
        "OCR runtime artifact is incompatible with this host or SnapOtter version",
      ),
    ).toBeNull();
  });
});
