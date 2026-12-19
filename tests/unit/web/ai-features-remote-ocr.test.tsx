// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en, type FeatureBundleState } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// AiFeaturesSection polls disk usage on mount; keep it off the network.
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: vi.fn(async () => ({ totalBytes: 0 })),
}));

import { FeatureInstallPrompt } from "@/components/features/feature-install-prompt";
import { AiFeaturesSection } from "@/components/settings/ai-features-section";
import { I18nProvider } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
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
const uninstallBundle = vi.fn(async () => {});
const reinstallBundle = vi.fn(async () => {});

beforeEach(() => {
  installBundle.mockClear();
  installTool.mockClear();
  uninstallBundle.mockClear();
  reinstallBundle.mockClear();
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
    uninstallBundle,
    reinstallBundle,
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

describe("AiFeaturesSection OCR local and worker runtimes (#6509)", () => {
  function renderOcr(extra: Partial<FeatureBundleState>) {
    useFeaturesStore.setState({
      bundles: [bundle("ocr", "OCR", { status: "installed", ...extra })],
    });
    render(
      <MemoryRouter>
        <I18nProvider>
          <AiFeaturesSection />
        </I18nProvider>
      </MemoryRouter>,
    );
    return card("OCR");
  }

  function renderBundleState(
    id: string,
    name: string,
    extra: Partial<FeatureBundleState>,
  ): HTMLElement {
    useFeaturesStore.setState({
      bundles: [bundle(id, name, extra)],
    });
    render(
      <MemoryRouter>
        <I18nProvider>
          <AiFeaturesSection />
        </I18nProvider>
      </MemoryRouter>,
    );
    return card(name);
  }

  it("shows that the worker runtime runs OCR and hides local controls when no local runtime exists", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(within(ocr).getByText(en.settings.aiFeatures.installedOnWorker)).toBeInTheDocument();
    expect(
      within(ocr).getByText(format(en.settings.aiFeatures.workerVersion, { version: "1.2.3" })),
    ).toBeInTheDocument();
    expect(within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repair })).toBeNull();
    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeNull();
    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeNull();
    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    ).toBeNull();
  });

  it("shows both versions and labels local controls when both runtimes are installed", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: "9.9.9",
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(within(ocr).getByText(en.settings.aiFeatures.installedOnWorker)).toBeInTheDocument();
    expect(
      within(ocr).getByText(format(en.settings.aiFeatures.workerVersion, { version: "1.2.3" })),
    ).toBeInTheDocument();
    expect(
      within(ocr).getByText(format(en.settings.aiFeatures.localVersion, { version: "9.9.9" })),
    ).toBeInTheDocument();
    fireEvent.click(within(ocr).getByRole("button", { name: en.settings.aiFeatures.repairLocal }));
    expect(reinstallBundle).toHaveBeenCalledWith("ocr");
    fireEvent.click(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    );
    fireEvent.click(within(ocr).getByRole("button", { name: en.common.confirm }));
    expect(uninstallBundle).toHaveBeenCalledWith("ocr");
  });

  it("bounds and flattens worker-supplied version labels in the card", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: `9.9.9\u202e\n${"y".repeat(500)}`,
      remoteInstalled: true,
      remoteInstalledVersion: `1.2.3\u202e\n${"x".repeat(500)}`,
    });

    expect(
      within(ocr).getByText(
        format(en.settings.aiFeatures.workerVersion, {
          version: `1.2.3 ${"x".repeat(58)}`,
        }),
      ),
    ).toBeInTheDocument();
    expect(
      within(ocr).getByText(
        format(en.settings.aiFeatures.localVersion, {
          version: `9.9.9 ${"y".repeat(58)}`,
        }),
      ),
    ).toBeInTheDocument();
    expect(ocr.textContent).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(ocr.textContent).not.toContain("x".repeat(100));
    expect(ocr.textContent).not.toContain("y".repeat(100));
  });

  it("drops a control-only worker version while keeping the worker status", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      remoteInstalled: true,
      remoteInstalledVersion: "\u202e\u200b\n",
    });

    expect(within(ocr).getByText(en.settings.aiFeatures.installedOnWorker)).toBeInTheDocument();
    expect(ocr.textContent).not.toContain(
      en.settings.aiFeatures.workerVersion.split("{version}")[0],
    );
    expect(ocr.textContent).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  it("keeps ordinary local controls and shows the local version when only this host runs OCR", () => {
    const ocr = renderOcr({
      installedVersion: "9.9.9",
      localInstalledVersion: "9.9.9",
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(within(ocr).queryByText(en.settings.aiFeatures.installedOnWorker)).toBeNull();
    expect(
      within(ocr).queryByText(format(en.settings.aiFeatures.workerVersion, { version: "9.9.9" })),
    ).toBeNull();
    expect(within(ocr).getByText(en.settings.aiFeatures.installed)).toBeInTheDocument();
    expect(
      within(ocr).getByText(format(en.settings.aiFeatures.localVersion, { version: "9.9.9" })),
    ).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.repair }),
    ).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeInTheDocument();
    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeNull();
  });

  it("hides local controls for a versionless bundle the worker alone provides", () => {
    const transcription = renderBundleState("transcription", "Transcription", {
      status: "installed",
      installedVersion: "remote",
      localInstalledVersion: null,
      remoteInstalled: true,
      remoteInstalledVersion: null,
    });

    expect(
      within(transcription).getByText(en.settings.aiFeatures.installedOnWorker),
    ).toBeInTheDocument();
    expect(
      within(transcription).queryByRole("button", { name: en.settings.aiFeatures.repair }),
    ).toBeNull();
    expect(
      within(transcription).queryByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeNull();
  });

  it("labels local controls for a versionless worker bundle when this host also has one", () => {
    const transcription = renderBundleState("transcription", "Transcription", {
      status: "installed",
      installedVersion: "1.0.0",
      localInstalledVersion: "1.0.0",
      remoteInstalled: true,
      remoteInstalledVersion: null,
    });

    expect(
      within(transcription).getByText(en.settings.aiFeatures.installedOnWorker),
    ).toBeInTheDocument();
    expect(
      within(transcription).getByText(
        format(en.settings.aiFeatures.localVersion, { version: "1.0.0" }),
      ),
    ).toBeInTheDocument();
    expect(
      within(transcription).getByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeInTheDocument();
    expect(
      within(transcription).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    ).toBeInTheDocument();
  });

  it.each([
    ["queued", {}],
    ["error", { error: "pack download failed" }],
  ] as const)(
    "still names the usable worker runtime while a local install is %s",
    (status, extra) => {
      const ocr = renderOcr({
        status,
        installedVersion: "1.2.3",
        localInstalledVersion: null,
        remoteInstalled: true,
        remoteInstalledVersion: "1.2.3",
        ...extra,
      });

      expect(within(ocr).getByText(en.settings.aiFeatures.installedOnWorker)).toBeInTheDocument();
      expect(
        within(ocr).getByText(format(en.settings.aiFeatures.workerVersion, { version: "1.2.3" })),
      ).toBeInTheDocument();
    },
  );

  it("keeps local Repair and Uninstall for a local runtime that cannot run while the worker serves OCR (#6522)", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(within(ocr).getByText(en.settings.aiFeatures.installedOnWorker)).toBeInTheDocument();
    expect(within(ocr).queryByText(/^Local version:/)).toBeNull();
    fireEvent.click(within(ocr).getByRole("button", { name: en.settings.aiFeatures.repairLocal }));
    expect(reinstallBundle).toHaveBeenCalledWith("ocr");
    fireEvent.click(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    );
    fireEvent.click(within(ocr).getByRole("button", { name: en.common.confirm }));
    expect(uninstallBundle).toHaveBeenCalledWith("ocr");
  });

  it.each([
    ["a local runtime that cannot run", null],
    ["a healthy local runtime", "9.9.9"],
  ])(
    "offers only Uninstall for %s when this host would refuse the reinstall (#6522)",
    (_label, localInstalledVersion) => {
      const ocr = renderOcr({
        installedVersion: "1.2.3",
        localInstalledVersion,
        localInstallPresent: true,
        localInstallBlocked: true,
        remoteInstalled: true,
        remoteInstalledVersion: "1.2.3",
      });

      expect(
        within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repairLocal }),
      ).toBeNull();
      expect(within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repair })).toBeNull();
      fireEvent.click(
        within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
      );
      fireEvent.click(within(ocr).getByRole("button", { name: en.common.confirm }));
      expect(uninstallBundle).toHaveBeenCalledWith("ocr");
      expect(reinstallBundle).not.toHaveBeenCalled();
    },
  );

  it("keeps local controls for a versionless local install the worker also provides (#6522)", () => {
    const transcription = renderBundleState("transcription", "Transcription", {
      status: "installed",
      installedVersion: "remote",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: null,
    });

    expect(
      within(transcription).getByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeInTheDocument();
    expect(
      within(transcription).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    ).toBeInTheDocument();
  });

  it("hides local controls when the server reports nothing installed here (#6522)", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      localInstallPresent: false,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeNull();
    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    ).toBeNull();
  });

  it("says the local OCR copy can't run while a worker serves (#6534)", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(within(ocr).getByText(en.settings.aiFeatures.installedOnWorker)).toBeInTheDocument();
    expect(within(ocr).getByText(en.settings.aiFeatures.localCopyUnusable)).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    ).toBeInTheDocument();
  });

  it("says this server can't run a local OCR copy when only Uninstall is offered (#6534)", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: true,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(
      within(ocr).getByText(en.settings.aiFeatures.localCopyUnusableBlocked),
    ).toBeInTheDocument();
    expect(within(ocr).queryByText(en.settings.aiFeatures.localCopyUnusable)).toBeNull();
    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repairLocal }),
    ).toBeNull();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    ).toBeInTheDocument();
  });

  it("does not show a broken-local-copy line for a healthy local OCR copy (#6534)", () => {
    const ocr = renderOcr({
      installedVersion: "1.2.3",
      localInstalledVersion: "9.9.9",
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(within(ocr).queryByText(en.settings.aiFeatures.localCopyUnusable)).toBeNull();
    expect(within(ocr).queryByText(en.settings.aiFeatures.localCopyUnusableBlocked)).toBeNull();
  });

  it("does not show a broken-local-copy line for a versionless non-OCR bundle (#6534)", () => {
    const transcription = renderBundleState("transcription", "Transcription", {
      status: "installed",
      installedVersion: "remote",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: null,
    });

    expect(within(transcription).queryByText(en.settings.aiFeatures.localCopyUnusable)).toBeNull();
    expect(
      within(transcription).queryByText(en.settings.aiFeatures.localCopyUnusableBlocked),
    ).toBeNull();
  });

  it("does not show a broken-local-copy line when no worker serves OCR (#6534)", () => {
    const ocr = renderOcr({
      status: "error",
      installedVersion: null,
      error: "OCR runtime descriptor is invalid",
      compatibility: "invalid",
      compatibilityReason: "descriptor-invalid",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(within(ocr).queryByText(en.settings.aiFeatures.localCopyUnusable)).toBeNull();
    expect(within(ocr).queryByText(en.settings.aiFeatures.localCopyUnusableBlocked)).toBeNull();
  });

  it("offers Uninstall for an invalid local OCR runtime with no worker (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "OCR runtime descriptor is invalid",
      compatibility: "invalid",
      compatibilityReason: "descriptor-invalid",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(within(ocr).getByRole("button", { name: en.common.retry })).toBeInTheDocument();
    fireEvent.click(within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }));
    expect(uninstallBundle).not.toHaveBeenCalled();
    expect(within(ocr).queryByRole("button", { name: en.common.retry })).toBeNull();
    fireEvent.click(within(ocr).getByRole("button", { name: en.common.confirm }));
    expect(uninstallBundle).toHaveBeenCalledWith("ocr");
  });

  it("offers only Uninstall for an OCR runtime this host cannot run (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "OCR accurate runtime is not supported on this host",
      compatibility: "incompatible",
      compatibilityReason: "unsupported-host",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: true,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(within(ocr).queryByRole("button", { name: en.common.retry })).toBeNull();
    expect(within(ocr).queryByRole("button", { name: en.settings.aiFeatures.repair })).toBeNull();
    fireEvent.click(within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }));
    fireEvent.click(within(ocr).getByRole("button", { name: en.common.confirm }));
    expect(uninstallBundle).toHaveBeenCalledWith("ocr");
  });

  it("hides Retry when an invalid OCR runtime cannot be reinstalled here (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "OCR runtime descriptor is invalid",
      compatibility: "invalid",
      compatibilityReason: "descriptor-invalid",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: true,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(within(ocr).queryByRole("button", { name: en.common.retry })).toBeNull();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeInTheDocument();
  });

  it("keeps Retry and adds Uninstall for an artifact-incompatible OCR runtime (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "OCR runtime artifact is incompatible with this host or SnapOtter version",
      compatibility: "compatible",
      compatibilityReason: "artifact-incompatible",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(within(ocr).getByRole("button", { name: en.common.retry })).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeInTheDocument();
  });

  it("offers Uninstall for a non-OCR bundle in error when a local install exists (#6533)", () => {
    const transcription = renderBundleState("transcription", "Transcription", {
      status: "error",
      error: "model files are missing",
      localInstalledVersion: "1.0.0",
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    fireEvent.click(
      within(transcription).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    );
    fireEvent.click(within(transcription).getByRole("button", { name: en.common.confirm }));
    expect(uninstallBundle).toHaveBeenCalledWith("transcription");
  });

  it("labels the error-state Uninstall as local when a worker also serves the bundle (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "The remote AI worker is unreachable; check the worker",
      compatibility: "compatible",
      compatibilityReason: "remote-unreachable",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
    });

    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeNull();
    fireEvent.click(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstallLocal }),
    );
    fireEvent.click(within(ocr).getByRole("button", { name: en.common.confirm }));
    expect(uninstallBundle).toHaveBeenCalledWith("ocr");
  });

  it("offers no Uninstall in error state without a local install (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "OCR accurate runtime is not supported on this host",
      compatibility: "incompatible",
      compatibilityReason: "unsupported-host",
      localInstalledVersion: null,
      localInstallPresent: false,
      localInstallBlocked: true,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    expect(
      within(ocr).queryByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeNull();
    expect(within(ocr).queryByRole("button", { name: en.common.retry })).toBeNull();
  });

  it("cancels the error-state Uninstall confirmation and restores Retry (#6533)", () => {
    const ocr = renderOcr({
      status: "error",
      error: "OCR runtime descriptor is invalid",
      compatibility: "invalid",
      compatibilityReason: "descriptor-invalid",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: false,
      remoteInstalledVersion: null,
    });

    fireEvent.click(within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }));
    fireEvent.click(within(ocr).getByRole("button", { name: en.common.cancel }));
    expect(uninstallBundle).not.toHaveBeenCalled();
    expect(within(ocr).queryByRole("button", { name: en.common.confirm })).toBeNull();
    expect(within(ocr).getByRole("button", { name: en.common.retry })).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeInTheDocument();
  });

  it("clears the error-state Uninstall confirmation when the local install disappears (#6533)", () => {
    const tree = () => (
      <MemoryRouter>
        <I18nProvider>
          <AiFeaturesSection />
        </I18nProvider>
      </MemoryRouter>
    );
    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          status: "error",
          error: "OCR runtime descriptor is invalid",
          compatibility: "invalid",
          compatibilityReason: "descriptor-invalid",
          localInstalledVersion: null,
          localInstallPresent: true,
          localInstallBlocked: false,
        }),
      ],
    });
    const view = render(tree());
    fireEvent.click(
      within(card("OCR")).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    );
    expect(
      within(card("OCR")).getByRole("button", { name: en.common.confirm }),
    ).toBeInTheDocument();

    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          status: "error",
          error: "OCR runtime descriptor is invalid",
          compatibility: "invalid",
          compatibilityReason: "descriptor-invalid",
          localInstalledVersion: null,
          localInstallPresent: false,
          localInstallBlocked: false,
        }),
      ],
    });
    view.rerender(tree());
    expect(within(card("OCR")).queryByRole("button", { name: en.common.confirm })).toBeNull();
    expect(
      within(card("OCR")).queryByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeNull();
  });

  it("keeps local controls for an older response that omits the new fields", () => {
    const ocr = renderOcr({ installedVersion: "9.9.9" });

    expect(within(ocr).getByText(en.settings.aiFeatures.installed)).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.repair }),
    ).toBeInTheDocument();
    expect(
      within(ocr).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeInTheDocument();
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

describe("remote AI worker gate refusals (#6482)", () => {
  function card(name: string): HTMLElement {
    const title = screen.getAllByText(name)[0];
    const el = title.closest(".rounded-lg");
    if (!(el instanceof HTMLElement)) throw new Error(`no card for ${name}`);
    return el;
  }

  it("shows worker guidance and drops the retry action on the settings card for OCR", () => {
    const ocr = bundle("ocr", "OCR", {
      status: "error",
      installedVersion: "3.0.0",
      compatibility: "compatible",
      compatibilityReason: "remote-unreachable",
      error: "The remote AI worker is unreachable; check the worker",
    });
    useFeaturesStore.setState({ bundles: [ocr], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const ocrCard = card("OCR");
    expect(within(ocrCard).getByText(en.errors.remoteWorkerUnreachable)).toBeInTheDocument();
    expect(within(ocrCard).queryByText(/remote AI worker is unreachable; check/)).toBeNull();
    expect(within(ocrCard).queryByRole("button", { name: en.common.retry })).toBeNull();
    expect(
      within(ocrCard).queryByRole("button", { name: en.settings.aiFeatures.repair }),
    ).toBeNull();
    expect(
      within(ocrCard).queryByRole("button", { name: en.settings.aiFeatures.install }),
    ).toBeNull();
  });

  it("shows token guidance and drops retry and repair when the worker rejects AI_REMOTE_TOKEN", () => {
    const ocr = bundle("ocr", "OCR", {
      status: "error",
      installedVersion: "3.0.0",
      compatibility: "compatible",
      compatibilityReason: "remote-unauthorized",
      error: "The remote AI worker rejected AI_REMOTE_TOKEN; Fast OCR remains available",
    });
    const background = bundle("background-removal", "Background Removal", {
      status: "error",
      installedVersion: "1.0.0",
      compatibilityReason: "remote-unauthorized",
      error: "The remote AI worker rejected AI_REMOTE_TOKEN; set the token the worker expects",
    });
    useFeaturesStore.setState({ bundles: [ocr, background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    for (const name of ["OCR", "Background Removal"]) {
      const bundleCard = card(name);
      expect(within(bundleCard).getByText(en.errors.remoteWorkerUnauthorized)).toBeInTheDocument();
      expect(within(bundleCard).queryByText(/rejected AI_REMOTE_TOKEN;/)).toBeNull();
      expect(within(bundleCard).queryByRole("button", { name: en.common.retry })).toBeNull();
      expect(
        within(bundleCard).queryByRole("button", { name: en.settings.aiFeatures.repair }),
      ).toBeNull();
    }
  });

  it("disables Install for a bundle absent here when the worker rejects AI_REMOTE_TOKEN", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "not_installed",
      compatibilityReason: "remote-unauthorized",
      error: "The remote AI worker rejected AI_REMOTE_TOKEN; set the token the worker expects",
    });
    useFeaturesStore.setState({ bundles: [background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const backgroundCard = card("Background Removal");
    expect(
      within(backgroundCard).getByText(en.errors.remoteWorkerUnauthorized),
    ).toBeInTheDocument();
    expect(within(backgroundCard).queryByText(/rejected AI_REMOTE_TOKEN;/)).toBeNull();
    const button = within(backgroundCard).getByRole("button", {
      name: en.settings.aiFeatures.install,
    });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(en.errors.remoteWorkerUnauthorized);
    fireEvent.click(button);
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("shows token guidance instead of a local fault it cannot retry past (#6526)", () => {
    const ocr = bundle("ocr", "OCR", {
      status: "error",
      compatibility: "invalid",
      compatibilityReason: "remote-unauthorized",
      error: "OCR runtime descriptor is invalid",
    });
    const background = bundle("background-removal", "Background Removal", {
      status: "error",
      compatibilityReason: "remote-unauthorized",
      error: "pack download failed",
    });
    useFeaturesStore.setState({ bundles: [ocr, background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    for (const name of ["OCR", "Background Removal"]) {
      const bundleCard = card(name);
      expect(within(bundleCard).getByText(en.errors.remoteWorkerUnauthorized)).toBeInTheDocument();
      expect(within(bundleCard).queryByRole("button", { name: en.common.retry })).toBeNull();
    }
    expect(screen.queryByText("OCR runtime descriptor is invalid")).toBeNull();
    expect(screen.queryByText("pack download failed")).toBeNull();
  });

  it("names the token, not the CPU, for a bundle this host cannot run itself (#6526)", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "not_installed",
      compatibility: "incompatible",
      compatibilityReason: "remote-unauthorized",
      localInstallBlocked: true,
      error: "The remote AI worker rejected AI_REMOTE_TOKEN; set the token the worker expects",
    });
    useFeaturesStore.setState({ bundles: [background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const backgroundCard = card("Background Removal");
    expect(
      within(backgroundCard).getByText(en.errors.remoteWorkerUnauthorized),
    ).toBeInTheDocument();
    expect(within(backgroundCard).queryByText(en.errors.codes.FEATURE_CPU_UNSUPPORTED)).toBeNull();
    const button = within(backgroundCard).getByRole("button", {
      name: en.settings.aiFeatures.install,
    });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("disables Install All when every remaining bundle is remote-gated (#6525)", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          status: "not_installed",
          compatibility: "compatible",
          compatibilityReason: "remote-unauthorized",
        }),
        bundle("background-removal", "Background Removal", {
          status: "not_installed",
          compatibility: "compatible",
          compatibilityReason: "remote-unreachable",
        }),
      ],
    });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    expect(screen.getByRole("button", { name: en.settings.aiFeatures.installAll })).toBeDisabled();
  });

  it("keeps Install All enabled when an installable bundle remains (#6525)", () => {
    useFeaturesStore.setState({
      bundles: [
        bundle("ocr", "OCR", {
          status: "not_installed",
          compatibilityReason: "remote-unauthorized",
        }),
        bundle("transcription", "Transcription", { status: "not_installed" }),
      ],
    });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    expect(screen.getByRole("button", { name: en.settings.aiFeatures.installAll })).toBeEnabled();
  });

  it("shows worker guidance and drops the retry action for every bundle, not only OCR", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "error",
      installedVersion: "1.0.0",
      compatibilityReason: "remote-bundle-missing",
      error: "The remote AI worker does not have the Background Removal bundle",
    });
    useFeaturesStore.setState({ bundles: [background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const backgroundCard = card("Background Removal");
    expect(
      within(backgroundCard).getByText(
        format(en.errors.remoteWorkerBundleMissing, {
          feature: en.featureBundles["background-removal"].name,
        }),
      ),
    ).toBeInTheDocument();
    expect(within(backgroundCard).queryByRole("button", { name: en.common.retry })).toBeNull();
  });

  it("disables Install when a bundle is missing on the worker and fallback is off", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "not_installed",
      compatibilityReason: "remote-bundle-missing",
      error: "The remote AI worker does not have the Background Removal bundle",
    });
    useFeaturesStore.setState({ bundles: [background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const backgroundCard = card("Background Removal");
    const message = format(en.errors.remoteWorkerBundleMissing, {
      feature: en.featureBundles["background-removal"].name,
    });
    const button = within(backgroundCard).getByRole("button", {
      name: en.settings.aiFeatures.install,
    });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(message);
    fireEvent.click(button);
    expect(installBundle).not.toHaveBeenCalled();
  });

  it("keeps the local install action while a worker outage still allows local fallback", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "not_installed",
      compatibility: "compatible",
      error: "The remote AI worker is unreachable; check the worker",
    });
    useFeaturesStore.setState({ bundles: [background], installBundle });

    render(
      <I18nProvider>
        <AiFeaturesSection />
      </I18nProvider>,
    );

    const backgroundCard = card("Background Removal");
    expect(within(backgroundCard).queryByText(en.errors.remoteWorkerUnreachable)).toBeNull();
    const retry = within(backgroundCard).getByRole("button", { name: en.common.retry });
    fireEvent.click(retry);
    expect(installBundle).toHaveBeenCalledWith("background-removal");
  });

  it("drops Repair for an installed bundle whose worker is unreachable but keeps Uninstall", () => {
    const ocr = bundle("ocr", "OCR", {
      status: "installed",
      installedVersion: "3.0.0",
      compatibility: "compatible",
      compatibilityReason: "remote-unreachable",
      error: "The remote AI worker is unreachable; check the worker",
    });
    useFeaturesStore.setState({ bundles: [ocr], installBundle });

    render(
      <MemoryRouter>
        <I18nProvider>
          <AiFeaturesSection />
        </I18nProvider>
      </MemoryRouter>,
    );

    const ocrCard = card("OCR");
    expect(within(ocrCard).getByText(en.errors.remoteWorkerUnreachable)).toBeInTheDocument();
    expect(
      within(ocrCard).queryByRole("button", { name: en.settings.aiFeatures.repair }),
    ).toBeNull();
    expect(
      within(ocrCard).getByRole("button", { name: en.settings.aiFeatures.uninstall }),
    ).toBeEnabled();
  });

  it("drops Repair from the tool install prompt when the worker rejects AI_REMOTE_TOKEN", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "error",
      installedVersion: "1.0.0",
      compatibilityReason: "remote-unauthorized",
      error: "The remote AI worker rejected AI_REMOTE_TOKEN; set the token the worker expects",
    });
    useFeaturesStore.setState({ bundles: [background], installTool });
    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={background} isAdmin toolName="Background Removal" />
      </I18nProvider>,
    );

    expect(screen.getByText(en.errors.remoteWorkerUnauthorized)).toBeInTheDocument();
    expect(screen.queryByText(en.features.repairRequired)).toBeNull();
    expect(screen.queryByText(/requires an additional download/)).toBeNull();
    const button = screen.getByRole("button", { name: "Enable Background Removal" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(en.errors.remoteWorkerUnauthorized);
    fireEvent.click(button);
    expect(installTool).not.toHaveBeenCalled();
  });

  it("drops Repair from the tool install prompt when the worker refuses the bundle", () => {
    const background = bundle("background-removal", "Background Removal", {
      status: "error",
      installedVersion: "1.0.0",
      compatibilityReason: "remote-bundle-missing",
      error: "The remote AI worker does not have the Background Removal bundle",
    });
    useFeaturesStore.setState({ bundles: [background], installTool });
    render(
      <I18nProvider>
        <FeatureInstallPrompt bundle={background} isAdmin toolName="Background Removal" />
      </I18nProvider>,
    );

    const message = format(en.errors.remoteWorkerBundleMissing, {
      feature: en.featureBundles["background-removal"].name,
    });
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText(en.features.repairRequired)).toBeNull();
    expect(screen.queryByText(/requires an additional download/)).toBeNull();
    const button = screen.getByRole("button", { name: "Enable Background Removal" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(message);
    fireEvent.click(button);
    expect(installTool).not.toHaveBeenCalled();
  });
});
