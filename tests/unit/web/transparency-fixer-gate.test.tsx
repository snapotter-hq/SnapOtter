// @vitest-environment jsdom
import { TOOLS } from "@snapotter/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolCard } from "@/components/common/tool-card";
import { TransparencyFixerSettings } from "@/components/tools/transparency-fixer-settings";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { usePinnedToolsStore } from "@/stores/pinned-tools-store";

vi.mock("@/lib/api", () => ({
  apiGet: vi.fn(() => Promise.resolve({ preferences: {} })),
  apiPut: vi.fn(() => Promise.resolve({ ok: true })),
}));

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles: vi.fn(),
    processAllFiles: vi.fn(),
    processing: false,
    error: null,
    progress: { phase: "idle", percent: 0, elapsed: 0 },
  }),
}));

const GIB = 1024 ** 3;
const transparencyFixerTool = TOOLS.find((t) => t.id === "transparency-fixer");
if (!transparencyFixerTool) throw new Error("transparency-fixer missing from TOOLS");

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
    onnxCpuOnly: false,
    toolUnavailableReasons: {},
  });
  useFileStore.setState({
    files: [new File(["x"], "sample.png", { type: "image/png" })],
  });
});

describe("TransparencyFixerSettings CPU gate and warning (#4808)", () => {
  it("shows a CPU-time warning when onnxCpuOnly is true and tool is available", () => {
    useFeaturesStore.setState({ onnxCpuOnly: true, toolUnavailableReasons: {} });
    render(<TransparencyFixerSettings />);
    expect(screen.getByTestId("transparency-fixer-cpu-warning")).toBeTruthy();
    expect(screen.queryByTestId("transparency-fixer-unavailable")).toBeNull();
    const submit = screen.getByTestId("transparency-fixer-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });

  it("does not show a CPU-time warning when GPU is available", () => {
    useFeaturesStore.setState({ onnxCpuOnly: false, toolUnavailableReasons: {} });
    render(<TransparencyFixerSettings />);
    expect(screen.queryByTestId("transparency-fixer-cpu-warning")).toBeNull();
    expect(screen.queryByTestId("transparency-fixer-unavailable")).toBeNull();
  });

  it("disables submit and shows the memory reason when the host cannot meet the gate", () => {
    useFeaturesStore.setState({
      onnxCpuOnly: true,
      toolUnavailableReasons: {
        "transparency-fixer": {
          reason: "insufficient-memory",
          requiredMemoryBytes: 22 * GIB,
          limitBytes: 12 * GIB,
        },
      },
    });
    render(<TransparencyFixerSettings />);
    const notice = screen.getByTestId("transparency-fixer-unavailable");
    expect(notice.textContent).toContain("22");
    expect(notice.textContent).toContain("12");
    expect(screen.queryByTestId("transparency-fixer-cpu-warning")).toBeNull();
    const submit = screen.getByTestId("transparency-fixer-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });
});

describe("ToolCard unavailable state (#4808)", () => {
  it("shows disabled state and memory reason on descriptive card", () => {
    useFeaturesStore.setState({
      toolUnavailableReasons: {
        "transparency-fixer": {
          reason: "insufficient-memory",
          requiredMemoryBytes: 22 * GIB,
          limitBytes: 12 * GIB,
        },
      },
    });
    const { container } = render(
      <MemoryRouter>
        <ToolCard tool={transparencyFixerTool} variant="descriptive" />
      </MemoryRouter>,
    );
    const link = container.querySelector('[data-tool-id="transparency-fixer"]');
    expect(link?.getAttribute("aria-disabled")).toBe("true");
    const reason = screen.getByTestId("tool-unavailable-transparency-fixer");
    expect(reason.textContent).toContain("22");
    expect(reason.textContent).toContain("12");
  });

  it("marks compact card aria-disabled with title reason", () => {
    useFeaturesStore.setState({
      toolUnavailableReasons: {
        "transparency-fixer": {
          reason: "insufficient-memory",
          requiredMemoryBytes: 22 * GIB,
          limitBytes: 12 * GIB,
        },
      },
    });
    const { container } = render(
      <MemoryRouter>
        <ToolCard tool={transparencyFixerTool} variant="compact" />
      </MemoryRouter>,
    );
    const link = container.querySelector('[data-tool-id="transparency-fixer"]');
    expect(link?.getAttribute("aria-disabled")).toBe("true");
    expect(link?.getAttribute("title")).toContain("22");
    expect(link?.getAttribute("title")).toContain("12");
  });
});
