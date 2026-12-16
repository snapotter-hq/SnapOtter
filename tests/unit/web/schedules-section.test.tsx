// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  permissions: [] as string[],
  role: "admin" as string | null,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    role: auth.role,
    hasPermission: (p: string) => auth.permissions.includes(p),
  }),
}));

const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPatch: vi.fn(),
  apiDelete: vi.fn(),
}));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, ...api };
});

import { presetForCron, SchedulesSection } from "@/components/automate/schedules-section";
import { I18nProvider } from "@/contexts/i18n-context";
import { ApiError } from "@/lib/api";
import { usePipelineStore } from "@/stores/pipeline-store";

const t = en.schedules;

function schedule(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    name: "Nightly resize",
    pipelineId: "p1",
    pipelineName: "Shrink",
    cronExpression: "0 2 * * *",
    timezone: "UTC",
    inputDir: "incoming",
    outputDir: "done",
    processedAction: "skip",
    enabled: true,
    lastRunAt: null,
    lastRunStatus: "idle",
    lastRunProcessedCount: 0,
    lastRunError: null,
    nextRunAt: null,
    ...overrides,
  };
}

function listing(schedules: unknown[], watchFoldersEnabled = true) {
  api.apiGet.mockResolvedValue({ watchFoldersEnabled, schedules });
}

function renderSection() {
  return render(
    <I18nProvider>
      <SchedulesSection />
    </I18nProvider>,
  );
}

async function openDialog() {
  fireEvent.click(screen.getByTestId("schedules-open"));
  return screen.findByTestId("schedules-dialog");
}

