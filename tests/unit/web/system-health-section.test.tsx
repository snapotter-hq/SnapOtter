// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGet = vi.hoisted(() => vi.fn());
const useAuth = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet };
});

vi.mock("@/hooks/use-auth", () => ({ useAuth }));

import { SettingsDialog } from "@/components/settings/settings-dialog";
import { SystemHealthSection } from "@/components/settings/system-health-section";

const s = en.settings.systemHealth;

const HEALTH = {
  status: "healthy",
  version: "2.5.0",
  uptime: "1234s",
  database: "ok",
  queue: { active: 2, pending: 5, delayed: 1 },
  pools: {
    image: { active: 1, waiting: 3, failed: 0, oldestWaitingMs: 4500 },
  },
  ai: {
    gpu: false,
    device: "cpu",
    gpuExpected: false,
    gpuFallback: false,
    dispatcher: {
      running: true,
      ready: true,
      failed: false,
      gpu: false,
      pid: 120,
      consecutiveCrashes: 0,
      consecutiveScriptFailures: 0,
      lastRecycleReason: null,
    },
  },
  media: {
    requested: null,
    recognized: false,
    active: [],
    missing: [],
    unusable: [],
    probeError: null,
  },
};

function mockAuth(permissions: string[]) {
  const set = new Set(permissions);
  useAuth.mockReturnValue({
    loading: false,
    authEnabled: true,
    isAuthenticated: true,
    mustChangePassword: false,
    username: "testuser",
    role: "admin",
    permissions,
    hasPermission: (p: string) => set.has(p),
    hasLocalPassword: true,
    totpEnabled: false,
  });
}

beforeEach(() => {
  mockAuth(["system:health"]);
  apiGet.mockImplementation(async (path: string) => {
    if (path === "/v1/admin/health") return HEALTH;
    if (path.startsWith("/auth/session")) {
      return { user: { id: 1, username: "testuser", role: "admin" } };
    }
    if (path.startsWith("/v1/preferences")) return { preferences: {} };
    throw new Error(`unexpected GET ${path}`);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  apiGet.mockReset();
  useAuth.mockReset();
});

describe("system health section", () => {
  it("renders status, queue counts, and the AI GPU line from the admin health response", async () => {
    render(<SystemHealthSection />);

    expect(await screen.findByText("2.5.0")).toBeInTheDocument();
    expect(screen.getByTestId("system-health-status")).toHaveTextContent(s.statusHealthy);
    expect(screen.getByText("1234s")).toBeInTheDocument();
    expect(screen.getByTestId("system-health-database")).toHaveTextContent(s.databaseOk);
    expect(screen.getByTestId("system-health-queue-active")).toHaveTextContent("2");
    expect(screen.getByTestId("system-health-queue-pending")).toHaveTextContent("5");
    expect(screen.getByTestId("system-health-queue-delayed")).toHaveTextContent("1");
    expect(screen.getByText("image")).toBeInTheDocument();
    expect(screen.getByTestId("system-health-ai-gpu")).toHaveTextContent(s.aiGpuNo);
    expect(screen.getByTestId("system-health-ai-device")).toHaveTextContent(s.aiDeviceCpu);
    expect(screen.getByTestId("system-health-dispatcher")).toHaveTextContent(s.dispatcherReady);
    expect(screen.getByTestId("system-health-media")).toHaveTextContent(s.mediaHealthy);
    expect(screen.queryByTestId("system-health-ai-fallback")).toBeNull();
  });

  it("warns when the GPU probe sees a GPU but the sidecar runs on CPU", async () => {
    apiGet.mockImplementation(async (path: string) => {
      if (path === "/v1/admin/health") {
        return {
          ...HEALTH,
          ai: {
            ...HEALTH.ai,
            gpu: true,
            device: "cpu",
            gpuExpected: true,
            gpuFallback: true,
          },
        };
      }
      throw new Error(`unexpected GET ${path}`);
    });

    render(<SystemHealthSection />);

    expect(await screen.findByTestId("system-health-ai-gpu")).toHaveTextContent(s.aiGpuYes);
    expect(screen.getByTestId("system-health-ai-device")).toHaveTextContent(s.aiDeviceCpu);
    expect(screen.getByTestId("system-health-ai-fallback")).toHaveTextContent(s.aiFallbackWarning);
  });

  it("shows a translated error state when the request fails", async () => {
    apiGet.mockRejectedValue(new Error("down"));

    render(<SystemHealthSection />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(s.loadFailed);
    expect(screen.queryByText("2.5.0")).toBeNull();
  });

  it("appears in the settings dialog only with system:health", async () => {
    mockAuth(["settings:read"]);
    const view = render(<SettingsDialog open onClose={() => {}} />);
    await screen.findByText("testuser");

    expect(screen.queryByRole("button", { name: en.settings.nav.systemHealth })).toBeNull();

    mockAuth(["settings:read", "system:health"]);
    view.rerender(<SettingsDialog open onClose={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: en.settings.nav.systemHealth }));

    await screen.findByRole("heading", { name: s.heading });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/v1/admin/health"));
    expect(await screen.findByText("2.5.0")).toBeInTheDocument();
  });
});
