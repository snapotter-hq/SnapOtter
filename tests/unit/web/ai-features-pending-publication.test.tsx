// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en, type FeatureBundleState } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: vi.fn(async () => ({ totalBytes: 0 })),
}));

import { FeatureInstallPrompt } from "@/components/features/feature-install-prompt";
import { AiFeaturesSection } from "@/components/settings/ai-features-section";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFeaturesStore } from "@/stores/features-store";

// The jsdom env here has no working localStorage; the provider reads the
// stored locale choice from it, so give it a real in-memory one.
const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

function renderWithProviders(ui: ReactNode) {
  return render(
    <MemoryRouter>
      <I18nProvider>{ui}</I18nProvider>
    </MemoryRouter>,
  );
}

type TestBundleState = FeatureBundleState & { pendingPublication?: boolean };

function bundle(id: string, name: string, extra: Partial<TestBundleState> = {}): TestBundleState {
  return {
    id,
    name,
    description: name,
    status: "not_installed",
    installedVersion: null,
    estimatedSize: "2-3 GB",
    enablesTools: [],
    progress: null,
    error: null,
    ...extra,
  };
}

const installBundle = vi.fn(async () => {});
const installTool = vi.fn(async () => {});
const installAll = vi.fn(async () => {});

beforeEach(() => {
  installBundle.mockClear();
  installTool.mockClear();
  installAll.mockClear();
  useFeaturesStore.setState({
    bundles: [
      bundle("blip-image-captioning", "AI Alt Text", { pendingPublication: true }),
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
    installAll,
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

describe("AiFeaturesSection pending-publication bundles", () => {
  it("disables Install and says the bundle isn't published yet", () => {
    renderWithProviders(<AiFeaturesSection />);

    const pending = card("AI Alt Text");
    const button = within(pending).getByRole("button", { name: en.settings.aiFeatures.install });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(en.settings.aiFeatures.notPublished);
    expect(within(pending).getByText(en.settings.aiFeatures.notPublished)).toBeInTheDocument();
    fireEvent.click(button);
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("keeps other bundles installable", () => {
    renderWithProviders(<AiFeaturesSection />);

    const other = card("Transcription");
    const button = within(other).getByRole("button", { name: en.settings.aiFeatures.install });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(installBundle).toHaveBeenCalledWith("transcription");
  });

  it("does not count pending bundles as installable for Install All", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("blip-image-captioning", "AI Alt Text", { pendingPublication: true }),
        bundle("transcription", "Transcription", { status: "installed" }),
      ],
    });
    renderWithProviders(<AiFeaturesSection />);

    expect(screen.getByRole("button", { name: en.settings.aiFeatures.installAll })).toBeDisabled();
  });
});

describe("FeatureInstallPrompt pending-publication bundles", () => {
  const pending = bundle("blip-image-captioning", "AI Alt Text", {
    pendingPublication: true,
    enablesTools: ["alt-text"],
  });

  it("disables the enable button and says the bundle isn't published yet", () => {
    useFeaturesStore.setState({ bundles: [pending] });
    renderWithProviders(
      <FeatureInstallPrompt bundle={pending} isAdmin toolId="alt-text" toolName="AI Alt Text" />,
    );

    const button = screen.getByRole("button", { name: /AI Alt Text/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(en.settings.aiFeatures.notPublished);
    expect(screen.getByText(en.settings.aiFeatures.notPublished)).toBeInTheDocument();
    fireEvent.click(button);
    expect(installTool).not.toHaveBeenCalled();
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("tells non-admins it isn't published instead of pointing at installation", () => {
    useFeaturesStore.setState({ bundles: [pending] });
    renderWithProviders(
      <FeatureInstallPrompt bundle={pending} isAdmin={false} toolName="AI Alt Text" />,
    );

    expect(screen.getByText(en.settings.aiFeatures.notPublished)).toBeInTheDocument();
    expect(screen.queryByText(en.features.adminCanInstall)).toBeNull();
  });
});