beforeEach(() => {
  auth.permissions = ["tools:use", "pipelines:own"];
  auth.role = "admin";
  usePipelineStore.setState({
    savedPipelines: [
      { id: "p1", name: "Shrink", description: null, steps: [], createdAt: "2026-01-01" },
    ],
  });
  for (const fn of Object.values(api)) fn.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("schedules section on /automate (#180)", () => {
  it.each([
    ["no tools:use", ["pipelines:own"]],
    ["no pipeline permission", ["tools:use"]],
  ])("renders nothing without access (%s)", (_label, permissions) => {
    auth.permissions = permissions;
    renderSection();
    expect(screen.queryByTestId("schedules-open")).toBeNull();
  });

  it("does not call the API until the dialog is opened", () => {
    renderSection();
    expect(screen.getByTestId("schedules-open")).toBeInTheDocument();
    expect(api.apiGet).not.toHaveBeenCalled();
  });

  it("shows the root hint to an admin and hides creation when watch folders are off", async () => {
    listing([], false);
    renderSection();
    await openDialog();
    expect(await screen.findByTestId("schedules-disabled-hint")).toHaveTextContent(t.disabledAdmin);
    expect(screen.queryByTestId("schedules-add")).toBeNull();
  });

  it("tells a non-admin to ask an administrator instead", async () => {
    auth.role = "user";
    listing([], false);
    renderSection();
    await openDialog();
    expect(await screen.findByTestId("schedules-disabled-hint")).toHaveTextContent(t.disabledUser);
  });

  it("lists a schedule with its last-run badge and the failure reason", async () => {
    listing([
      schedule({
        lastRunStatus: "failed",
        lastRunError: "1 of 3 files failed. a.png: boom",
        lastRunAt: "2026-12-01T02:00:00.000Z",
        lastRunProcessedCount: 2,
      }),
    ]);
    renderSection();
    await openDialog();
    const row = await screen.findByTestId("schedule-row");
    expect(within(row).getByTestId("schedule-status")).toHaveAttribute("data-status", "failed");
    expect(within(row).getByTestId("schedule-status")).toHaveTextContent(t.statusFailed);
    expect(row).toHaveTextContent("1 of 3 files failed. a.png: boom");
    expect(row).toHaveTextContent("incoming");
  });

  it("creates a schedule from a preset and posts the preset's cron", async () => {
    listing([]);
    api.apiPost.mockResolvedValue({ schedule: schedule() });
    renderSection();
    await openDialog();
    fireEvent.click(await screen.findByTestId("schedules-add"));

    fireEvent.change(screen.getByLabelText(t.name), { target: { value: "Hourly" } });
    fireEvent.change(screen.getByLabelText(t.when), { target: { value: "hourly" } });
    fireEvent.change(screen.getByLabelText(t.inputDir), { target: { value: "in" } });
    fireEvent.change(screen.getByLabelText(t.outputDir), { target: { value: "out" } });
    fireEvent.click(screen.getByTestId("schedule-save"));

    await waitFor(() => expect(api.apiPost).toHaveBeenCalledTimes(1));
    expect(api.apiPost).toHaveBeenCalledWith(
      "/v1/schedules",
      expect.objectContaining({
        name: "Hourly",
        pipelineId: "p1",
        cronExpression: "0 * * * *",
        inputDir: "in",
        outputDir: "out",
        processedAction: "skip",
        enabled: true,
      }),
    );
  });

  it("shows the cron field only for a custom schedule and posts what was typed", async () => {
    listing([]);
    api.apiPost.mockResolvedValue({ schedule: schedule() });
    renderSection();
    await openDialog();
    fireEvent.click(await screen.findByTestId("schedules-add"));

    expect(screen.queryByLabelText(new RegExp(t.cronExpression))).toBeNull();
    fireEvent.change(screen.getByLabelText(t.when), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText(new RegExp(t.cronExpression)), {
      target: { value: "*/5 * * * *" },
    });
    fireEvent.change(screen.getByLabelText(t.name), { target: { value: "Often" } });
    fireEvent.change(screen.getByLabelText(t.inputDir), { target: { value: "in" } });
    fireEvent.change(screen.getByLabelText(t.outputDir), { target: { value: "out" } });
    fireEvent.click(screen.getByTestId("schedule-save"));

    await waitFor(() => expect(api.apiPost).toHaveBeenCalled());
    expect(api.apiPost.mock.calls[0][1]).toMatchObject({ cronExpression: "*/5 * * * *" });
  });

  it("maps a server error code to its translated message", async () => {
    listing([]);
    api.apiPost.mockRejectedValue(new ApiError("x", 400, "WATCH_FOLDER_ESCAPE", {}));
    renderSection();
    await openDialog();
    fireEvent.click(await screen.findByTestId("schedules-add"));
    fireEvent.change(screen.getByLabelText(t.name), { target: { value: "n" } });
    fireEvent.change(screen.getByLabelText(t.inputDir), { target: { value: "in" } });
    fireEvent.change(screen.getByLabelText(t.outputDir), { target: { value: "out" } });
    fireEvent.click(screen.getByTestId("schedule-save"));

    expect(await screen.findByRole("alert")).toHaveTextContent(t.errorFolderEscape);
  });

  it("queues a run, pauses, and deletes after confirmation", async () => {
    listing([schedule()]);
    api.apiPost.mockResolvedValue({ queued: true, scheduleId: "s1" });
    api.apiPatch.mockResolvedValue({ schedule: schedule({ enabled: false }) });
    api.apiDelete.mockResolvedValue({ ok: true });
    renderSection();
    await openDialog();
    const row = await screen.findByTestId("schedule-row");

    fireEvent.click(within(row).getByRole("button", { name: t.runNow }));
    await waitFor(() => expect(api.apiPost).toHaveBeenCalledWith("/v1/schedules/s1/run"));

    fireEvent.click(within(row).getByRole("button", { name: t.pause }));
    await waitFor(() =>
      expect(api.apiPatch).toHaveBeenCalledWith("/v1/schedules/s1", { enabled: false }),
    );

    fireEvent.click(within(row).getByRole("button", { name: en.common.delete }));
    expect(api.apiDelete).not.toHaveBeenCalled();
    const confirm = await screen.findByTestId("confirm-dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: en.common.delete }));
    await waitFor(() => expect(api.apiDelete).toHaveBeenCalledWith("/v1/schedules/s1"));
  });
});

describe("cron presets", () => {
  it("recognises a preset's cron and treats anything else as custom", () => {
    expect(presetForCron("0 2 * * *")).toBe("daily");
    expect(presetForCron(" 0 * * * * ")).toBe("hourly");
    expect(presetForCron("7 7 * * *")).toBe("custom");
  });
});
