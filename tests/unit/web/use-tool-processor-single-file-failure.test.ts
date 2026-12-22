// @vitest-environment jsdom

import { en } from "@snapotter/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
  captureHandledError: vi.fn(async () => null),
}));

vi.mock("@/lib/api", () => ({
  formatHeaders: () => new Map<string, string>(),
  translatedCodeMessage: () => undefined,
  serverDetailMessage: (detail: string | undefined, fallback: string) => detail || fallback,
  parseApiError: (body: { code?: string }) =>
    body?.code === "feature_not_installed"
      ? {
          type: "feature_not_installed",
          feature: "background-removal",
          featureName: "Background Removal",
        }
      : "error",
}));

vi.mock("@/lib/utils", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, generateId: vi.fn(() => "33333333-3333-4333-8333-333333333333") };
});

import { useToolProcessor } from "@/hooks/use-tool-processor";
import { captureHandledError, track } from "@/lib/analytics";
import { format } from "@/lib/format";
import { generateId } from "@/lib/utils";
import { useFileStore } from "@/stores/file-store";

interface MockXhr {
  status: number;
  responseText: string;
  timeout: number;
  upload: { onprogress?: unknown; onload?: (() => void) | null };
  onload?: () => void;
  onerror?: (() => void) | null;
  ontimeout?: (() => void) | null;
  open: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  setRequestHeader: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
}

class MockEventSource {
  static OPEN = 1;
  static instances: MockEventSource[] = [];

  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = MockEventSource.OPEN;
  close = vi.fn(() => {
    this.readyState = 2;
  });

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }
}

let xhrs: MockXhr[];

const JOB_ID = "33333333-3333-4333-8333-333333333333";

function latestSse(): MockEventSource {
  return MockEventSource.instances[MockEventSource.instances.length - 1];
}

// #1812: a store write that breaks while a run ends is reported once, as a
// handled bug with a constant message and fixed tags, so nothing from the
// entry (its name, error text or URLs) rides along. The cause goes along and
// is redacted by the scrubber (run-end-report.test.ts).
const TOOL_SETTLE_REPORT = "Failing a tool run's entries failed";
const SYNC_SETTLE_REPORT = "Failing a sync tool run's entry failed";
const SYNC_TEARDOWN_REPORT = "Ending a sync tool run after a result handling error failed";

function expectReportedOnce(message: string, causeMessage = "store broke") {
  const calls = vi
    .mocked(captureHandledError)
    .mock.calls.filter(([error]) => error.message === message);
  expect(calls).toHaveLength(1);
  const [error, tags] = calls[0];
  expect(error).toMatchObject({ name: "SafeError", isSafeMessage: true, kind: "bug" });
  expect(error.cause).toMatchObject({ message: causeMessage });
  expect(tags).toEqual({ error_class: "bug", tool_id: "trim-video" });
}

