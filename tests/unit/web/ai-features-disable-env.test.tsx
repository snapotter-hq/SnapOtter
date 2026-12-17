// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en, type FeatureBundleState } from "@snapotter/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: vi.fn(async () => ({ totalBytes: 0 })),
}));

import { AiFeaturesSection } from "@/components/settings/ai-features-section";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFeaturesStore } from "@/stores/features-store";
import { useSettingsStore } from "@/stores/settings-store";

const bundle: FeatureBundleState = {
  id: "face-detection",
  name: "Face Detection",
  description: "Detect and blur faces",
  status: "not_installed",
  installedVersion: null,
  estimatedSize: "200 MB",
  enablesTools: [],
  progress: null,
  error: null,
};

const fetchFeatures = vi.fn(async () => {});

beforeEach(() => {
  fetchFeatures.mockClear();
  useSettingsStore.setState({ settings: {} });
  useFeaturesStore.setState({
    bundles: [bundle],
    loaded: true,
    loadError: false,
    bundlesStale: false,
    installing: {},
    errors: {},
    queued: [],
    canceling: [],
    installAllActive: false,
    canReseedVenv: true,
    resetVenvKept: false,
    resetError: null,
    fetch: fetchFeatures,
  });
});

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ settings: {} });
});

describe("AiFeaturesSection with DISABLE_AI_TOOLS (#6090)", () => {
  it("hides install controls and explains why AI tools are off", async () => {
    useSettingsStore.setState({ settings: { disableAiTools: "true" } });
    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      en.settings.aiFeatures.disabledByEnv,
    );
    expect(
      screen.queryByRole("button", { name: en.settings.aiFeatures.installAll }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: en.settings.aiFeatures.install }),
    ).not.toBeInTheDocument();
    expect(fetchFeatures).not.toHaveBeenCalled();
  });
});
