// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en, type FeatureBundleState } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// AiFeaturesSection polls disk usage on mount; keep it off the network.
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: vi.fn(async () => ({ totalBytes: 0 })),
}));

import { FeatureInstallPrompt } from "@/components/features/feature-install-prompt";
import { AiFeaturesSection } from "@/components/settings/ai-features-section";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFeaturesStore } from "@/stores/features-store";

function bundle(id: string, name: string, extra: Partial<FeatureBundleState> = {}) {
  return {
    id,
    name,
    description: name,
    status: "not_installed",
    installedVersion: null,
    estimatedSize: "200 MB",
    enablesTools: [],
    progress: null,
    error: null,
    ...extra,
  } satisfies FeatureBundleState;
}

const installBundle = vi.fn(async () => {});
const installTool = vi.fn(async () => {});

beforeEach(() => {
  installBundle.mockClear();
  installTool.mockClear();
  useFeaturesStore.setState({
    bundles: [
      bundle("ocr", "OCR", {
        compatibility: "incompatible",
        compatibilityReason: "remote-ocr-version-mismatch",
        enablesTools: ["ocr", "ocr-pdf"],
      }),
      bundle("transcription", "Transcription"),
    ],
    loaded: true,
    loadError: false,
    bundlesStale: false,
    installing: {},
    errors: {},
    queued: [],
    installAllActive: false,
    fetch: vi.fn(),
    installBundle,
    installTool,
  });
});

afterEach(() => {
  cleanup();
});

function card(name: string): HTMLElement {
  const title = screen.getAllByText(name)[0];
  const el = title.closest(".rounded-lg");
  if (!(el instanceof HTMLElement)) throw new Error(`no card for ${name}`);
  return el;
}

describe("AiFeaturesSection with a remote worker's unusable OCR runtime", () => {
  it("disables OCR's Install button and explains that the worker's runtime is incompatible", () => {
    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const ocr = card("OCR");
    expect(
      within(ocr).getByText(en.settings.aiFeatures.remoteOcrVersionMismatch),
    ).toBeInTheDocument();
    const button = within(ocr).getByRole("button", { name: en.settings.aiFeatures.install });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(en.settings.aiFeatures.remoteOcrVersionMismatch);
    fireEvent.click(button);
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("leaves other bundles installable", () => {
    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const other = card("Transcription");
    const button = within(other).getByRole("button", { name: en.settings.aiFeatures.install });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(installBundle).toHaveBeenCalledWith("transcription");
  });

  it.each([
    ["not-installed", en.settings.aiFeatures.remoteOcrNotInstalled],
    ["invalid-runtime", en.settings.aiFeatures.remoteOcrInvalidRuntime],
    ["unsupported-host", en.settings.aiFeatures.remoteOcrUnsupportedHost],
    ["probe-failed", en.settings.aiFeatures.remoteOcrProbeFailed],
    ["remote-ocr-version-mismatch", en.settings.aiFeatures.remoteOcrVersionMismatch],
  ])("shows compatibility reason %s as %s", (reason, message) => {
    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          compatibility: "incompatible",
          compatibilityReason: reason,
        }),
      ],
    });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    expect(within(card("OCR")).getByText(message)).toBeInTheDocument();
  });

  it("does not name a worker when the reason is the local unsupported host", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          compatibility: "incompatible",
          compatibilityReason: "unsupported-host",
        }),
      ],
    });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const ocr = card("OCR");
    expect(
      within(ocr).getByText(en.settings.aiFeatures.remoteOcrUnsupportedHost),
    ).toBeInTheDocument();
    expect(en.settings.aiFeatures.remoteOcrUnsupportedHost).not.toMatch(/AI worker/);
  });

  it("does not explain a local missing-pack reason as a worker problem", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          compatibility: "compatible",
          compatibilityReason: "descriptor-missing",
        }),
      ],
    });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const ocr = card("OCR");
    expect(within(ocr).queryByText(en.settings.aiFeatures.remoteOcrVersionMismatch)).toBeNull();
    expect(within(ocr).getByRole("button", { name: en.settings.aiFeatures.install })).toBeEnabled();
  });
});

describe("FeatureInstallPrompt with a remote worker's unusable OCR runtime", () => {
  const ocr = bundle("ocr", "OCR", {
    compatibility: "incompatible",
    compatibilityReason: "remote-ocr-version-mismatch",
  });

  it("disables the enable button and explains the worker's runtime is incompatible", () => {
    useFeaturesStore.setState({ bundles: [ocr], installTool });
    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={ocr} isAdmin toolName="OCR" />
      </I18nProvider>,
    );

    const button = screen.getByRole("button", { name: `Enable OCR` });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(en.settings.aiFeatures.remoteOcrVersionMismatch);
    expect(screen.getByText(en.settings.aiFeatures.remoteOcrVersionMismatch)).toBeInTheDocument();
    fireEvent.click(button);
    expect(installTool).not.toHaveBeenCalled();
  });
});