function sendSingleFrame(frame: Record<string, unknown>) {
  latestSse().onmessage?.({
    data: JSON.stringify({ type: "single", jobId: JOB_ID, ...frame }),
  } as MessageEvent);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(captureHandledError).mockClear();
  vi.mocked(track).mockClear();
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => "blob:fake-url"),
      revokeObjectURL: vi.fn(),
    }),
  );
  useFileStore.getState().reset();
  xhrs = [];
  MockEventSource.instances = [];
  vi.stubGlobal("EventSource", MockEventSource);
  vi.stubGlobal(
    "XMLHttpRequest",
    vi.fn(function FakeXhr() {
      const xhr: MockXhr = {
        status: 0,
        responseText: "",
        timeout: 0,
        upload: {},
        open: vi.fn(),
        send: vi.fn(),
        setRequestHeader: vi.fn(),
        abort: vi.fn(),
      };
      xhrs.push(xhr);
      return xhr;
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/**
 * #799: a failed single-file run must settle the entry to "failed", not
 * leave it at the kickoff's "processing". The tool page derives the pulse
 * from status === "processing" and gates the failure screen on
 * status === "failed", so an unsettled entry pulses on the untouched
 * original forever with only the settings-panel error banner showing.
 * Single-file twin of the batch fix in #798 (#746).
 */
describe("useToolProcessor single-file failure settle (#799)", () => {
  function startRun() {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });
    return hook;
  }

  it("settles the entry to failed on a non-2xx response", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 500;
      xhrs[0].responseText = JSON.stringify({ error: "boom" });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "error",
      processedUrl: null,
    });
    expect(useFileStore.getState().error).toBe("error");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles a canceled sync 422 structurally to the Canceled sentinel (#4009)", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 422;
      xhrs[0].responseText = JSON.stringify({ error: "Batch canceled", canceled: true });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Canceled",
      processedUrl: null,
    });
    expect(useFileStore.getState().error).toBe("Canceled");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  // #1341: a 413 reads the same to the user whether our API or a reverse
  // proxy sent it, and in their language, not "error" or "Processing failed".
  // When our API names the limit in `details`, the message carries it (#5435).
  it.each([
    [
      "our API's body with the limit",
      JSON.stringify({
        error: "File exceeds the 10 MB upload limit",
        details: { maxUploadSizeMb: 10 },
      }),
      en.errors.fileTooLargeWithLimit.replace("{limit}", "10 MB"),
    ],
    [
      "our API's JSON body without a limit",
      JSON.stringify({ error: "File exceeds the 10 MB upload limit" }),
      en.errors.fileTooLarge,
    ],
    ["a proxy's HTML page", "<html>413 Request Entity Too Large</html>", en.errors.fileTooLarge],
  ])("shows the translated too-large message for a 413 with %s", (_label, body, expected) => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 413;
      xhrs[0].responseText = body;
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: expected,
      // The message is translated, so feedback reads the cause from here (#1596).
      errorCategory: "upload_error",
    });
    expect(useFileStore.getState().error).toBe(expected);

    unmount();
  });

  it("settles the entry to failed on a non-2xx response with an unreadable body", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 500;
      xhrs[0].responseText = "<html>bad gateway</html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: en.errors.processingFailedWithStatus,
      errorCategory: null,
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed on a pre-upload 502 with a non-JSON body", () => {
    const { unmount } = startRun();

    act(() => {
      // An intermediary 502 with an HTML body normally degrades to async,
      // but the upload never finished here so no job can exist server-side:
      // degradeToAsync declines and this is a real failure.
      xhrs[0].status = 502;
      xhrs[0].responseText = "<html>Bad Gateway</html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: en.errors.processingFailedWithStatus,
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed when the socket dies mid-upload", () => {
    const { unmount } = startRun();

    act(() => {
      // No upload.onload: the body never fully left the browser, so this is
      // a real failure, not the #722 degrade-to-async recovery.
      xhrs[0].onerror?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Processing was interrupted. Retry when reconnected.",
      // Only a drop before the upload finished lands here (a later one
      // degrades to async), so it's an upload failure (#1822).
      errorCategory: "upload_error",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed on a client timeout mid-upload", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].ontimeout?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "The upload timed out. Check your connection or try a smaller file.",
      errorCategory: "timeout",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("keeps a slow upload with steady progress past 120s alive until it completes (#3779)", () => {
    const { unmount } = startRun();

    expect(xhrs[0].timeout).toBe(0);

    const fireProgress = (loaded: number, lengthComputable = true) => {
      (xhrs[0].upload.onprogress as ((e: ProgressEvent) => void) | undefined)?.(
        new ProgressEvent("progress", {
          lengthComputable,
          loaded,
          total: lengthComputable ? 64 : 0,
        }),
      );
    };

    act(() => {
      vi.advanceTimersByTime(60_000);
      fireProgress(16);
      vi.advanceTimersByTime(60_000);
      fireProgress(32, false);
      vi.advanceTimersByTime(60_000);
      fireProgress(48);
    });

    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().entries[0].status).toBe("processing");

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify({
        jobId: JOB_ID,
        downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
        originalSize: 64,
        processedSize: 32,
      });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
      error: null,
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("fails the run and aborts the XHR when upload progress stalls for 120s (#3779)", () => {
    const { unmount } = startRun();

    const fireProgress = (loaded: number) => {
      (xhrs[0].upload.onprogress as ((e: ProgressEvent) => void) | undefined)?.(
        new ProgressEvent("progress", { lengthComputable: true, loaded, total: 64 }),
      );
    };

    act(() => {
      vi.advanceTimersByTime(60_000);
      fireProgress(20);
      // A progress event that does not advance loaded bytes does not reset the stall window.
      vi.advanceTimersByTime(60_000);
      fireProgress(20);
    });

    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();

    // Even if xhr.abort throws, the stall timeout still settles the run.
    xhrs[0].abort.mockImplementationOnce(() => {
      throw new Error("abort failed");
    });

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(xhrs[0].abort).toHaveBeenCalledOnce();
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "The upload timed out. Check your connection or try a smaller file.",
      errorCategory: "timeout",
    });
    expect(useFileStore.getState().error).toBe(
      "The upload timed out. Check your connection or try a smaller file.",
    );
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("starts the 120s response window after the upload finishes and degrades to async on expiry (#3779)", () => {
    const { unmount } = startRun();

    const fireProgress = (loaded: number) => {
      (xhrs[0].upload.onprogress as ((e: ProgressEvent) => void) | undefined)?.(
        new ProgressEvent("progress", { lengthComputable: true, loaded, total: 64 }),
      );
    };

    act(() => {
      vi.advanceTimersByTime(80_000);
      fireProgress(32);
      vi.advanceTimersByTime(80_000);
      xhrs[0].upload.onload?.();
    });

    act(() => {
      vi.advanceTimersByTime(119_999);
    });
    expect(useFileStore.getState().activeJobId).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(xhrs[0].abort).toHaveBeenCalledOnce();
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();

    act(() => {
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: {
          jobId: JOB_ID,
          downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
          originalSize: 64,
          processedSize: 32,
        },
      });
    });
    expect(useFileStore.getState().entries[0].status).toBe("completed");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("uses the 600s post-upload response window for AI and long-running tools (#3779)", () => {
    const file = new File([new ArrayBuffer(64)], "photo.png", { type: "image/png" });
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("content-aware-resize"));
    act(() => {
      result.current.processFiles([file], { width: 100, height: 100 });
    });

    expect(xhrs[0].timeout).toBe(0);

    act(() => {
      (xhrs[0].upload.onprogress as ((e: ProgressEvent) => void) | undefined)?.(
        new ProgressEvent("progress", { lengthComputable: true, loaded: 64, total: 64 }),
      );
    });

    act(() => {
      vi.advanceTimersByTime(120_001);
    });
    expect(useFileStore.getState().activeJobId).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      vi.advanceTimersByTime(480_000);
    });
    expect(xhrs[0].abort).toHaveBeenCalledOnce();
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();

    act(() => {
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: {
          jobId: JOB_ID,
          downloadUrl: "/api/v1/download/server-job/photo_resized.png",
          originalSize: 64,
          processedSize: 32,
        },
      });
    });
    expect(useFileStore.getState().entries[0].status).toBe("completed");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("keeps the entry processing when a post-upload socket drop degrades to async", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    // The #722 recovery: the job is live server-side; SSE will settle it.
    expect(useFileStore.getState().entries[0].status).toBe("processing");
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    unmount();
  });

  it("keeps the entry processing when a post-upload timeout degrades to async", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].ontimeout?.();
    });

    expect(useFileStore.getState().entries[0].status).toBe("processing");
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    unmount();
  });

  it("degrades a post-upload 524 with an HTML body to async and settles from the terminal frame (#1242)", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 524;
      xhrs[0].responseText = "<html><body>524 A timeout occurred</body></html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0].status).toBe("processing");
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);
    expect(vi.mocked(track)).toHaveBeenCalledWith("tool_run_degraded", {
      tool_id: "trim-video",
      is_batch: false,
      trigger: "http-524",
      had_evidence: false,
    });

    act(() => {
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: {
          jobId: JOB_ID,
          downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
          originalSize: 64,
          processedSize: 32,
        },
      });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed on a post-upload 5xx the app itself emitted", () => {
    const { unmount } = startRun();

    act(() => {
      // A JSON body means the app answered (html-to-image's own 504), not an
      // intermediary standing in for a dead sync wait: a real failure, no
      // degrade even though the upload finished.
      xhrs[0].upload.onload?.();
      xhrs[0].status = 504;
      xhrs[0].responseText = JSON.stringify({ error: "render timeout" });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "error",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("carries the feature-not-installed message onto the failed entry", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 409;
      xhrs[0].responseText = JSON.stringify({ code: "feature_not_installed" });
      xhrs[0].onload?.();
    });

    const entry = useFileStore.getState().entries[0];
    expect(entry.status).toBe("failed");
    expect(entry.error).toBe(
      format(en.errors.featureNotInstalledForTool, {
        tool: en.tools["trim-video"].name,
        feature: en.featureBundles["background-removal"].name,
      }),
    );
    expect(useFileStore.getState().error).toBe(entry.error);

    unmount();
  });

  it("does not clobber an SSE-completed entry on a late non-2xx response", () => {
    const { unmount } = startRun();

    act(() => {
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: {
          jobId: "server-job",
          downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
          originalSize: 64,
          processedSize: 32,
        },
      });
    });
    expect(useFileStore.getState().entries[0].status).toBe("completed");

    act(() => {
      // An onload task queued before the SSE settle dispatches after it;
      // the status guard must leave the completed result alone.
      xhrs[0].status = 502;
      xhrs[0].responseText = "<html>Bad Gateway</html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
    });
    expect(useFileStore.getState().error).toBeNull();

    unmount();
  });

  it("settles the entry to failed with the fallback when the SSE reports the job failed", () => {
    const { unmount } = startRun();

    act(() => {
      sendSingleFrame({ phase: "failed", percent: 0, error: "boom" });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Processing failed",
      errorCategory: null,
    });
    expect(useFileStore.getState().error).toBe("Processing failed");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed on a 2xx with an unparseable body", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = "<html>not json</html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Invalid response from server",
      errorCategory: "processing_error",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed when a batch terminal frame reaches a single run", () => {
    const { unmount } = startRun();
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      latestSse().onmessage?.({
        data: JSON.stringify({
          type: "batch",
          jobId: JOB_ID,
          status: "failed",
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
        }),
      } as MessageEvent);
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Processing was interrupted. Retry when reconnected.",
      errorCategory: "processing_error",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed when the job-evidence timeout fires", () => {
    const { unmount } = startRun();

    // Degrade first (#722): upload finished, socket died, no frame ever
    // proves the job exists, so the evidence timeout is the terminal path.
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState().entries[0].status).toBe("processing");

    act(() => {
      vi.advanceTimersByTime(30_001);
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error:
        "Processing was interrupted and the server never confirmed the job. Retry when reconnected.",
      errorCategory: "upload_error",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("settles the entry to failed when cancel finds no job server-side", async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    const cancel = useFileStore.getState().cancelCurrentJob;
    expect(cancel).not.toBeNull();
    await act(async () => {
      await cancel?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Canceled",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("the failure sweep leaves completed and pending siblings alone", () => {
    const files = ["a.mp4", "b.mp4", "c.mp4"].map(
      (name) => new File([new ArrayBuffer(64)], name, { type: "video/mp4" }),
    );
    useFileStore.getState().setFiles(files);
    // File A already carries a delivered result from an earlier run.
    useFileStore.getState().updateEntry(0, { status: "completed", processedUrl: "blob:done" });
    useFileStore.getState().setSelectedIndex(1);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles(files, { startS: 0, endS: 2 });
    });

    act(() => {
      sendSingleFrame({ phase: "failed", percent: 0, error: "boom" });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: "blob:done",
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: "Processing failed",
    });
    expect(useFileStore.getState().entries[2].status).toBe("pending");

    hook.unmount();
  });

  it("shows the fallback, not the server text or operator hint, for a failed frame whose code has no translation (#1432)", () => {
    const { unmount } = startRun();

    act(() => {
      sendSingleFrame({
        phase: "failed",
        percent: 0,
        error: "PDF processing is unavailable on this server because qpdf could not be started.",
        code: "ENGINE_UNAVAILABLE",
        details: "Check QPDF_PATH: it must point at an executable qpdf binary.",
      });
    });

    const expected = "Processing failed";
    expect(useFileStore.getState().entries[0]).toMatchObject({ status: "failed", error: expected });
    expect(useFileStore.getState().error).toBe(expected);

    unmount();
  });

  it("falls back to a generic message when the failed frame carries no error", () => {
    const { unmount } = startRun();

    act(() => {
      sendSingleFrame({ phase: "failed", percent: 0 });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Processing failed",
    });
    expect(useFileStore.getState().error).toBe("Processing failed");

    unmount();
  });

  it("fails the entry the run started with, not the currently selected one", () => {
    const fileA = new File([new ArrayBuffer(64)], "a.mp4", { type: "video/mp4" });
    const fileB = new File([new ArrayBuffer(64)], "b.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([fileA, fileB]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      // The user browses to the other file while the run is in flight.
      useFileStore.getState().setSelectedIndex(1);
      xhrs[0].onerror?.();
    });

    expect(useFileStore.getState().entries[0].status).toBe("failed");
    expect(useFileStore.getState().entries[1].status).toBe("pending");

    hook.unmount();
  });
});

/**
 * #1354: the sync response path used to parse the body and write the result
 * under one catch, so a throw from our own store writes on a perfectly good
 * 200 read as "Invalid response from server" and the exception vanished. The
 * sync twin of #1287's SSE fix: only an unparseable body blames the server; a
 * handling error ends the run with the client-side message and is rethrown so
 * it reaches the console and Sentry's global handler.
 */
