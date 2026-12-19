// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPostMock = vi.hoisted(() => vi.fn());
const authMock = vi.hoisted(() => ({ jobHistoryEnabled: true }));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet: apiGetMock, apiPost: apiPostMock };
});

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    jobHistoryEnabled: authMock.jobHistoryEnabled,
  }),
}));

import { MemoryRouter } from "react-router";
import { JobsTray } from "@/components/layout/jobs-tray";

function renderTray() {
  return render(
    <MemoryRouter>
      <JobsTray isDark={false} />
    </MemoryRouter>,
  );
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

const RUNNING = {
  jobId: "job-running",
  toolId: "resize",
  type: "tool",
  status: "processing" as const,
  createdAt: new Date("2026-12-01T10:00:00Z").toISOString(),
  completedAt: null,
  expiresAt: null,
  progress: { percent: 40 },
};

const FINISHED = {
  jobId: "job-finished",
  toolId: "crop",
  type: "tool",
  status: "completed" as const,
  createdAt: new Date("2026-12-01T09:00:00Z").toISOString(),
  completedAt: new Date("2026-12-01T09:00:10Z").toISOString(),
  expiresAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
  progress: { percent: 100 },
  result: { downloadUrl: "/api/v1/download/job-finished/out%20one.png" },
};

function listResponse(jobs: unknown[], total = jobs.length) {
  return { jobs, total, page: 1, limit: 20 };
}

beforeEach(() => {
  apiGetMock.mockReset();
  apiPostMock.mockReset();
  authMock.jobHistoryEnabled = true;
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  apiGetMock.mockResolvedValue(listResponse([RUNNING, FINISHED], 2));
  apiPostMock.mockResolvedValue({ canceled: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("JobsTray", () => {
  it("badges the running count and lists running and downloadable finished rows", async () => {
    renderTray();

    expect(await screen.findByTestId("jobs-tray-badge")).toHaveTextContent("1");
    fireEvent.click(screen.getByTestId("jobs-tray-button"));

    expect(screen.getByText("Resize Image")).toBeInTheDocument();
    expect(screen.getByText("Crop Image")).toBeInTheDocument();
    expect(screen.getByText(/Running 40%/)).toBeInTheDocument();
    expect(screen.getByTestId("jobs-tray-download")).toHaveAttribute(
      "href",
      "/api/v1/download/job-finished/out%20one.png",
    );
    // Finished operations reopen in their tool with jobId; running rows go to the tool route.
    const openLinks = screen.getAllByTestId("jobs-tray-open");
    expect(openLinks[0]).toHaveAttribute("href", "/image/resize");
    expect(openLinks[1]).toHaveAttribute("href", "/image/crop?jobId=job-finished");
    // The tray stays the quick look and points at the full page.
    expect(screen.getByTestId("jobs-tray-view-all")).toHaveAttribute("href", "/jobs");
  });

  it("closes the tray when an operation row is clicked and labels pipelines consistently", async () => {
    apiGetMock.mockResolvedValue(
      listResponse([
        {
          ...FINISHED,
          jobId: "job-pipe-batch",
          toolId: "pipeline-batch",
          type: "batch",
          result: { downloadUrl: "/api/v1/download/job-pipe-batch/batch.zip" },
        },
        {
          ...FINISHED,
          jobId: "job-upload",
          toolId: "upload",
          type: "single",
          result: { downloadUrl: "/api/v1/download/job-upload/file.png" },
        },
      ]),
    );
    renderTray();

    await waitFor(() => expect(apiGetMock).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("jobs-tray-button"));

    expect(screen.getByText("Pipeline")).toBeInTheDocument();
    const openLinks = screen.getAllByTestId("jobs-tray-open");
    expect(openLinks).toHaveLength(1);
    expect(openLinks[0]).toHaveAttribute("href", "/automate?jobId=job-pipe-batch");

    fireEvent.click(openLinks[0]);
    expect(screen.queryByRole("region", { name: "Recent jobs" })).not.toBeInTheDocument();
  });

  it("opens the progress stream for a running row and settles it on the terminal frame", async () => {
    renderTray();
    await screen.findByTestId("jobs-tray-badge");

    // The stream opens in an effect after the commit that shows the badge.
    await waitFor(() =>
      expect(FakeEventSource.instances.map((es) => es.url)).toEqual([
        "/api/v1/jobs/job-running/progress",
      ]),
    );

    const refreshed = listResponse(
      [{ ...RUNNING, status: "completed", result: { downloadUrl: "/api/v1/download/x/y.png" } }],
      1,
    );
    apiGetMock.mockResolvedValue(refreshed);
    await act(async () => {
      FakeEventSource.instances[0].onmessage?.({
        data: JSON.stringify({ type: "single", phase: "complete", percent: 100 }),
      });
    });

    await waitFor(() => expect(screen.queryByTestId("jobs-tray-badge")).not.toBeInTheDocument());
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  it("cancels the run from the tray", async () => {
    renderTray();
    await screen.findByTestId("jobs-tray-badge");
    fireEvent.click(screen.getByTestId("jobs-tray-button"));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(apiPostMock).toHaveBeenCalledWith("/v1/jobs/job-running/cancel"));
  });

  it("shows the empty state when nothing is running or downloadable", async () => {
    apiGetMock.mockResolvedValue(listResponse([], 0));
    renderTray();

    await waitFor(() => expect(apiGetMock).toHaveBeenCalled());
    expect(screen.queryByTestId("jobs-tray-badge")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("jobs-tray-button"));
    expect(screen.getByText(/Nothing running right now/)).toBeInTheDocument();
  });

  it("hides the tray and skips the job list when job history is withheld", () => {
    authMock.jobHistoryEnabled = false;
    renderTray();

    expect(screen.queryByTestId("jobs-tray-button")).not.toBeInTheDocument();
    expect(apiGetMock).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
