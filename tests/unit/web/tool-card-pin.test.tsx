// @vitest-environment jsdom
import type { FeatureBundleState } from "@snapotter/shared";
import { en, TOOLS } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolCard } from "@/components/common/tool-card";
import { useFeaturesStore } from "@/stores/features-store";
import { usePinnedToolsStore } from "@/stores/pinned-tools-store";

// Make the store's optimistic persistence a no-op so the test stays server-free.
vi.mock("@/lib/api", () => ({
  apiGet: vi.fn(() => Promise.resolve({ preferences: {} })),
  apiPut: vi.fn(() => Promise.resolve({ ok: true })),
}));

function requireTool(id: string) {
  const found = TOOLS.find((tool) => tool.id === id);
  if (!found) throw new Error(`${id} tool missing from TOOLS`);
  return found;
}

const resize = requireTool("resize");
const passportPhoto = requireTool("passport-photo");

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

afterEach(cleanup);

beforeEach(() => {
  usePinnedToolsStore.setState({
    pinnedTools: [],
    lastConfirmed: [],
    loaded: true,
    loadError: false,
  });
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

function renderCard(showPin: boolean) {
  return render(
    <MemoryRouter>
      <ToolCard tool={resize} variant="descriptive" showPin={showPin} />
    </MemoryRouter>,
  );
}

describe("ToolCard pin button", () => {
  it("renders no pin button unless showPin is set", () => {
    renderCard(false);
    expect(screen.queryByTestId("pin-toggle-resize")).toBeNull();
  });

  it("toggles pinned state and aria label when clicked", () => {
    renderCard(true);
    const btn = screen.getByTestId("pin-toggle-resize");
    expect(btn.getAttribute("aria-label")).toBe("Pin");
    expect(btn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(btn);
    expect(usePinnedToolsStore.getState().pinnedTools).toEqual(["resize"]);
    const pinnedBtn = screen.getByTestId("pin-toggle-resize");
    expect(pinnedBtn.getAttribute("aria-label")).toBe("Unpin");
    expect(pinnedBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(pinnedBtn);
    expect(usePinnedToolsStore.getState().pinnedTools).toEqual([]);
  });
});

describe("ToolCard icon", () => {
  it("renders the Resize catalog card with its Maximize2 glyph", () => {
    const { container } = renderCard(false);
    const link = container.querySelector("[data-tool-id='resize']");
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("Resize Image");
    // Pin the glyph, not a fallback: the Resize metadata is icon: "Maximize2".
    expect(link?.querySelector("svg.lucide-maximize-2")).not.toBeNull();
  });
});

describe("ToolCard AI bundle status", () => {
  it("treats multi-bundle tools as not installed when an extra bundle is missing", () => {
    useFeaturesStore.setState({
      bundles: [
        makeBundleState({ id: "background-removal", status: "installed" }),
        makeBundleState({
          id: "face-detection",
          name: "Face Detection",
          status: "not_installed",
          enablesTools: ["blur-faces", "red-eye-removal", "smart-crop"],
        }),
      ],
    });

    const { container } = render(
      <MemoryRouter>
        <ToolCard tool={passportPhoto} variant="descriptive" />
      </MemoryRouter>,
    );

    // One SVG is the tool icon, the second is the missing-AI-bundle indicator.
    expect(container.querySelectorAll("svg")).toHaveLength(2);
  });

  it("gives the download indicator an accessible name for admins", () => {
    render(
      <MemoryRouter>
        <ToolCard tool={passportPhoto} variant="descriptive" canInstall />
      </MemoryRouter>,
    );

    expect(screen.getByRole("img", { name: en.toolCard.aiStatusNotInstalled })).toBeTruthy();
  });

  it("shows a Needs admin badge instead of the download indicator without settings:write", () => {
    const { container } = render(
      <MemoryRouter>
        <ToolCard tool={passportPhoto} variant="descriptive" canInstall={false} />
      </MemoryRouter>,
    );

    expect(screen.getByText(en.toolCard.needsAdmin)).toBeTruthy();
    expect(screen.queryByRole("img", { name: en.toolCard.aiStatusNotInstalled })).toBeNull();
    // Only the tool icon remains; the download indicator is gone.
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });

  it("labels the queued and installing indicators", () => {
    useFeaturesStore.setState({ queued: ["background-removal"] });
    const queued = render(
      <MemoryRouter>
        <ToolCard tool={passportPhoto} variant="descriptive" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("img", { name: en.toolCard.aiStatusQueued })).toBeTruthy();
    queued.unmount();

    useFeaturesStore.setState({
      queued: [],
      installing: { "background-removal": { percent: 10, stage: "" } },
    });
    render(
      <MemoryRouter>
        <ToolCard tool={passportPhoto} variant="descriptive" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("img", { name: en.toolCard.aiStatusInstalling })).toBeTruthy();
  });
});
