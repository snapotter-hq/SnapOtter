// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// AiFeaturesSection polls disk usage on mount; keep it off the network.
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: vi.fn(async () => ({ totalBytes: 0 })),
}));

import { AiFeaturesSection } from "@/components/settings/ai-features-section";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFeaturesStore } from "@/stores/features-store";

function renderSection(canReseedVenv: boolean) {
  useFeaturesStore.setState({
    bundles: [],
    loaded: true,
    loadError: false,
    bundlesStale: false,
    installing: {},
    errors: {},
    queued: [],
    canceling: [],
    installAllActive: false,
    canReseedVenv,
    resetVenvKept: false,
    resetError: null,
    fetch: vi.fn(),
  });
  render(
    <I18nProvider>
      <AiFeaturesSection />
    </I18nProvider>,
  );
}

const { aiFeatures } = en.settings;
const resetButton = () => screen.getByRole("button", { name: aiFeatures.resetButton });

afterEach(() => {
  cleanup();
});

describe("Reset copy follows what the install can do (#1137)", () => {
  it("promises a full wipe where the shared venv can be reseeded", () => {
    renderSection(true);

    expect(screen.getByText(aiFeatures.resetDescription)).toBeInTheDocument();
    expect(screen.queryByText(aiFeatures.resetDescriptionPartial)).not.toBeInTheDocument();

    fireEvent.click(resetButton());
    expect(screen.getByText(aiFeatures.resetConfirmMessage)).toBeInTheDocument();
    expect(screen.queryByText(aiFeatures.resetConfirmMessagePartial)).not.toBeInTheDocument();
  });

  it("tells a native install the shared venv is kept before the click", () => {
    renderSection(false);

    expect(screen.getByText(aiFeatures.resetDescriptionPartial)).toBeInTheDocument();
    expect(screen.queryByText(aiFeatures.resetDescription)).not.toBeInTheDocument();

    fireEvent.click(resetButton());
    expect(screen.getByText(aiFeatures.resetConfirmMessagePartial)).toBeInTheDocument();
    expect(screen.queryByText(aiFeatures.resetConfirmMessage)).not.toBeInTheDocument();
  });
});