describe("useToolProcessor sync result handling errors (#1354)", () => {
  const HANDLER_FAILURE = "Something went wrong while tracking this job. Try again.";
  const RESULT = {
    jobId: "server-job",
    downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
    originalSize: 64,
    processedSize: 32,
  };
  // Zustand copies state on every set, so a spy on getState().updateEntry
  // rides along into later states; put the real actions back explicitly.
  const realUpdateEntry = useFileStore.getState().updateEntry;
  const realMarkClaimed = useFileStore.getState().markClaimed;
  afterEach(() => {
    useFileStore.setState({ updateEntry: realUpdateEntry, markClaimed: realMarkClaimed });
  });

  function startRun() {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });
    return hook;
  }

  function respond(status: number, body: string) {
    xhrs[0].status = status;
    xhrs[0].responseText = body;
    xhrs[0].onload?.();
  }

  it("fails the run with a client-side message when the result write throws", () => {
    const { result, unmount } = startRun();
    vi.spyOn(useFileStore.getState(), "updateEntry")
      .mockImplementationOnce(() => {
        throw new Error("boom");
      })
      .mockImplementation(realUpdateEntry);

    // The root cause surfaces instead of disappearing into the catch.
    expect(() =>
      act(() => respond(200, JSON.stringify({ ...RESULT, warning: "scaled down" }))),
    ).toThrow("boom");

    // Tools that render from the payload must not show a result beside the
    // error. act() skips its flush when the callback throws, so render first.
    act(() => {});
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();

    expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: HANDLER_FAILURE,
    });
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().activeJobId).toBeNull();

    unmount();
  });

  it("ends the run and rethrows the root cause when every entry write throws", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = startRun();
    vi.spyOn(useFileStore.getState(), "updateEntry").mockImplementation(() => {
      throw new Error("store broke");
    });

    try {
      expect(() => act(() => respond(200, JSON.stringify(RESULT)))).toThrow("store broke");

      expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
      expect(useFileStore.getState().processing).toBe(false);
      expect(useFileStore.getState().activeJobId).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(
        "Failing the run's entry failed",
        expect.objectContaining({ message: "store broke" }),
      );
      expectReportedOnce(SYNC_SETTLE_REPORT);
    } finally {
      consoleError.mockRestore();
      unmount();
    }
  });

  it("keeps a written result when a write after it throws", () => {
    const { unmount } = startRun();
    vi.spyOn(useFileStore.getState(), "markClaimed").mockImplementation(() => {
      throw new Error("claim broke");
    });

    expect(() =>
      act(() => respond(200, JSON.stringify({ ...RESULT, savedFileId: "file-9" }))),
    ).toThrow("claim broke");

    // The result reached the entry; the run still ends, and says it went wrong.
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: RESULT.downloadUrl,
    });
    expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("rethrows the root cause when the teardown after it throws too", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = startRun();
    // A store listener that breaks on every write: the result write throws
    // the root cause, then the teardown's first write throws again.
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      throw new Error(writes === 1 ? "root cause" : "teardown broke");
    });

    try {
      expect(() => act(() => respond(200, JSON.stringify(RESULT)))).toThrow("root cause");
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      // Only the root cause is rethrown, so the teardown's own break is
      // reported here, once for the run however many of its writes threw.
      expect(
        consoleError.mock.calls.filter(([log]) => log === "Ending the run failed").length,
      ).toBeGreaterThan(1);
      expectReportedOnce(SYNC_TEARDOWN_REPORT, "teardown broke");
      // Every teardown step still ran: the run is released for good.
      expect(useFileStore.getState().activeJobId).toBeNull();
      expect(useFileStore.getState().cancelCurrentJob).toBeNull();
      expect(useFileStore.getState().processing).toBe(false);
      expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
    } finally {
      unsubscribe();
      consoleError.mockRestore();
      unmount();
    }
  });

  it.each([
    ["an unparseable body", "<html>not json</html>"],
    ["a JSON null body", "null"],
    ["a JSON string body", JSON.stringify("ok")],
  ])("still blames the server for %s", (_label, body) => {
    const { unmount } = startRun();

    act(() => respond(200, body));

    expect(useFileStore.getState().error).toBe("Invalid response from server");
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Invalid response from server",
      errorCategory: "processing_error",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("lands a good result untouched", () => {
    const { result, unmount } = startRun();

    act(() => respond(200, JSON.stringify({ ...RESULT, warning: "scaled down" })));

    expect(result.current.resultPayload).toMatchObject({ downloadUrl: RESULT.downloadUrl });
    expect(result.current.warning).toBe("scaled down");

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: RESULT.downloadUrl,
      processedSize: 32,
    });
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(false);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();

    unmount();
  });
});

/**
 * #1740: a 2xx body that isn't a result is a server bug the user sees and
 * nobody else hears about. An object with no download URL (`{}`) used to land
 * as a completed run with nothing behind it, and no malformed body was ever
 * reported.
 */
describe("useToolProcessor malformed 2xx results (#1740)", () => {
  function startRun() {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });
    return hook;
  }

  function respond(body: string) {
    xhrs[0].status = 200;
    xhrs[0].responseText = body;
    xhrs[0].onload?.();
  }

  function expectReported(message: string) {
    expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
    const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
    expect(error.message).toBe(message);
    expect(error.cause).toBeUndefined();
    expect((error as { statusCode?: number }).statusCode).toBe(200);
    expect(tags).toEqual({ error_class: "operational", tool_id: "trim-video" });
  }

  it.each([
    ["an empty object", "{}"],
    ["a job id with no download URL", JSON.stringify({ jobId: "j", processedSize: 3 })],
  ])("fails the run on %s and reports it", (_label, body) => {
    const { result, unmount } = startRun();

    act(() => respond(body));

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Invalid response from server",
      errorCategory: "processing_error",
      processedUrl: null,
    });
    expect(useFileStore.getState().error).toBe("Invalid response from server");
    expect(useFileStore.getState().processing).toBe(false);
    expect(result.current.resultPayload).toBeNull();
    expectReported("Tool result has no download URL");

    unmount();
  });

  it("reports a body that does not parse, without its text", () => {
    const { unmount } = startRun();

    act(() => respond("<html>secret-token</html>"));

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Invalid response from server",
      errorCategory: "processing_error",
    });
    expectReported("Tool result body is not a JSON object");

    unmount();
  });

  it("does not report an error response", () => {
    const { unmount } = startRun();

    act(() => {
      xhrs[0].status = 500;
      xhrs[0].responseText = "<html>Internal Server Error</html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]?.status).toBe("failed");
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();

    unmount();
  });
});

/**
 * #4338: content-aware-resize moved onto the queue and now answers 202. Its
 * settings panel reads progress and downloadUrl from this hook, so the queued
 * path has to land the same result the old synchronous 200 did.
 */
describe("useToolProcessor queued content-aware-resize (#4338)", () => {
  it("follows the 202 onto the progress stream and lands the carved result", () => {
    const file = new File([new ArrayBuffer(64)], "photo.png", { type: "image/png" });
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("content-aware-resize"));
    act(() => {
      result.current.processFiles([file], { width: 100 });
    });
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });

    act(() => sendSingleFrame({ phase: "processing", percent: 40, stage: "Processing" }));
    expect(result.current.progress).toMatchObject({ phase: "processing", stage: "Processing" });
    expect(useFileStore.getState().processing).toBe(true);

    const carved = {
      jobId: JOB_ID,
      downloadUrl: `/api/v1/download/${JOB_ID}/photo_seam.png`,
      originalSize: 64,
      processedSize: 48,
      width: 100,
      height: 150,
    };
    act(() => sendSingleFrame({ phase: "complete", percent: 100, result: carved }));

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: carved.downloadUrl,
      error: null,
    });
    expect(useFileStore.getState().processing).toBe(false);
    expect(result.current.downloadUrl).toBe(carved.downloadUrl);
    expect(result.current.resultPayload).toMatchObject({ width: 100, height: 150 });
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    unmount();
  });
});

/**
 * #1794: the progress stream's completed frame is the async twin of the sync
 * 2xx answer #1740 checks. One with no download URL used to land as a
 * finished run with nothing behind it, and nobody heard about it.
 */
describe("useToolProcessor malformed completed frames (#1794)", () => {
  const GOOD_RESULT = {
    jobId: JOB_ID,
    downloadUrl: `/api/v1/download/${JOB_ID}/clip_trimmed.mp4`,
    originalSize: 64,
    processedSize: 32,
  };

  function startAsyncRun() {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });
    return hook;
  }

  function expectReported(message: string) {
    expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
    const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
    expect(error.message).toBe(message);
    expect(error.cause).toBeUndefined();
    // No HTTP answer stands behind a progress frame.
    expect((error as { statusCode?: number }).statusCode).toBeUndefined();
    expect(tags).toEqual({ error_class: "operational", tool_id: "trim-video" });
  }

  function expectRunFailed(result: { current: { resultPayload: unknown; warning: unknown } }) {
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Invalid response from server",
      errorCategory: "processing_error",
      processedUrl: null,
    });
    expect(useFileStore.getState().error).toBe("Invalid response from server");
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().activeJobId).toBeNull();
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();
    expect(latestSse().close).toHaveBeenCalled();
  }

  it.each([
    ["an empty result", {}],
    ["a result with no download URL", { ...GOOD_RESULT, downloadUrl: undefined }],
    ["a result with an empty download URL", { ...GOOD_RESULT, downloadUrl: "" }],
    ["a result whose download URL is not a string", { ...GOOD_RESULT, downloadUrl: 7 }],
  ])("fails the run on %s and reports it", (_label, result) => {
    const hook = startAsyncRun();

    act(() => sendSingleFrame({ phase: "complete", percent: 100, result }));

    expectRunFailed(hook.result);
    expectReported("Tool result has no download URL");
    hook.unmount();
  });

  it("lands nothing from a bad result that carries a saved file, warning and preview", () => {
    const hook = startAsyncRun();

    act(() =>
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: {
          jobId: JOB_ID,
          savedFileId: "saved-1",
          warning: "scaled down",
          previewUrl: `/api/v1/download/${JOB_ID}/preview.png`,
        },
      }),
    );

    expectRunFailed(hook.result);
    expect(useFileStore.getState().lastSavedLibraryFileId).toBeNull();
    expect(useFileStore.getState().entries[0]).toMatchObject({
      claimed: false,
      processedPreviewUrl: null,
    });
    expectReported("Tool result has no download URL");
    hook.unmount();
  });

  it("fails the run on a completed frame with no result at all", () => {
    const hook = startAsyncRun();

    act(() => sendSingleFrame({ phase: "complete", percent: 100 }));

    expectRunFailed(hook.result);
    expectReported("Tool result body is not a JSON object");
    hook.unmount();
  });

  it("reports a replayed bad frame once", () => {
    const hook = startAsyncRun();

    act(() => sendSingleFrame({ phase: "complete", percent: 100, result: {} }));
    act(() => sendSingleFrame({ phase: "complete", percent: 100, result: {} }));

    expectReported("Tool result has no download URL");
    hook.unmount();
  });

  it("fails a sync run whose stream completes first, and stops its POST", () => {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });

    act(() => sendSingleFrame({ phase: "complete", percent: 100, result: {} }));

    expectRunFailed(hook.result);
    expect(xhrs[0].abort).toHaveBeenCalled();
    expectReported("Tool result has no download URL");
    hook.unmount();
  });

  it("lands a good frame untouched and reports nothing", () => {
    const hook = startAsyncRun();

    act(() => sendSingleFrame({ phase: "complete", percent: 100, result: GOOD_RESULT }));

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: GOOD_RESULT.downloadUrl,
      error: null,
    });
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(false);
    expect(hook.result.current.resultPayload).toMatchObject(GOOD_RESULT);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    hook.unmount();
  });

  it("still reads a store throw while landing a good frame as ours", () => {
    const hook = startAsyncRun();
    // Zustand copies state on every set, so put the real action back explicitly.
    const realUpdateEntry = useFileStore.getState().updateEntry;
    vi.spyOn(useFileStore.getState(), "updateEntry")
      .mockImplementationOnce(() => {
        throw new Error("store write failed");
      })
      .mockImplementation(realUpdateEntry);

    try {
      expect(() =>
        act(() => sendSingleFrame({ phase: "complete", percent: 100, result: GOOD_RESULT })),
      ).toThrow("store write failed");

      expect(useFileStore.getState().error).toBe(
        "Something went wrong while tracking this job. Try again.",
      );
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      useFileStore.setState({ updateEntry: realUpdateEntry });
      hook.unmount();
    }
  });
});

