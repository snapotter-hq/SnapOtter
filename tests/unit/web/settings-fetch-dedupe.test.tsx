// @vitest-environment jsdom

/**
 * #5624: the tool palette and the 1.x migration banner used to request
 * /v1/settings themselves, so a page mounting both plus the app shell sent
 * three identical GETs. Both now share useSettingsStore.fetch's in-flight
 * promise. These tests pin one request and the same fail-closed behaviour when
 * that shared request rejects.
 */

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGet = vi.hoisted(() => vi.fn());
const apiPut = vi.hoisted(() => vi.fn());
const useAuth = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet, apiPut };
});

vi.mock("@/hooks/use-auth", () => ({ useAuth }));

import { MigrationBanner } from "@/components/common/migration-banner";
import { ToolPalette } from "@/components/tools/tool-palette";
import { useSettingsStore } from "@/stores/settings-store";

// The real action, before any test replaces it with a stub.
const initialFetch = useSettingsStore.getState().fetch;

const MARKER = JSON.stringify({
  status: "completed",
  tables: { users: 3, user_files: 7 },
});

function resetSettingsStore() {
  useSettingsStore.setState({
    settings: {},
    disabledTools: [],
    experimentalEnabled: false,
    defaultToolView: "sidebar",
    defaultTheme: "light",
    instanceHasProcessed: false,
    loaded: false,
    loadError: false,
    fetch: initialFetch,
  });
}

function renderBoth() {
  return render(
    <>
      <MigrationBanner />
      <ToolPalette onAddStep={() => {}} />
    </>,
  );
}

const settingsCalls = () => apiGet.mock.calls.filter(([path]) => path === "/v1/settings");

beforeEach(() => {
  resetSettingsStore();
  useAuth.mockReturnValue({ role: "admin" });
});

afterEach(() => {
  cleanup();
  apiGet.mockReset();
  apiPut.mockReset();
  useAuth.mockReset();
});

describe("settings fetch dedupe (#5624)", () => {
  it("sends one /v1/settings request and feeds both components from it", async () => {
    apiGet.mockImplementation(async (path: string) => {
      if (path === "/v1/settings") {
        return {
          settings: {
            disabledTools: JSON.stringify(["resize"]),
            sqlite_import: MARKER,
          },
        };
      }
      if (path === "/v1/pipeline/tools") return { toolIds: ["resize", "crop"] };
      throw new Error(`unexpected apiGet ${path}`);
    });

    renderBoth();

    expect(await screen.findByText(en.migrationBanner.successTitle)).toBeInTheDocument();
    // The same payload reaches the palette: resize is disabled, crop is not.
    expect(screen.queryByTestId("palette-tool-resize")).toBeNull();
    expect(screen.getByTestId("palette-tool-crop")).toBeInTheDocument();
    expect(settingsCalls()).toHaveLength(1);
  });

  it("keeps the fail-closed behaviour when the shared request rejects", async () => {
    apiGet.mockImplementation(async (path: string) => {
      if (path === "/v1/settings") throw new Error("network down");
      if (path === "/v1/pipeline/tools") return { toolIds: ["resize"] };
      throw new Error(`unexpected apiGet ${path}`);
    });

    renderBoth();

    // The palette falls back to showing every tool and the banner stays hidden.
    expect(await screen.findByTestId("palette-tool-resize")).toBeInTheDocument();
    expect(screen.queryByText(en.migrationBanner.successTitle)).toBeNull();

    await waitFor(() => expect(useSettingsStore.getState().loadError).toBe(true));
    expect(settingsCalls()).toHaveLength(1);
  });
});
