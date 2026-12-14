// @vitest-environment jsdom

/**
 * The job history page (#1058): the full list behind the tray. It pages, it
 * filters, and it keeps telling where a result went after the sweep deleted
 * it, which is the state the tray deliberately hides.
 */

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPostMock = vi.hoisted(() => vi.fn());
const authMock = vi.hoisted(() => ({ authEnabled: true, isAuthenticated: true }));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet: apiGetMock, apiPost: apiPostMock };
});

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    authEnabled: authMock.authEnabled,
    loading: false,
    isAuthenticated: authMock.isAuthenticated,
    mustChangePassword: false,
    libraryEnabled: true,
    hasPermission: () => true,
  }),
}));

// The page's own markup is what this file covers; AppLayout brings the top nav,
// settings fetch, and dialogs that need a full router.
vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children?: React.ReactNode }) => <main>{children}</main>,
}));

import { JobsPage } from "@/pages/jobs-page";

const FINISHED = {
  jobId: "job-finished",
  toolId: "resize",
  type: "tool",
  status: "completed" as const,
  createdAt: "2026-12-01T10:00:00.000Z",
  completedAt: "2026-12-01T10:00:12.000Z",
  durationMs: 12_000,
  expiresAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
  swept: false,
  progress: { percent: 100 },
  result: { downloadUrl: "/api/v1/download/job-finished/out%20one.png" },
};

const SWEPT = {
  ...FINISHED,
  jobId: "job-swept",
  toolId: "crop",
  createdAt: "2026-11-01T09:00:00.000Z",
  swept: true,
  result: undefined,
};

function listResponse(jobs: unknown[], total = jobs.length, retentionHours = 72) {
  return {
    jobs,
    total,
    page: 1,
    limit: 20,
    retentionHours,
    toolIds: ["crop", "resize"],
  };
}

beforeEach(() => {
  apiGetMock.mockReset();
  apiPostMock.mockReset();
  authMock.authEnabled = true;
  authMock.isAuthenticated = true;
  apiGetMock.mockResolvedValue(listResponse([FINISHED, SWEPT]));
  apiPostMock.mockResolvedValue({ canceled: true });
});

afterEach(() => {
  cleanup();
});

describe("JobsPage", () => {
  it("lists rows with the stored download URL and says which results were swept", async () => {
    render(<JobsPage />);

    expect(await screen.findAllByText("Resize Image")).not.toHaveLength(0);
    expect(screen.getAllByText("Crop Image")[0]).toBeInTheDocument();

    const download = screen.getByTestId("job-history-download");
    expect(download).toHaveAttribute("href", "/api/v1/download/job-finished/out%20one.png");
    // A swept row keeps its place in the list but offers no dead link.
    expect(screen.getAllByText("Result deleted").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("job-history-download")).toHaveLength(1);
  });

  it("asks for the history view and the retention window from the route", async () => {
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    const url = apiGetMock.mock.calls[0][0] as string;
    expect(url).toContain("includeExpired=true");
    expect(screen.getByText(/72 hours/)).toBeInTheDocument();
  });

  it("sends the status filter and returns to the first page", async () => {
    apiGetMock.mockResolvedValue(listResponse([FINISHED], 45));
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledTimes(2));
    expect(apiGetMock.mock.calls[1][0]).toContain("page=2");

    fireEvent.change(screen.getByTestId("jobs-history-status-filter"), {
      target: { value: "failed" },
    });

    await waitFor(() =>
      expect(apiGetMock.mock.calls.some((call) => String(call[0]).includes("status=failed"))).toBe(
        true,
      ),
    );
    const lastUrl = String(apiGetMock.mock.calls.at(-1)?.[0]);
    expect(lastUrl).toContain("page=1");
  });

  it("sends the tool filter", async () => {
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    fireEvent.change(screen.getByTestId("jobs-history-tool-filter"), {
      target: { value: "crop" },
    });

    await waitFor(() =>
      expect(apiGetMock.mock.calls.some((call) => String(call[0]).includes("toolId=crop"))).toBe(
        true,
      ),
    );
  });

  it("cancels a running row and refetches", async () => {
    apiGetMock.mockResolvedValue(
      listResponse([
        {
          ...FINISHED,
          jobId: "job-running",
          status: "processing",
          completedAt: null,
          durationMs: null,
          expiresAt: null,
          progress: { percent: 40 },
          result: undefined,
        },
      ]),
    );
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(apiPostMock).toHaveBeenCalledWith("/v1/jobs/job-running/cancel"));
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledTimes(2));
  });

  it("shows the empty and filtered-empty states", async () => {
    apiGetMock.mockResolvedValue(listResponse([], 0));
    render(<JobsPage />);

    expect(await screen.findByTestId("jobs-history-empty")).toHaveTextContent("No runs yet");

    fireEvent.change(screen.getByTestId("jobs-history-status-filter"), {
      target: { value: "failed" },
    });
    await waitFor(() =>
      expect(screen.getByTestId("jobs-history-empty")).toHaveTextContent(
        "No runs match these filters",
      ),
    );
  });

  it("offers a retry when the list fails", async () => {
    apiGetMock.mockRejectedValueOnce(new Error("boom"));
    render(<JobsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getAllByText("Resize Image")[0]).toBeInTheDocument());
  });

  it("says the list is shared when sign-in is off", async () => {
    authMock.authEnabled = false;
    authMock.isAuthenticated = false;
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    expect(screen.getByText(/Sign-in is off on this instance/)).toBeInTheDocument();
  });

  it("says the list is shared in optional mode while nobody is signed in", async () => {
    authMock.isAuthenticated = false;
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    expect(screen.getByText(/Sign-in is off on this instance/)).toBeInTheDocument();
  });

  it("hides the shared note once someone is signed in", async () => {
    render(<JobsPage />);
    await screen.findAllByText("Resize Image");

    expect(screen.queryByText(/Sign-in is off on this instance/)).not.toBeInTheDocument();
  });
});