/**
 * #1698: every single-run failure exit used to fail the entry before its
 * teardown. The entry settle is a store write, and when the store keeps
 * throwing (the #1354 case) a second throw there escaped before
 * setProcessing(false) and clearActiveJob(), leaving the spinner up and the
 * cancel button armed with nothing left to settle the run. The settle now
 * runs last at every exit and logs instead of throwing. The tool-hook twin
 * of #1352's pipeline fix.
 */
describe("useToolProcessor settles the entry after the run's teardown (#1698)", () => {
  const SETTLE_FAILED_LOG = "Failing the run's entry failed";
  // Zustand copies state on every set, so a spy on getState().updateEntry
  // rides along into later states; put the real action back explicitly.
  const realUpdateEntry = useFileStore.getState().updateEntry;
  let consoleError: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    consoleError.mockRestore();
    useFileStore.setState({ updateEntry: realUpdateEntry });
  });

  function startRun() {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });
    return hook;
  }

  function breakEntryWrites() {
    vi.spyOn(useFileStore.getState(), "updateEntry").mockImplementation(() => {
      throw new Error("store broke");
    });
  }

  // The upload finished and the socket died: the #722 degrade to async,
  // with a cancel handle armed and the evidence timer running.
  function degrade() {
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState().cancelCurrentJob).not.toBeNull();
  }

  function expectRunEnded(message: string, report: string) {
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().activeJobId).toBeNull();
    expect(useFileStore.getState().cancelCurrentJob).toBeNull();
    expect(useFileStore.getState().error).toBe(message);
    // The failed settle is logged, and reported so it reaches Sentry (#1812).
    expect(consoleError).toHaveBeenCalledWith(
      SETTLE_FAILED_LOG,
      expect.objectContaining({ message: "store broke" }),
    );
    // Filtered by message: a malformed 2xx is reported on its own too (#1740).
    expectReportedOnce(report);
  }

  it.each([
    ["an app error response", 500, JSON.stringify({ error: "boom" }), "error"],
    [
      "an error response whose body is not JSON",
      500,
      "<html>oops</html>",
      en.errors.processingFailedWithStatus,
    ],
    [
      "a 2xx body that does not parse",
      200,
      "<html>not json</html>",
      "Invalid response from server",
    ],
  ])("ends the run on %s when failing the entry throws", (_label, status, body, message) => {
    const { unmount } = startRun();
    breakEntryWrites();

    act(() => {
      xhrs[0].status = status;
      xhrs[0].responseText = body;
      xhrs[0].onload?.();
    });

    expectRunEnded(message, SYNC_SETTLE_REPORT);
    unmount();
  });

  it("ends the run when the socket dies mid-upload and failing the entry throws", () => {
    const { unmount } = startRun();
    breakEntryWrites();

    act(() => {
      xhrs[0].onerror?.();
    });

    expectRunEnded("Processing was interrupted. Retry when reconnected.", SYNC_SETTLE_REPORT);
    unmount();
  });

  it("ends the run when the request times out mid-upload and failing the entry throws", () => {
    const { unmount } = startRun();
    breakEntryWrites();

    act(() => {
      xhrs[0].ontimeout?.();
    });

    expectRunEnded(
      "The upload timed out. Check your connection or try a smaller file.",
      SYNC_SETTLE_REPORT,
    );
    unmount();
  });

  it("ends the run with the fallback when failing the entry throws", () => {
    const { unmount } = startRun();
    degrade();
    breakEntryWrites();

    act(() => {
      sendSingleFrame({ phase: "failed", percent: 0, error: "server said no" });
    });

    // The fallback for the failed frame, not the generic frame-handling error.
    expectRunEnded("Processing failed", TOOL_SETTLE_REPORT);
    unmount();
  });

  it("ends the run when a batch terminal frame reaches a single run and failing the entry throws", () => {
    const { unmount } = startRun();
    degrade();
    breakEntryWrites();

    act(() => {
      latestSse().onmessage?.({
        data: JSON.stringify({
          type: "batch",
          jobId: JOB_ID,
          status: "failed",
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
        }),
      } as MessageEvent);
    });

    expectRunEnded("Processing was interrupted. Retry when reconnected.", TOOL_SETTLE_REPORT);
    unmount();
  });

  it("ends the run when the server never confirms it and failing the entry throws", () => {
    const { unmount } = startRun();
    degrade();
    breakEntryWrites();

    act(() => {
      vi.advanceTimersByTime(30_001);
    });

    expectRunEnded(
      "Processing was interrupted and the server never confirmed the job. Retry when reconnected.",
      TOOL_SETTLE_REPORT,
    );
    unmount();
  });

  it("ends the run when the cancel finds no job and failing the entry throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response)),
    );
    const { unmount } = startRun();
    degrade();
    breakEntryWrites();

    await act(async () => {
      await useFileStore.getState().cancelCurrentJob?.();
    });

    expectRunEnded("Canceled", TOOL_SETTLE_REPORT);
    unmount();
  });

  it("lets a cancel teardown that throws reach the caller instead of swallowing it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response)),
    );
    const { unmount } = startRun();
    degrade();
    const cancel = useFileStore.getState().cancelCurrentJob;
    // A store listener that breaks on every write, so the teardown itself throws.
    const unsubscribe = useFileStore.subscribe(() => {
      throw new Error("teardown broke");
    });

    try {
      await act(async () => {
        await expect(cancel?.()).rejects.toThrow("teardown broke");
      });
    } finally {
      unsubscribe();
      unmount();
    }
  });

  // #1814: the throw from clearActiveJob's write had already hidden the
  // cancel button (zustand commits before its listeners run), and every
  // write after it was skipped, so the run sat at processing with a closed
  // stream and nothing left that could end it.
  it.each([
    [
      "every write",
      () => {
        throw new Error("teardown broke");
      },
    ],
    [
      "the cancel-handle write",
      (
        state: ReturnType<typeof useFileStore.getState>,
        prev: ReturnType<typeof useFileStore.getState>,
      ) => {
        if (prev.activeJobId && !state.activeJobId) throw new Error("teardown broke");
      },
    ],
  ] as const)("ends a canceled run when %s throws (#1814)", async (_name, listener) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response)),
    );
    const { result, unmount } = startRun();
    degrade();
    const cancel = useFileStore.getState().cancelCurrentJob;
    const unsubscribe = useFileStore.subscribe(listener);

    try {
      await act(async () => {
        // The first throw still reaches the cancel button's catch.
        await expect(cancel?.()).rejects.toThrow("teardown broke");
      });
    } finally {
      unsubscribe();
    }

    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.error).toBe("Canceled");
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    expect(result.current.progress.phase).toBe("idle");
    expect(latestSse().close).toHaveBeenCalled();
    expect(state.entries[0]).toMatchObject({ status: "failed", error: "Canceled" });
    unmount();
  });

  it("keeps a run going when the cancel request itself fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { unmount } = startRun();
    degrade();

    // The click is answered (#1815), but the run is left alone.
    await act(async () => {
      await expect(useFileStore.getState().cancelCurrentJob?.()).rejects.toMatchObject({
        name: "CancelRefusedError",
        reason: "failed",
      });
    });
    consoleWarn.mockRestore();

    // A cancel that never reached the server says nothing about the job;
    // the progress stream still owns settling it.
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().entries[0].status).toBe("processing");
    unmount();
  });
});

/**
 * #1791: every sync exit ends the run through one guarded teardown. When the
 * error write throws (a store listener that breaks, #1354), the writes after
 * it used to be skipped: the entry stayed at "processing", so the tool page
 * kept pulsing on the untouched original with no failure screen (#799), and
 * the run's job ref kept pointing at a run that was over.
 */
