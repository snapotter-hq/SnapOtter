// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en, FEATURE_BUNDLES, type FeatureBundleState } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const processor = vi.hoisted(() => ({
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ hasPermission }) }));
vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    ...processor,
    processing: false,
    error: null,
    downloadUrl: null,
    originalSize: null,
    processedSize: null,
    progress: { phase: "idle", percent: 0, elapsed: 0 },
  }),
}));

import { RestorePhotoSettings } from "@/components/tools/restore-photo-settings";
import { format } from "@/lib/format";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

const COLORIZE_BUNDLE_ID = "object-eraser-colorize";

function bundle(id: string, status: FeatureBundleState["status"]): FeatureBundleState {
  const info = FEATURE_BUNDLES[id];
  return {
    id: info.id,
    name: info.name,
    description: info.description,
    status,
    installedVersion: status === "installed" ? "1.0.0" : null,
    estimatedSize: info.estimatedSize,
    enablesTools: info.enablesTools,
    progress: null,
    error: null,
  };
}

function colorizeCheckbox(): HTMLInputElement {
  const label = screen.getByText(en.toolSettings["restore-photo"].autoColorize).closest("label");
  const input = label?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!input) throw new Error("Auto-Colorize checkbox not found");
  return input;
}

beforeEach(() => {
  stubBlobUrls({ createObjectURL: () => "blob:mock-1" });
  hasPermission.mockReturnValue(true);
  processor.processFiles.mockReset();
  processor.processAllFiles.mockReset();
  useFeaturesStore.setState({
    bundles: [
      bundle("photo-restoration", "installed"),
      bundle(COLORIZE_BUNDLE_ID, "not_installed"),
    ],
    loaded: true,
    loadError: false,
    installing: {},
    errors: {},
    queued: [],
    installAllActive: false,
    installBundle: vi.fn(),
  });
  useFileStore.getState().reset();
  useFileStore.getState().setFiles([new File(["png"], "photo.png", { type: "image/png" })]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useFileStore.getState().reset();
  vi.unstubAllGlobals();
});

describe("restore-photo Auto-Colorize pack gate", () => {
  it("does not gate restoration when colorize is unchecked", () => {
    render(<RestorePhotoSettings />);

    expect(screen.queryByTestId("restore-photo-colorize-gate")).toBeNull();
    const submit = screen.getByTestId("restore-photo-submit");
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(processor.processFiles).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processor.processFiles).mock.calls[0]?.[1]).toMatchObject({ colorize: false });
  });

  it("shows the install prompt and blocks submit when colorize is checked without the pack", () => {
    render(<RestorePhotoSettings />);

    fireEvent.click(colorizeCheckbox());

    const gate = screen.getByTestId("restore-photo-colorize-gate");
    expect(gate).toHaveTextContent(
      format(en.features.requiresDownload, {
        size: FEATURE_BUNDLES[COLORIZE_BUNDLE_ID].estimatedSize,
      }),
    );
    const install = screen.getByTestId("restore-photo-install-colorize");
    expect(install).toBeEnabled();
    const submit = screen.getByTestId("restore-photo-submit");
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(processor.processFiles).not.toHaveBeenCalled();

    fireEvent.click(install);
    expect(useFeaturesStore.getState().installBundle).toHaveBeenCalledWith(COLORIZE_BUNDLE_ID);

    fireEvent.click(colorizeCheckbox());
    expect(screen.queryByTestId("restore-photo-colorize-gate")).toBeNull();
    expect(submit).toBeEnabled();
  });

  it("runs colorize without a prompt once object-eraser-colorize is installed", () => {
    useFeaturesStore.setState({
      bundles: [bundle("photo-restoration", "installed"), bundle(COLORIZE_BUNDLE_ID, "installed")],
    });
    render(<RestorePhotoSettings />);

    fireEvent.click(colorizeCheckbox());

    expect(screen.queryByTestId("restore-photo-colorize-gate")).toBeNull();
    const submit = screen.getByTestId("restore-photo-submit");
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(processor.processFiles).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processor.processFiles).mock.calls[0]?.[1]).toMatchObject({ colorize: true });
  });

  it("shows installing state and disables the install button while installing or queued", () => {
    const { unmount } = render(<RestorePhotoSettings />);
    fireEvent.click(colorizeCheckbox());
    expect(screen.getByTestId("restore-photo-install-colorize")).toBeEnabled();
    unmount();

    useFeaturesStore.setState({
      installing: { [COLORIZE_BUNDLE_ID]: { percent: 35, stage: "downloading" } },
    });
    const { unmount: unmountInstalling } = render(<RestorePhotoSettings />);
    fireEvent.click(colorizeCheckbox());
    const installingButton = screen.getByTestId("restore-photo-install-colorize");
    expect(installingButton).toBeDisabled();
    expect(installingButton).toHaveTextContent(en.settings.aiFeatures.installing);
    unmountInstalling();

    useFeaturesStore.setState({ installing: {}, queued: [COLORIZE_BUNDLE_ID] });
    render(<RestorePhotoSettings />);
    fireEvent.click(colorizeCheckbox());
    const queuedButton = screen.getByTestId("restore-photo-install-colorize");
    expect(queuedButton).toBeDisabled();
    expect(queuedButton).toHaveTextContent(en.settings.aiFeatures.installing);
  });

  it("hides install guidance for non-admins but still blocks submit", () => {
    hasPermission.mockReturnValue(false);
    render(<RestorePhotoSettings />);

    fireEvent.click(colorizeCheckbox());

    expect(screen.getByTestId("restore-photo-colorize-gate")).toBeInTheDocument();
    expect(screen.queryByTestId("restore-photo-install-colorize")).toBeNull();
    expect(screen.getByText(en.features.notEnabledDescription)).toBeInTheDocument();
    expect(screen.getByTestId("restore-photo-submit")).toBeDisabled();
  });

  it("shows incompatibility guidance without an install action", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("photo-restoration", "installed"),
        {
          ...bundle(COLORIZE_BUNDLE_ID, "error"),
          compatibility: "incompatible",
          compatibilityReason: "unsupported-host",
        },
      ],
    });
    render(<RestorePhotoSettings />);

    fireEvent.click(colorizeCheckbox());

    expect(
      screen.getByText(
        format(en.errors.featureIncompatible, {
          feature: en.featureBundles[COLORIZE_BUNDLE_ID].name,
        }),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("restore-photo-install-colorize")).toBeNull();
    expect(screen.getByTestId("restore-photo-submit")).toBeDisabled();
  });

  it("shows remote worker gate guidance without an install action", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("photo-restoration", "installed"),
        {
          ...bundle(COLORIZE_BUNDLE_ID, "error"),
          compatibility: "compatible",
          compatibilityReason: "remote-unreachable",
          error: "The remote AI worker is unreachable; check AI_REMOTE_URL",
        },
      ],
    });
    render(<RestorePhotoSettings />);

    fireEvent.click(colorizeCheckbox());

    expect(screen.getByText(en.errors.remoteWorkerUnreachable)).toBeInTheDocument();
    expect(screen.queryByTestId("restore-photo-install-colorize")).toBeNull();
    expect(screen.getByTestId("restore-photo-submit")).toBeDisabled();
  });
});
