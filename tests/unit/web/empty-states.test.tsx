// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockHasPermission, mockApiGet, mockApiListFiles } = vi.hoisted(() => ({
  mockHasPermission: vi.fn<(perm: string) => boolean>(),
  mockApiGet: vi.fn(),
  mockApiListFiles: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "tester", role: "user", permissions: [] },
    loading: false,
    authRequired: true,
    hasPermission: mockHasPermission,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    apiGet: mockApiGet,
    apiListFiles: mockApiListFiles,
  };
});

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { FileList } from "@/components/files/file-list";
import { RolesSection, TeamsSection } from "@/components/settings/settings-dialog";
import { I18nProvider } from "@/contexts/i18n-context";
import { AutomatePage } from "@/pages/automate-page";
import { useFilesPageStore } from "@/stores/files-page-store";
import { usePipelineStore } from "@/stores/pipeline-store";

describe("empty state next-step actions", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ pipelines: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    mockHasPermission.mockReset();
    mockApiGet.mockReset();
    mockApiGet.mockResolvedValue({ teams: [], roles: [], presets: [], tools: [] });
    mockApiListFiles.mockReset();
    mockApiListFiles.mockResolvedValue({ files: [], total: 0 });
    useFilesPageStore.setState({
      files: [],
      knownFiles: new Map(),
      total: 0,
      selectedFileId: null,
      checkedIds: new Set(),
      activeTab: "recent",
      searchQuery: "",
      loading: false,
      uploading: false,
      uploadProgress: null,
      error: null,
    });
    usePipelineStore.setState({
      savedPipelines: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("FileList offers Upload Files when truly empty and switches to the upload tab", async () => {
    render(
      <I18nProvider>
        <FileList />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.files.noFilesFound)).toBeInTheDocument();
    });
    const uploadBtn = screen.getByRole("button", { name: en.files.uploadTab });
    fireEvent.click(uploadBtn);

    expect(useFilesPageStore.getState().activeTab).toBe("upload");
  });

  it("FileList offers Clear search when filtered empty and resets the search query", async () => {
    useFilesPageStore.setState({ searchQuery: "invoice" });

    render(
      <I18nProvider>
        <FileList />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.files.noMatchingFiles)).toBeInTheDocument();
    });
    const clearBtn = screen.getByRole("button", { name: en.files.clearSearch });
    fireEvent.click(clearBtn);

    expect(useFilesPageStore.getState().searchQuery).toBe("");
    await waitFor(() => {
      expect(mockApiListFiles).toHaveBeenCalled();
    });
  });

  it("AutomatePage offers Browse templates in the saved pipelines empty state", async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    render(
      <I18nProvider>
        <MemoryRouter>
          <AutomatePage />
        </MemoryRouter>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.automate.noSavedPipelines)).toBeInTheDocument();
    });
    const browseBtn = screen.getByRole("button", { name: en.automate.browseTemplates });
    fireEvent.click(browseBtn);

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  it("TeamsSection shows Create Team in empty state only when teams:manage is granted", async () => {
    mockHasPermission.mockImplementation((perm) => perm === "teams:manage");

    const { unmount } = render(
      <I18nProvider>
        <TeamsSection />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.settings.teams.emptyState)).toBeInTheDocument();
    });
    expect(
      screen.getAllByRole("button", { name: new RegExp(en.settings.teams.createButton, "i") })
        .length,
    ).toBeGreaterThanOrEqual(2);

    unmount();

    mockHasPermission.mockReturnValue(false);
    render(
      <I18nProvider>
        <TeamsSection />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.settings.teams.emptyState)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: new RegExp(en.settings.teams.createButton, "i") }),
    ).not.toBeInTheDocument();
  });

  it("RolesSection shows Create Role in empty state only when security:manage is granted", async () => {
    mockHasPermission.mockImplementation((perm) => perm === "security:manage");

    const { unmount } = render(
      <I18nProvider>
        <RolesSection />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.settings.roles.emptyState)).toBeInTheDocument();
    });
    expect(
      screen.getAllByRole("button", { name: new RegExp(en.settings.roles.createButton, "i") })
        .length,
    ).toBeGreaterThanOrEqual(2);

    unmount();

    mockHasPermission.mockReturnValue(false);
    render(
      <I18nProvider>
        <RolesSection />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(en.settings.roles.emptyState)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: new RegExp(en.settings.roles.createButton, "i") }),
    ).not.toBeInTheDocument();
  });
});