describe("useToolProcessor ends a sync run whose error write throws (#1791)", () => {
  const INTERRUPTED = "Processing was interrupted. Retry when reconnected.";
  const TIMED_OUT = "The upload timed out. Check your connection or try a smaller file.";
  const RESULT = {
    jobId: "server-job",
    downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
    originalSize: 64,
    processedSize: 32,
  };
  let consoleError: ReturnType<typeof vi.spyOn>;
  let fetchSpy: ReturnType<typeof vi.fn>;
  let unsubscribe: (() => void) | null = null;
  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchSpy = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response),
    );
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    consoleError.mockRestore();
  });

  function startRun() {
    const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      hook.result.current.processFiles([file], { startS: 0, endS: 2 });
    });
    return hook;
  }

  // Throws once, from the write that moves the store's error from null to set.
  function breakErrorWrite() {
    unsubscribe = useFileStore.subscribe((state, prev) => {
      if (prev.error === null && state.error !== null) throw new Error("error write broke");
    });
  }

  function respond(status: number, body: string) {
    return () => {
      xhrs[0].status = status;
      xhrs[0].responseText = body;
      xhrs[0].onload?.();
    };
  }

  // The run's own job ref is released too: a cancel after the run ended has
  // no job left to cancel, so it never reaches the server.
  async function expectJobReleased(cancel: () => Promise<void>) {
    await act(async () => {
      await cancel();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  }

  it.each([
    ["an app error response", respond(500, JSON.stringify({ error: "boom" })), "error", null],
    [
      "an error response whose body is not JSON",
      respond(500, "<html>oops</html>"),
      en.errors.processingFailedWithStatus,
      null,
    ],
    [
      "a 413",
      respond(413, "<html>413 Request Entity Too Large</html>"),
      en.errors.fileTooLarge,
      "upload_error",
    ],
    [
      "a 2xx body that does not parse",
      respond(200, "<html>not json</html>"),
      "Invalid response from server",
      "processing_error",
    ],
    [
      "a pre-upload 502 with a non-JSON body",
      respond(502, "<html>bad gateway</html>"),
      en.errors.processingFailedWithStatus,
      null,
    ],
    ["the socket dying mid-upload", () => xhrs[0].onerror?.(), INTERRUPTED, "upload_error"],
    ["a client timeout mid-upload", () => xhrs[0].ontimeout?.(), TIMED_OUT, "timeout"],
  ])(
    "fails the entry on %s when the error write throws",
    async (_label, fire, message, category) => {
      const { result, unmount } = startRun();
      breakErrorWrite();

      // The listener's throw still surfaces, so it reaches Sentry through the
      // global handler, and isn't reported a second time (#1812).
      expect(() => act(fire)).toThrow("error write broke");
      expect(
        vi
          .mocked(captureHandledError)
          .mock.calls.filter(([error]) => error.message === SYNC_TEARDOWN_REPORT),
      ).toHaveLength(0);
      // act() skips its flush when the callback throws, so render first.
      act(() => {});

      expect(useFileStore.getState().entries[0]).toMatchObject({
        status: "failed",
        error: message,
        errorCategory: category,
      });
      expect(useFileStore.getState().error).toBe(message);
      expect(useFileStore.getState().processing).toBe(false);
      expect(result.current.progress.phase).toBe("idle");
      await expectJobReleased(result.current.cancelCurrentJob);

      unmount();
    },
  );

  it("fails the entry and rethrows the first error when every write in the teardown throws", async () => {
    const { result, unmount } = startRun();
    // Zustand commits each write before its listeners run, so every write
    // lands and every listener call throws. Numbered, so the rethrow can be
    // told apart from the ones that are only logged.
    let writes = 0;
    unsubscribe = useFileStore.subscribe(() => {
      writes++;
      throw new Error(writes === 1 ? "first write broke" : "store broke");
    });

    expect(() => act(() => xhrs[0].onerror?.())).toThrow("first write broke");
    act(() => {});
    expect(consoleError).toHaveBeenCalledWith(
      "Ending the run failed",
      expect.objectContaining({ message: "store broke" }),
    );

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: INTERRUPTED,
    });
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().error).toBe(INTERRUPTED);
    expect(consoleError).toHaveBeenCalledWith(
      "Failing the run's entry failed",
      expect.objectContaining({ message: "store broke" }),
    );
    // The teardown's first error is rethrown, which already reaches Sentry,
    // so only the failed entry write is reported (#1812).
    expectReportedOnce(SYNC_SETTLE_REPORT);
    expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
    unsubscribe();
    unsubscribe = null;
    await expectJobReleased(result.current.cancelCurrentJob);

    unmount();
  });

  it("releases a landed run when turning processing off throws", async () => {
    const { result, unmount } = startRun();
    unsubscribe = useFileStore.subscribe((state, prev) => {
      if (prev.processing && !state.processing) throw new Error("processing write broke");
    });

    expect(() => act(respond(200, JSON.stringify(RESULT)))).toThrow("processing write broke");
    act(() => {});

    // The result landed, and stays.
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: RESULT.downloadUrl,
    });
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(false);
    expect(result.current.resultPayload).toMatchObject({ downloadUrl: RESULT.downloadUrl });
    await expectJobReleased(result.current.cancelCurrentJob);

    unmount();
  });
});

/**
 * #1821: a store write that throws while a run starts, before any XHR
 * handler exists, has no exit to end the run. The kickoff must end it
 * itself: processing off, the job and its cancel handle released, the
 * elapsed ticker and the stream stopped, and every entry it reset failed
 * with a client-side message instead of pulsing on the original forever.
 * The throw still reaches the caller, and through it Sentry's global
 * handler, so it isn't reported a second time.
 */
describe("useToolProcessor ends a run whose start throws (#1821)", () => {
  const START_FAILURE = "Something went wrong while tracking this job. Try again.";
  const START_TEARDOWN_REPORT = "Ending a tool run after its start failed";
  let consoleError: ReturnType<typeof vi.spyOn>;
  let fetchSpy: ReturnType<typeof vi.fn>;
  let unsubscribe: (() => void) | null = null;
  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchSpy = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response),
    );
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    consoleError.mockRestore();
  });

  function clipFile(name = "clip.mp4") {
    return new File([new ArrayBuffer(64)], name, { type: "video/mp4" });
  }

  // Throws once, from the write that turns processing on.
  function breakProcessingOn() {
    unsubscribe = useFileStore.subscribe((state, prev) => {
      if (!prev.processing && state.processing) throw new Error("kickoff broke");
    });
  }

  function expectRunEnded(entryCount: number) {
    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.error).toBe(START_FAILURE);
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    for (let i = 0; i < entryCount; i++) {
      expect(state.entries[i]).toMatchObject({ status: "failed", error: START_FAILURE });
    }
  }

  async function expectJobReleased(cancel: () => Promise<void>) {
    await act(async () => {
      await cancel();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  }

  it("fails the entry when turning processing on throws", async () => {
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    breakProcessingOn();

    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2 }))).toThrow(
      "kickoff broke",
    );
    act(() => {});

    expectRunEnded(1);
    expect(result.current.progress.phase).toBe("idle");
    expect(xhrs).toHaveLength(0);
    // The rethrow is the report; nothing else goes to Sentry.
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    expect(vi.mocked(track)).not.toHaveBeenCalledWith("batch_processed", expect.anything());
    await expectJobReleased(result.current.cancelCurrentJob);

    unmount();
  });

  it("stops the ticker and the stream when the settings do not serialize", async () => {
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));

    // JSON.stringify throws on a BigInt, after the ticker and the stream
    // have both started.
    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2n }))).toThrow(
      TypeError,
    );
    act(() => {});

    expectRunEnded(1);
    expect(latestSse().close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(result.current.progress).toMatchObject({ phase: "idle", elapsed: 0 });
    expect(xhrs).toHaveLength(0);
    await expectJobReleased(result.current.cancelCurrentJob);

    unmount();
  });

  it("rethrows the root cause and reports a teardown that throws too, once", () => {
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    // The store breaks for good on the write that turns processing on, with
    // the entry already at "processing". Zustand commits each write before
    // its listeners run, so every later write lands and its listener throws.
    let broken = false;
    unsubscribe = useFileStore.subscribe((state, prev) => {
      if (broken) throw new Error("store broke");
      if (!prev.processing && state.processing) {
        broken = true;
        throw new Error("root cause");
      }
    });

    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2 }))).toThrow(
      "root cause",
    );
    unsubscribe();
    unsubscribe = null;

    expectRunEnded(1);
    expect(consoleError).toHaveBeenCalledWith(
      "Ending the run failed",
      expect.objectContaining({ message: "store broke" }),
    );
    expectReportedOnce(START_TEARDOWN_REPORT);
    expectReportedOnce(TOOL_SETTLE_REPORT);
    expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(2);

    unmount();
  });

  it("fails every entry of a batch when turning processing on throws", async () => {
    const files = [clipFile("a.mp4"), clipFile("b.mp4")];
    useFileStore.getState().setFiles(files);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    breakProcessingOn();

    // Caught inside act: an act whose callback rejects leaves the next
    // test's render uncommitted.
    let thrown: unknown;
    await act(async () => {
      await result.current.processAllFiles(files, { startS: 0, endS: 2 }).catch((err: unknown) => {
        thrown = err;
      });
    });
    expect(() => {
      throw thrown;
    }).toThrow("kickoff broke");

    expectRunEnded(2);
    expect(result.current.progress.phase).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
    expect(xhrs).toHaveLength(0);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
      [
        "batch_processed",
        {
          tool_id: "trim-video",
          file_count: 2,
          status: "failed",
          reason: "start-failed",
          total_bytes: 128,
        },
      ],
    ]);
    await expectJobReleased(result.current.cancelCurrentJob);

    unmount();
  });

  it("stops a batch's stream when its settings do not serialize", async () => {
    const files = [clipFile("a.mp4"), clipFile("b.mp4")];
    useFileStore.getState().setFiles(files);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));

    // Caught inside act: an act whose callback rejects leaves the next
    // test's render uncommitted.
    let thrown: unknown;
    await act(async () => {
      await result.current.processAllFiles(files, { startS: 0, endS: 2n }).catch((err: unknown) => {
        thrown = err;
      });
    });
    expect(() => {
      throw thrown;
    }).toThrow(TypeError);

    expectRunEnded(2);
    expect(latestSse().close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(xhrs).toHaveLength(0);
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
      [
        "batch_processed",
        {
          tool_id: "trim-video",
          file_count: 2,
          status: "failed",
          reason: "start-failed",
          total_bytes: 128,
        },
      ],
    ]);
    await expectJobReleased(result.current.cancelCurrentJob);

    unmount();
  });

  it("fails every entry of a batch when the store keeps throwing after the start", async () => {
    const files = [clipFile("a.mp4"), clipFile("b.mp4"), clipFile("c.mp4")];
    useFileStore.getState().setFiles(files);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    // Every write from the one that turns processing on throws, so failing
    // the first entry throws too and must not leave the others pulsing.
    let broken = false;
    unsubscribe = useFileStore.subscribe((state, prev) => {
      if (broken) throw new Error("store broke");
      if (!prev.processing && state.processing) {
        broken = true;
        throw new Error("kickoff broke");
      }
    });

    let thrown: unknown;
    await act(async () => {
      await result.current.processAllFiles(files, { startS: 0, endS: 2 }).catch((err: unknown) => {
        thrown = err;
      });
    });
    expect(() => {
      throw thrown;
    }).toThrow("kickoff broke");
    unsubscribe();
    unsubscribe = null;

    expectRunEnded(3);
    // One report for the settle, however many of its writes threw.
    expectReportedOnce(TOOL_SETTLE_REPORT);
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
      [
        "batch_processed",
        {
          tool_id: "trim-video",
          file_count: 3,
          status: "failed",
          reason: "start-failed",
          total_bytes: 192,
        },
      ],
    ]);

    unmount();
  });

  it("ends the run once when the send itself throws", () => {
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    vi.mocked(XMLHttpRequest).mockImplementationOnce(function FakeXhr() {
      const xhr: MockXhr = {
        status: 0,
        responseText: "",
        timeout: 0,
        upload: {},
        open: vi.fn(),
        send: vi.fn(() => {
          throw new Error("send broke");
        }),
        setRequestHeader: vi.fn(),
        abort: vi.fn(),
      };
      xhrs.push(xhr);
      return xhr as unknown as XMLHttpRequest;
    });

    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2 }))).toThrow(
      "send broke",
    );
    act(() => {});

    expectRunEnded(1);
    expect(latestSse().close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();

    unmount();
  });

  it("runs normally on the next try after a start that threw", () => {
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2n }))).toThrow(
      TypeError,
    );
    act(() => {});

    act(() => result.current.processFiles([file], { startS: 0, endS: 2 }));
    expect(xhrs).toHaveLength(1);
    expect(xhrs[0].send).toHaveBeenCalledTimes(1);
    expect(latestSse().close).not.toHaveBeenCalled();
    expect(useFileStore.getState()).toMatchObject({ processing: true, error: null });

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify({
        jobId: "server-job",
        downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
        originalSize: 64,
        processedSize: 32,
      });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      error: null,
    });
    expect(useFileStore.getState()).toMatchObject({ processing: false, error: null });

    unmount();
  });
});
/**
 * #1911: a start that throws before it has claimed the hook's run refs must
 * leave the run that owns them alone. Before the fix, the kickoff's catch
 * ended whatever run held the refs: a live run lost its stream, its job and
 * cancel handle, its processing flag and its entry. The failed start now
 * settles only the entries it marked processing that the live run doesn't
 * own, and the live run still lands its result.
 */
describe("useToolProcessor leaves a live run alone when a later start throws early (#1911)", () => {
  const START_FAILURE = "Something went wrong while tracking this job. Try again.";
  const RESULT_200 = {
    jobId: "server-job",
    downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
    originalSize: 64,
    processedSize: 32,
  };
  const SECOND_ID = "55555555-5555-4555-8555-555555555555";
  let unsubscribe: (() => void) | null = null;
  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    vi.mocked(generateId).mockImplementation(() => JOB_ID);
  });

  function clipFile(name = "clip.mp4") {
    return new File([new ArrayBuffer(64)], name, { type: "video/mp4" });
  }

  // The live run holds JOB_ID; a start that claims gets its own id, so a
  // ref the failed start took over can't pass for the live run's.
  function giveNextStartItsOwnId() {
    vi.mocked(generateId).mockImplementation(() => SECOND_ID);
  }

  // Throws once, from the next store write that matches.
  function breakNextWrite(
    matches: (state: ReturnType<typeof useFileStore.getState>) => boolean = () => true,
  ) {
    let armed = true;
    unsubscribe = useFileStore.subscribe((state) => {
      if (armed && matches(state)) {
        armed = false;
        throw new Error("second start broke");
      }
    });
  }

  function startLiveRun(files: File[]) {
    useFileStore.getState().setFiles(files);
    const hook = renderHook(() => useToolProcessor("trim-video"));
    act(() => hook.result.current.processFiles([files[0]], { startS: 0, endS: 2 }));
    act(() => {
      xhrs[0].upload.onload?.();
    });
    expect(useFileStore.getState().processing).toBe(true);
    giveNextStartItsOwnId();
    return hook;
  }

  function expectLiveRunIntact() {
    const state = useFileStore.getState();
    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0].close).not.toHaveBeenCalled();
    expect(state.processing).toBe(true);
    expect(state.error).toBeNull();
    expect(state.entries[0].status).toBe("processing");
    expect(xhrs).toHaveLength(1);
  }

  function landLiveRunResult() {
    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
      error: null,
    });
    expect(useFileStore.getState()).toMatchObject({ processing: false, error: null });
  }

  it("keeps the live run when a second start on its entry throws on its first write", () => {
    const file = clipFile();
    const { result, unmount } = startLiveRun([file]);
    breakNextWrite();

    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2 }))).toThrow(
      "second start broke",
    );
    unsubscribe?.();
    unsubscribe = null;

    expectLiveRunIntact();
    landLiveRunResult();
    unmount();
  });

  it("keeps the live run's job, so its dropped socket still degrades to the async path", () => {
    const file = clipFile();
    const { result, unmount } = startLiveRun([file]);
    breakNextWrite();

    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2 }))).toThrow(
      "second start broke",
    );
    unsubscribe?.();
    unsubscribe = null;

    // The degrade only acts while the run still owns the job ref.
    act(() => {
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState()).toMatchObject({
      processing: true,
      error: null,
      activeJobId: JOB_ID,
    });
    expect(useFileStore.getState().entries[0].status).toBe("processing");
    act(() => {
      sendSingleFrame({ phase: "complete", percent: 100, result: RESULT_200 });
    });
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
    });
    expect(useFileStore.getState().processing).toBe(false);
    unmount();
  });

  it("fails only its own entry when a start on another entry throws", () => {
    const files = [clipFile("a.mp4"), clipFile("b.mp4")];
    const { result, unmount } = startLiveRun(files);
    act(() => useFileStore.getState().setSelectedIndex(1));
    breakNextWrite((state) => state.entries[1]?.status === "processing");

    expect(() => act(() => result.current.processFiles(files, { startS: 0, endS: 2 }))).toThrow(
      "second start broke",
    );
    unsubscribe?.();
    unsubscribe = null;

    expectLiveRunIntact();
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: START_FAILURE,
    });
    landLiveRunResult();
    expect(useFileStore.getState().entries[1].status).toBe("failed");
    unmount();
  });

  it("fails only the entries a batch start marked before it threw", async () => {
    const files = [clipFile("a.mp4"), clipFile("b.mp4"), clipFile("c.mp4")];
    const { result, unmount } = startLiveRun(files);
    // The batch reset walks the entries in order; this throws on the third.
    breakNextWrite((state) => state.entries[2]?.status === "processing");

    let thrown: unknown;
    await act(async () => {
      await result.current.processAllFiles(files, { startS: 0, endS: 2 }).catch((err: unknown) => {
        thrown = err;
      });
    });
    expect(() => {
      throw thrown;
    }).toThrow("second start broke");
    unsubscribe?.();
    unsubscribe = null;

    expectLiveRunIntact();
    for (const i of [1, 2]) {
      expect(useFileStore.getState().entries[i]).toMatchObject({
        status: "failed",
        error: START_FAILURE,
      });
    }
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
      [
        "batch_processed",
        {
          tool_id: "trim-video",
          file_count: 3,
          status: "failed",
          reason: "start-failed",
          total_bytes: 192,
        },
      ],
    ]);
    landLiveRunResult();
    unmount();
  });

  it("leaves every entry to a live batch when a single start throws on its first write", async () => {
    const files = [clipFile("a.mp4"), clipFile("b.mp4")];
    useFileStore.getState().setFiles(files);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    await act(async () => {
      await result.current.processAllFiles(files, { startS: 0, endS: 2 });
    });
    expect(xhrs).toHaveLength(1);
    const liveSse = latestSse();
    giveNextStartItsOwnId();
    breakNextWrite();

    expect(() => act(() => result.current.processFiles(files, { startS: 0, endS: 2 }))).toThrow(
      "second start broke",
    );
    unsubscribe?.();
    unsubscribe = null;

    const state = useFileStore.getState();
    expect(latestSse()).toBe(liveSse);
    expect(liveSse.close).not.toHaveBeenCalled();
    expect(state).toMatchObject({ processing: true, error: null, activeJobId: JOB_ID });
    expect(state.cancelCurrentJob).not.toBeNull();
    expect(state.entries.map((e) => e.status)).toEqual(["processing", "processing"]);
    unmount();
  });

  it("still ends a start that throws on its first write when no run is live", () => {
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    breakNextWrite();

    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2 }))).toThrow(
      "second start broke",
    );
    unsubscribe?.();
    unsubscribe = null;

    expect(useFileStore.getState()).toMatchObject({
      processing: false,
      error: START_FAILURE,
      activeJobId: null,
    });
    expect(xhrs).toHaveLength(0);
    unmount();
  });

  // The other half of the claim: once a start has taken the refs over, the
  // earlier run is superseded and a throw ends the start the #1821 way, so
  // the earlier run's late answer finds no run to land on (#944).
  it("ends the run it took over when a start throws after its claim", () => {
    const file = clipFile();
    const { result } = startLiveRun([file]);

    // JSON.stringify throws on a BigInt, after the claim and the stream.
    expect(() => act(() => result.current.processFiles([file], { startS: 0, endS: 2n }))).toThrow(
      TypeError,
    );
    act(() => {});

    const state = useFileStore.getState();
    expect(MockEventSource.instances[0].close).toHaveBeenCalled();
    expect(latestSse().close).toHaveBeenCalled();
    expect(state).toMatchObject({ processing: false, error: START_FAILURE, activeJobId: null });
    expect(state.cancelCurrentJob).toBeNull();
    expect(state.entries[0]).toMatchObject({ status: "failed", error: START_FAILURE });
    expect(xhrs).toHaveLength(1);

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: START_FAILURE,
      processedUrl: null,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts the elapsed clock from the takeover when a second run succeeds", () => {
    vi.useFakeTimers();
    const file = clipFile();
    const { result, unmount } = startLiveRun([file]);

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(result.current.progress.elapsed).toBe(3);

    act(() => {
      result.current.processFiles([file], { startS: 0, endS: 2 });
    });

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.progress.elapsed).toBe(1);

    act(() => {
      xhrs[1].upload.onload?.();
      xhrs[1].status = 200;
      xhrs[1].responseText = JSON.stringify(RESULT_200);
      xhrs[1].onload?.();
    });

    act(() => {
      vi.runAllTimers();
    });
    expect(vi.getTimerCount()).toBe(0);
    unmount();
  });
});

/**
 * #944: settle tool-run entries by stable entry id rather than positional
 * index or a blind status === "processing" sweep, and guard single-run
 * xhr.onload against stale runs.
 */
describe("useToolProcessor entry-identity settle and stale onload guard (#944)", () => {
  const RESULT_200 = {
    jobId: "server-job",
    downloadUrl: "/api/v1/download/server-job/clip_trimmed.mp4",
    originalSize: 64,
    processedSize: 32,
  };
  const SECOND_ID = "55555555-5555-4555-8555-555555555555";

  afterEach(() => {
    vi.mocked(generateId).mockImplementation(() => JOB_ID);
  });

  function clipFile(name = "clip.mp4") {
    return new File([new ArrayBuffer(64)], name, { type: "video/mp4" });
  }

  it("ignores a late sync 200 after a cancel 404 already settled the run as Canceled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response)),
    );
    const file = clipFile();
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([file], { startS: 0, endS: 2 });
    });

    await act(async () => {
      await result.current.cancelCurrentJob();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Canceled",
    });

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify({
        ...RESULT_200,
        savedFileId: "saved-1",
        warning: "clamped",
      });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Canceled",
      processedUrl: null,
    });
    expect(useFileStore.getState().error).toBe("Canceled");
    expect(useFileStore.getState().lastSavedLibraryFileId).toBeNull();
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();
    unmount();
  });

  it("ignores a predecessor run's late sync 200 and 202 once a successor run has started", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    vi.mocked(generateId).mockImplementation(() => SECOND_ID);
    act(() => {
      useFileStore.getState().setSelectedIndex(1);
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().activeJobId).toBeNull();

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "processing",
      processedUrl: null,
    });
    expect(result.current.resultPayload).toBeNull();

    act(() => {
      xhrs[1].status = 200;
      xhrs[1].responseText = JSON.stringify(RESULT_200);
      xhrs[1].onload?.();
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
    });
    unmount();
  });

  it("does not write a sync 200 result onto a replacement file loaded after Clear all", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().reset();
      useFileStore.getState().setFiles([fileB]);
    });

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify({
        ...RESULT_200,
        savedFileId: "saved-1",
        warning: "clamped",
      });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "pending",
      processedUrl: null,
      error: null,
    });
    expect(useFileStore.getState().lastSavedLibraryFileId).toBeNull();
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();
    unmount();
  });

  it("does not write an SSE completion onto a replacement file at the same index", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });
    act(() => {
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });

    act(() => {
      useFileStore.getState().setFiles([fileB]);
    });

    act(() => {
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: { ...RESULT_200, savedFileId: "saved-1", warning: "clamped" },
      });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "pending",
      processedUrl: null,
      error: null,
    });
    expect(useFileStore.getState().lastSavedLibraryFileId).toBeNull();
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();
    unmount();
  });

  it("lands a sync result on the run's entry after files are reordered", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().reverseFiles();
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0].file.name).toBe("b.mp4");
    expect(useFileStore.getState().entries[0].status).toBe("pending");
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
    });
    unmount();
  });

  it("lands an SSE completion on the run's entry after files are reordered", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().reverseFiles();
      sendSingleFrame({ phase: "complete", percent: 100, result: RESULT_200 });
    });

    expect(useFileStore.getState().entries[0].file.name).toBe("b.mp4");
    expect(useFileStore.getState().entries[0].status).toBe("pending");
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
    });
    unmount();
  });

  it("fails the run's entry after files are reordered on a sync error", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().reverseFiles();
      xhrs[0].onerror?.();
    });

    expect(useFileStore.getState().entries[0].status).toBe("pending");
    expect(useFileStore.getState().entries[1].status).toBe("failed");
    unmount();
  });

  it("fails the run's entry after files are reordered on an SSE failed frame", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().reverseFiles();
      sendSingleFrame({ phase: "failed", percent: 0, error: "boom" });
    });

    expect(useFileStore.getState().entries[0].status).toBe("pending");
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: "Processing failed",
    });
    unmount();
  });

  it("does not fail a replacement file when the earlier run errors after setFiles", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().setFiles([fileB]);
      useFileStore.getState().updateEntry(0, { status: "processing" });
      xhrs[0].onerror?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "processing",
      error: null,
    });
    unmount();
  });

  it("spares a reordered live single run's entry when a second start throws before claim", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });
    act(() => {
      xhrs[0].upload.onload?.();
      // fileA moves to index 1; fileB is now at index 0 and selected.
      useFileStore.getState().reverseFiles();
      useFileStore.getState().setSelectedIndex(0);
    });

    let armed = true;
    const unsubscribe = useFileStore.subscribe((state) => {
      if (armed && state.entries[0]?.status === "processing") {
        armed = false;
        throw new Error("second start broke");
      }
    });

    try {
      expect(() =>
        act(() => result.current.processFiles([fileB, fileA], { startS: 0, endS: 2 })),
      ).toThrow("second start broke");
    } finally {
      unsubscribe();
    }

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "Something went wrong while tracking this job. Try again.",
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "processing",
      error: null,
    });

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
    });
    unmount();
  });

  it("fails an added file's early-throwing start while sparing a live batch's entries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ canceled: true }))),
    );
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    const fileC = clipFile("c.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    await act(async () => {
      await result.current.processAllFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().addFiles([fileC]);
      useFileStore.getState().setSelectedIndex(2);
    });

    let armed = true;
    const unsubscribe = useFileStore.subscribe((state) => {
      if (armed && state.entries[2]?.status === "processing") {
        armed = false;
        throw new Error("third file start broke");
      }
    });

    try {
      expect(() =>
        act(() => result.current.processFiles([fileA, fileB, fileC], { startS: 0, endS: 2 })),
      ).toThrow("third file start broke");
    } finally {
      unsubscribe();
    }

    expect(useFileStore.getState().entries[0].status).toBe("processing");
    expect(useFileStore.getState().entries[1].status).toBe("processing");
    expect(useFileStore.getState().entries[2]).toMatchObject({
      status: "failed",
      error: "Something went wrong while tracking this job. Try again.",
    });
    unmount();
  });

  it("does not sweep a stranger entry left at processing when a run fails", () => {
    const stranger = clipFile("stranger.mp4");
    const target = clipFile("target.mp4");
    useFileStore.getState().setFiles([stranger, target]);
    // Orphaned at processing by an earlier unmounted run.
    useFileStore.getState().updateEntry(0, { status: "processing" });
    useFileStore.getState().setSelectedIndex(1);

    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([stranger, target], { startS: 0, endS: 2 });
    });

    act(() => {
      sendSingleFrame({ phase: "failed", percent: 0, error: "boom" });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "processing",
      error: null,
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: "Processing failed",
    });
    unmount();
  });

  it.each([
    [
      "a sync error response",
      () => {},
      () => {
        xhrs[0].status = 500;
        xhrs[0].responseText = JSON.stringify({ error: "boom" });
        xhrs[0].onload?.();
      },
    ],
    [
      "a sync 2xx with an invalid body",
      () => {},
      () => {
        xhrs[0].status = 200;
        xhrs[0].responseText = "<html>not json</html>";
        xhrs[0].onload?.();
      },
    ],
    [
      "xhr.onerror mid-upload",
      () => {},
      () => {
        xhrs[0].onerror?.();
      },
    ],
    [
      "xhr.ontimeout mid-upload",
      () => {},
      () => {
        xhrs[0].ontimeout?.();
      },
    ],
    [
      "xhr.onerror after upload",
      () => {
        xhrs[0].upload.onload?.();
      },
      () => {
        xhrs[0].onerror?.();
      },
    ],
    [
      "an SSE failed frame",
      () => {},
      () => {
        sendSingleFrame({ phase: "failed", percent: 0, error: "boom" });
      },
    ],
    [
      "an SSE batch terminal frame",
      () => {},
      () => {
        latestSse().onmessage?.({
          data: JSON.stringify({
            type: "batch",
            jobId: JOB_ID,
            status: "failed",
            totalFiles: 1,
            completedFiles: 1,
            failedFiles: 1,
          }),
        } as MessageEvent);
      },
    ],
  ])(
    "does not write an error or activeJobId onto a reset store on %s (#2622)",
    (_label, prepare, fail) => {
      const fileA = clipFile("a.mp4");
      const fileB = clipFile("b.mp4");
      useFileStore.getState().setFiles([fileA]);
      const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
      act(() => {
        result.current.processFiles([fileA], { startS: 0, endS: 2 });
        prepare();
      });

      act(() => {
        useFileStore.getState().reset();
        useFileStore.getState().setFiles([fileB]);
        fail();
      });

      const state = useFileStore.getState();
      expect(state.error).toBeNull();
      expect(state.processing).toBe(false);
      expect(state.activeJobId).toBeNull();
      expect(state.cancelCurrentJob).toBeNull();
      expect(state.entries[0]).toMatchObject({ status: "pending", error: null });
      expect(result.current.progress.phase).toBe("idle");
      unmount();
    },
  );

  it("does not re-arm activeJobId or stall timer when a 202 arrives after reset (#2622)", () => {
    const fileA = clipFile("a.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().reset();
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });

    const state = useFileStore.getState();
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    expect(state.error).toBeNull();
    expect(latestSse().close).toHaveBeenCalled();
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("does not write an error when the job-evidence timer fires after reset (#2622)", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      useFileStore.getState().reset();
      useFileStore.getState().setFiles([fileB]);
      vi.advanceTimersByTime(30_001);
    });

    const state = useFileStore.getState();
    expect(state.error).toBeNull();
    expect(state.processing).toBe(false);
    expect(state.activeJobId).toBeNull();
    expect(state.entries[0]).toMatchObject({ status: "pending", error: null });
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("does not write Canceled when a cancel 404 resolves after the store was reset (#2622)", async () => {
    let resolveCancel: (res: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveCancel = resolve;
          }),
      ),
    );
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    const cancelPromise = result.current.cancelCurrentJob();
    act(() => {
      useFileStore.getState().reset();
      useFileStore.getState().setFiles([fileB]);
    });

    await act(async () => {
      resolveCancel({ ok: false, status: 404 } as Response);
      await cancelPromise;
    });

    const state = useFileStore.getState();
    expect(state.error).toBeNull();
    expect(state.processing).toBe(false);
    expect(state.entries[0]).toMatchObject({ status: "pending", error: null });
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("stops the elapsed ticker and does not reconnect SSE when visibilitychange precedes reset (#2622)", () => {
    const fileA = clipFile("a.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });
    latestSse().readyState = 2;
    const sourcesBefore = MockEventSource.instances.length;

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      useFileStore.getState().reset();
      vi.advanceTimersByTime(1000);
    });

    expect(MockEventSource.instances).toHaveLength(sourcesBefore);
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("stops the in-flight run, cancels the server job, and clears processing, activeJobId, and lastSavedLibraryFileId when setFiles replaces the file set mid-run (#2242)", () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ canceled: true })));
    vi.stubGlobal("fetch", fetchMock);
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
      useFileStore.getState().setLastSavedLibraryFileId("lib-stale");
    });
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);
    expect(useFileStore.getState().lastSavedLibraryFileId).toBe("lib-stale");

    act(() => {
      useFileStore.getState().setFiles([fileB]);
    });

    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    expect(state.lastSavedLibraryFileId).toBeNull();
    expect(state.error).toBeNull();
    expect(state.entries[0]).toMatchObject({
      file: fileB,
      status: "pending",
      processedUrl: null,
      error: null,
    });
    expect(xhrs[0].abort).toHaveBeenCalled();
    expect(latestSse().close).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/jobs/${JOB_ID}/cancel`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("keeps an uploaded request open across setFiles and cancels when the 202 arrives (#2242)", () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ canceled: true })));
    vi.stubGlobal("fetch", fetchMock);
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
      xhrs[0].upload.onload?.();
    });

    act(() => {
      useFileStore.getState().setFiles([fileB]);
    });

    expect(useFileStore.getState().processing).toBe(false);
    expect(xhrs[0].abort).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.progress.phase).toBe("idle");

    act(() => {
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/jobs/${JOB_ID}/cancel`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(latestSse().close).toHaveBeenCalled();
    unmount();
  });

  it("drops a finished sync result when the target entry's file changes during result landing (#2242)", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    // Swap the entry's file inside the setLastSavedLibraryFileId listener, after
    // xhr.onload's storeWasReset() check has already passed, to directly exercise
    // landSyncResult's entry.file === capturedFile check.
    let swapped = false;
    const unsubscribe = useFileStore.subscribe((state, prev) => {
      if (
        !swapped &&
        prev.lastSavedLibraryFileId === null &&
        state.lastSavedLibraryFileId === "saved-1"
      ) {
        swapped = true;
        useFileStore.getState().updateEntry(0, { file: fileB, status: "pending" });
      }
    });

    try {
      act(() => {
        xhrs[0].status = 200;
        xhrs[0].responseText = JSON.stringify({
          ...RESULT_200,
          savedFileId: "saved-1",
          warning: "clamped",
        });
        xhrs[0].onload?.();
      });
    } finally {
      unsubscribe();
    }

    expect(useFileStore.getState().entries[0]).toMatchObject({
      file: fileB,
      status: "pending",
      processedUrl: null,
      error: null,
    });
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();
    unmount();
  });

  it("drops an SSE completion when the target entry's file changes during result landing (#2242)", () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ canceled: true })));
    vi.stubGlobal("fetch", fetchMock);
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });

    // Also test in-place file replacement before the frame arrives, which stops the run via subscribe.
    act(() => {
      useFileStore.getState().updateEntry(0, { file: fileB, status: "pending" });
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: { ...RESULT_200, savedFileId: "saved-1", warning: "clamped" },
      });
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      file: fileB,
      status: "pending",
      processedUrl: null,
      error: null,
    });
    expect(useFileStore.getState().lastSavedLibraryFileId).toBeNull();
    expect(result.current.resultPayload).toBeNull();
    expect(result.current.warning).toBeNull();
    unmount();
  });

  it("does not start a run or overwrite a replacement file when processFiles is called with a stale file array (#2242)", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));

    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    expect(xhrs).toHaveLength(0);
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().entries[0]).toMatchObject({
      file: fileB,
      status: "pending",
      processedUrl: null,
    });
    unmount();
  });

  it("matches the uploaded file's entry when selectedIndex points at another file (#2242)", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    useFileStore.getState().setSelectedIndex(1);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));

    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    expect(useFileStore.getState().entries[0].status).toBe("processing");
    expect(useFileStore.getState().entries[1].status).toBe("pending");

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      file: fileA,
      status: "completed",
      processedUrl: RESULT_200.downloadUrl,
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      file: fileB,
      status: "pending",
      processedUrl: null,
    });
    unmount();
  });

  it("stops a multi-file combining tool run when any of its input files is removed mid-run (#2242)", () => {
    const fileA = new File([new ArrayBuffer(64)], "a.pdf", { type: "application/pdf" });
    const fileB = new File([new ArrayBuffer(64)], "b.pdf", { type: "application/pdf" });
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("merge-pdf"));

    act(() => {
      result.current.processFiles([fileA, fileB], {});
    });
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      // Remove the non-selected second PDF while merge-pdf is running.
      useFileStore.getState().removeFile(1);
    });

    expect(useFileStore.getState().processing).toBe(false);
    expect(xhrs[0].abort).toHaveBeenCalled();

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify(RESULT_200);
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
    unmount();
  });

  it("does not write an earlier run's error onto the store after setFiles replaced the file set (#2242)", () => {
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA], { startS: 0, endS: 2 });
    });

    act(() => {
      useFileStore.getState().setFiles([fileB]);
      useFileStore.getState().updateEntry(0, { status: "processing" });
      useFileStore.getState().setProcessing(true);
      xhrs[0].onerror?.();
    });

    const state = useFileStore.getState();
    expect(state.error).toBeNull();
    expect(state.processing).toBe(true);
    expect(state.entries[0]).toMatchObject({
      file: fileB,
      status: "processing",
      error: null,
    });
    unmount();
  });

  it("stops an async 202 run, cancels the server job, and clears processing and activeJobId when removeFile removes the running entry (#2242)", () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ canceled: true })));
    vi.stubGlobal("fetch", fetchMock);
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);

    act(() => {
      useFileStore.getState().removeFile(0);
    });

    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    expect(state.error).toBeNull();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]).toMatchObject({
      file: fileB,
      status: "pending",
      processedUrl: null,
    });
    expect(xhrs[0].abort).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/jobs/${JOB_ID}/cancel`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("reports a throwing teardown write when removeFile stops a running entry without breaking removeFile (#2242)", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const realSetProcessing = useFileStore.getState().setProcessing;
    vi.spyOn(useFileStore.getState(), "setProcessing").mockImplementation((value) => {
      if (!value) throw new Error("store broke");
      realSetProcessing(value);
    });
    const fileA = clipFile("a.mp4");
    const fileB = clipFile("b.mp4");
    useFileStore.getState().setFiles([fileA, fileB]);
    const { result, unmount } = renderHook(() => useToolProcessor("trim-video"));
    act(() => {
      result.current.processFiles([fileA, fileB], { startS: 0, endS: 2 });
    });

    try {
      expect(() =>
        act(() => {
          useFileStore.getState().removeFile(0);
        }),
      ).not.toThrow();
    } finally {
      useFileStore.setState({ setProcessing: realSetProcessing });
      consoleError.mockRestore();
    }

    expect(useFileStore.getState().entries).toHaveLength(1);
    expectReportedOnce("Ending a tool run after its panel unmounted failed");
    unmount();
  });
});

/**
 * #4470: an AI job waiting behind another one holds the AI pool at zero
 * percent until the worker picks it up. The progress stream's replay of a
 * queued row now carries `queued` and, when the pool can place it, a
 * 1-based `queuePosition`; the hook turns that into a stage line so the
 * panel says why nothing is moving.
 */
describe("useToolProcessor queued AI job (#4470)", () => {
  function startUpscaleRun() {
    const file = new File([new ArrayBuffer(64)], "photo.webp", { type: "image/webp" });
    useFileStore.getState().setFiles([file]);
    const hook = renderHook(() => useToolProcessor("upscale"));
    act(() => {
      hook.result.current.processFiles([file], { scale: 2, faceEnhance: true });
    });
    return hook;
  }

  it("shows the queue position the server reports", () => {
    const { result, unmount } = startUpscaleRun();

    act(() => sendSingleFrame({ phase: "processing", percent: 0, queued: true, queuePosition: 2 }));

    expect(result.current.progress).toMatchObject({
      phase: "processing",
      stage: format(en.tools.processing.queuedPosition.other, { count: 2 }),
    });
    unmount();
  });

  it("shows a plain queued state when the server has no position", () => {
    const { result, unmount } = startUpscaleRun();

    act(() => sendSingleFrame({ phase: "processing", percent: 0, queued: true }));

    expect(result.current.progress).toMatchObject({
      phase: "processing",
      stage: en.tools.processing.queuedWaiting,
    });
    unmount();
  });
});
