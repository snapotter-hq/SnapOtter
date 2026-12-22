// @vitest-environment jsdom

import { en, FILE_NOTES_ALL_FILES } from "@snapotter/shared";
import { act, renderHook } from "@testing-library/react";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));

// Lets a test make the batch's unpack throw instead of answering, the way
// the fflate chunk failing to load after a deploy does (#1805; batch-zip.test.ts
// pins that the chunk failure does throw). The real unpack otherwise.
const batchZipState = vi.hoisted(() => ({ unpackThrows: false }));
vi.mock("@/lib/batch-zip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/batch-zip")>();
  return {
    ...actual,
    unpackBatchZip: (...args: Parameters<typeof actual.unpackBatchZip>) =>
      batchZipState.unpackThrows
        ? Promise.reject(new Error("chunk failed to load"))
        : actual.unpackBatchZip(...args),
  };
});

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
  captureHandledError: vi.fn(async () => null),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    formatHeaders: () => new Map<string, string>(),
    translatedCodeMessage: () => undefined,
    serverDetailMessage: (detail: string | undefined, fallback: string) => detail || fallback,
    parseApiError: (body: Record<string, unknown>, status: number, fallback?: string) => {
      const parsed = actual.parseApiError(body, status, fallback);
      if (typeof parsed === "object" || parsed === fallback) return parsed;
      return "error";
    },
  };
});

vi.mock("@/lib/utils", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, generateId: vi.fn(() => "33333333-3333-4333-8333-333333333333") };
});

import { useToolProcessor } from "@/hooks/use-tool-processor";
import { captureHandledError, track } from "@/lib/analytics";
import { generateId } from "@/lib/utils";
import { useFileStore } from "@/stores/file-store";

interface MockXhr {
  status: number;
  responseText: string;
  responseType: string;
  response: unknown;
  timeout: number;
  upload: { onprogress?: unknown; onload?: (() => void) | null };
  onload?: () => void;
  onerror?: (() => void) | null;
  ontimeout?: (() => void) | null;
  open: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  setRequestHeader: ReturnType<typeof vi.fn>;
  getResponseHeader: ReturnType<typeof vi.fn>;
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

const ZIP_NAMES = { "0": "first_resize.png", "1": "second_resize.jpg" } as const;
const ZIP_BYTES = (() => {
  const zip = new AdmZip();
  zip.addFile("first_resize.png", Buffer.from([1, 2, 3, 4]));
  zip.addFile("second_resize.jpg", Buffer.from([5, 6]));
  return new Uint8Array(zip.toBuffer());
})();
const zipBlob = () => new Blob([ZIP_BYTES.slice().buffer], { type: "application/zip" });
const encodedFileResults = () => encodeURIComponent(JSON.stringify(ZIP_NAMES));

function latestSse(): MockEventSource {
  return MockEventSource.instances[MockEventSource.instances.length - 1];
}

function sendBatchFrame(frame: Record<string, unknown>) {
  latestSse().onmessage?.({
    data: JSON.stringify({ type: "batch", jobId: JOB_ID, ...frame }),
  } as MessageEvent);
}

function sendSingleFrame(frame: Record<string, unknown>) {
  latestSse().onmessage?.({
    data: JSON.stringify({ type: "single", jobId: JOB_ID, ...frame }),
  } as MessageEvent);
}

const TERMINAL_RESULT = {
  jobId: JOB_ID,
  downloadUrl: `/api/v1/download/${JOB_ID}/batch-resize-33333333.zip`,
  zipFilename: "batch-resize-33333333.zip",
  fileResults: ZIP_NAMES,
  processedSize: ZIP_BYTES.length,
};

function completedTerminalFrame() {
  return {
    status: "completed",
    totalFiles: 2,
    completedFiles: 2,
    failedFiles: 0,
    errors: [],
    result: TERMINAL_RESULT,
  };
}

beforeEach(() => {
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
        responseType: "",
        response: null,
        timeout: 0,
        upload: {},
        open: vi.fn(),
        send: vi.fn(),
        setRequestHeader: vi.fn(),
        getResponseHeader: vi.fn(() => null),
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
  vi.mocked(track).mockClear();
  vi.mocked(captureHandledError).mockClear();
});

function startBatchRun() {
  const files = [
    new File([new ArrayBuffer(16)], "first.png", { type: "image/png" }),
    new File([new ArrayBuffer(16)], "second.jpg", { type: "image/jpeg" }),
  ];
  useFileStore.getState().setFiles(files);
  const hook = renderHook(() => useToolProcessor("resize"));
  act(() => {
    void hook.result.current.processAllFiles(files, { width: 50 });
  });
  return hook;
}

function startSingleRun() {
  const file = new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" });
  useFileStore.getState().setFiles([file]);
  const hook = renderHook(() => useToolProcessor("trim-video"));
  act(() => {
    hook.result.current.processFiles([file], { startS: 0, endS: 2 });
  });
  return hook;
}

async function settled(check: () => void) {
  await vi.waitFor(check, { timeout: 3_000 });
}

// A batch settles in a promise nobody awaits, so a throw it lets out is an
// unhandled rejection. Takes vitest's listener over until restore() runs.
function captureRejections() {
  const saved = process.listeners("unhandledRejection");
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => {
    rejections.push(reason);
  };
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", onRejection);
  return {
    rejections,
    restore: () => {
      process.off("unhandledRejection", onRejection);
      for (const listener of saved) process.on("unhandledRejection", listener);
    },
  };
}

/**
 * #750: the batch path gets the #722 treatment. A dead POST after the upload
 * finished degrades to the async path; the terminal batch SSE frame carries
 * the durable ZIP's downloadUrl + fileResults, and the client settles the run
 * from that instead of abandoning a batch that keeps running server-side.
 */
describe("useToolProcessor batch recovery (#750)", () => {
  it("settles the happy path from the XHR response ZIP", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[0].status).toBe("completed");
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().batchZipBlob).not.toBeNull();

    unmount();
  });

  it("reports failed_count when a finished batch left a file without a result (#4216)", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results"
          ? encodeURIComponent(JSON.stringify({ "0": ZIP_NAMES["0"] }))
          : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("failed");
    });
    const batchEvents = vi
      .mocked(track)
      .mock.calls.filter(([event]) => event === "batch_processed");
    expect(batchEvents).toHaveLength(1);
    expect(batchEvents[0][1]).toMatchObject({ status: "completed", failed_count: 1 });

    unmount();
  });

  it("ignores the terminal SSE frame while the sync response is still the settling path", async () => {
    const { unmount } = startBatchRun();

    // The finalize publishes the terminal frame before the route streams the
    // ZIP, so in sync mode the frame always precedes the response.
    act(() => {
      xhrs[0].upload.onload?.();
      sendBatchFrame(completedTerminalFrame());
    });
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[0].status).toBe("completed");
    });
    const batchEvents = vi
      .mocked(track)
      .mock.calls.filter(([event]) => event === "batch_processed");
    expect(batchEvents).toHaveLength(1);
    // total_bytes is the sum of the two 16-byte inputs; a completed run
    // carries no failure reason (#1161).
    expect(batchEvents[0][1]).toEqual({
      tool_id: "resize",
      file_count: 2,
      status: "completed",
      total_bytes: 32,
    });

    unmount();
  });

  it("degrades a dead post-upload socket and settles from the terminal frame's download URL", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    // Not an error: the batch is live server-side and tracked via SSE.
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });

    await settled(() => {
      expect(useFileStore.getState().entries[0].status).toBe("completed");
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().batchZipBlob).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(TERMINAL_RESULT.downloadUrl, expect.anything());

    unmount();
  });

  it("labels a failed batch frame with its code, matching the HTTP path (#2207)", () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      sendBatchFrame({
        status: "failed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 2,
        errors: [],
        code: "ENGINE_UNAVAILABLE",
      });
    });

    // The fault is the same one the HTTP path labels with the code; only the
    // channel differs, so PostHog sees one reason for it either way.
    expect(useFileStore.getState().error).toBe("All files failed processing");
    expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
      tool_id: "resize",
      file_count: 2,
      status: "failed",
      reason: "ENGINE_UNAVAILABLE",
      total_bytes: 32,
    });

    unmount();
  });

  it("keeps all-files-failed when a failed batch frame has no code (#2207)", () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      sendBatchFrame({
        status: "failed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 2,
        errors: [],
      });
    });

    expect(useFileStore.getState().error).toBe("All files failed processing");
    expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
      tool_id: "resize",
      file_count: 2,
      status: "failed",
      reason: "all-files-failed",
      total_bytes: 32,
    });

    unmount();
  });

  it("still fails immediately when the socket dies mid-upload", () => {
    const { unmount } = startBatchRun();

    act(() => {
      // No upload.onload: the request body never fully left the browser.
      xhrs[0].onerror?.();
    });

    expect(useFileStore.getState().error).toBe(
      "Processing was interrupted. Retry when reconnected.",
    );
    expect(useFileStore.getState().entries[0].errorCategory).toBe("upload_error");
    expect(useFileStore.getState().entries[1].errorCategory).toBe("upload_error");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("fails immediately when the request times out mid-upload", () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].ontimeout?.();
    });

    expect(useFileStore.getState().error).toBe(
      "The upload timed out. Check your connection or try a smaller file.",
    );
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "The upload timed out. Check your connection or try a smaller file.",
      errorCategory: "timeout",
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: "The upload timed out. Check your connection or try a smaller file.",
      errorCategory: "timeout",
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("keeps a slow batch upload with steady progress past 120s alive and fails when progress stalls for 120s (#3779)", () => {
    vi.useFakeTimers();
    const { result, unmount } = startBatchRun();

    const fireProgress = (xhrIndex: number, loaded: number) => {
      (xhrs[xhrIndex].upload.onprogress as ((e: ProgressEvent) => void) | undefined)?.(
        new ProgressEvent("progress", { lengthComputable: true, loaded, total: 32 }),
      );
    };

    act(() => {
      vi.advanceTimersByTime(60_000);
      fireProgress(0, 8);
      vi.advanceTimersByTime(60_000);
      fireProgress(0, 16);
      vi.advanceTimersByTime(60_000);
      fireProgress(0, 16);
    });

    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(xhrs[0].abort).toHaveBeenCalledOnce();
    expect(useFileStore.getState().error).toBe(
      "The upload timed out. Check your connection or try a smaller file.",
    );
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: "The upload timed out. Check your connection or try a smaller file.",
      errorCategory: "timeout",
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: "The upload timed out. Check your connection or try a smaller file.",
      errorCategory: "timeout",
    });
    expect(useFileStore.getState().processing).toBe(false);

    // Once the final progress event reports the full body sent, the upload
    // stall timer is cleared so a long batch sync wait does not time out.
    act(() => {
      void result.current.processAllFiles(useFileStore.getState().files, { width: 50 });
    });
    act(() => {
      fireProgress(1, 32);
      vi.advanceTimersByTime(240_000);
    });

    expect(xhrs[1].abort).not.toHaveBeenCalled();
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();

    unmount();
  });

  it("surfaces the never-confirmed error when no batch evidence ever arrives", () => {
    vi.useFakeTimers();
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      latestSse().onmessage?.({
        data: JSON.stringify({ type: "heartbeat" }),
      } as MessageEvent);
      vi.advanceTimersByTime(30_001);
    });

    const message =
      "Processing was interrupted and the server never confirmed the job. Retry when reconnected.";
    expect(useFileStore.getState().error).toBe(message);
    expect(useFileStore.getState().entries).toMatchObject([
      { status: "failed", error: message, errorCategory: "upload_error" },
      { status: "failed", error: message, errorCategory: "upload_error" },
    ]);
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("reports an abandoned run on batch_processed with the unconfirmed reason (#945, #1161)", () => {
    vi.useFakeTimers();
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
      latestSse().onmessage?.({
        data: JSON.stringify({ type: "heartbeat" }),
      } as MessageEvent);
      vi.advanceTimersByTime(30_001);
    });

    // The evidence timer ends the run, so it must land in analytics like
    // every other terminal path; a run that vanishes from batch_processed
    // is exactly the failure mode the event exists to count.
    expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
      tool_id: "resize",
      file_count: 2,
      status: "failed",
      reason: "unconfirmed",
      total_bytes: 32,
    });

    unmount();
  });

  it("lets a later single run's evidence timer settle that run, not a stale batch closure", () => {
    vi.useFakeTimers();
    const files = [
      new File([new ArrayBuffer(16)], "first.png", { type: "image/png" }),
      new File([new ArrayBuffer(16)], "second.jpg", { type: "image/jpeg" }),
    ];
    useFileStore.getState().setFiles(files);
    const hook = renderHook(() => useToolProcessor("resize"));
    // Two runs, two ids: the closure guard is what is under test here.
    vi.mocked(generateId)
      .mockReturnValueOnce(JOB_ID)
      .mockReturnValueOnce("44444444-4444-4444-8444-444444444444");

    // A batch run degrades, then the user starts a single run on top of it
    // without the batch ever settling, so the batch closure is stale.
    act(() => {
      void hook.result.current.processAllFiles(files, { width: 50 });
    });
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    act(() => {
      hook.result.current.processFiles([files[0]], { width: 50 });
    });
    act(() => {
      xhrs[1].upload.onload?.();
      xhrs[1].onerror?.();
      vi.advanceTimersByTime(30_001);
    });

    // The single run is the one the timer belongs to: it settles, and the
    // old batch does not get a spurious batch_processed on its behalf.
    const message =
      "Processing was interrupted and the server never confirmed the job. Retry when reconnected.";
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().error).toBe(message);
    expect(useFileStore.getState().entries[0]).toMatchObject({
      status: "failed",
      error: message,
      errorCategory: "upload_error",
    });
    expect(vi.mocked(track)).not.toHaveBeenCalledWith(
      "batch_processed",
      expect.objectContaining({ reason: "unconfirmed" }),
    );

    hook.unmount();
  });

  it("skips the evidence timer when a batch frame already proved the batch exists", () => {
    vi.useFakeTimers();
    const { unmount } = startBatchRun();

    act(() => {
      sendBatchFrame({
        status: "processing",
        totalFiles: 2,
        completedFiles: 0,
        failedFiles: 0,
        errors: [],
      });
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      vi.advanceTimersByTime(120_000);
    });

    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    unmount();
  });

  it("treats a 202 as the async contract and settles from the terminal frame", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 202;
      xhrs[0].onload?.();
    });
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().error).toBeNull();

    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("opens a batch 202 progress stream at the server-issued token URL (#6417)", () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({
        jobId: JOB_ID,
        async: true,
        progressUrl: `/api/v1/jobs/${JOB_ID}/progress?token=batch-cap`,
      });
      xhrs[0].onload?.();
    });

    expect(latestSse().url).toBe(`/api/v1/jobs/${JOB_ID}/progress?token=batch-cap`);

    unmount();
  });

  it("fails the run when the terminal frame reports every file failed", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      sendBatchFrame({
        status: "failed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 2,
        errors: [
          { filename: "first.png", error: "corrupt" },
          { filename: "second.jpg", error: "too large" },
        ],
      });
    });

    await settled(() => {
      expect(useFileStore.getState().error).toBe("All files failed processing");
    });
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  // #1287: a throw while settling from the terminal frame used to be
  // swallowed, leaving a degraded batch at "processing" with no stream and no
  // timer left to end it.
  describe("terminal-frame handler errors (#1287)", () => {
    const HANDLER_FAILURE = "Something went wrong while tracking this job. Try again.";
    const ALL_FAILED_FRAME = {
      status: "failed",
      totalFiles: 2,
      completedFiles: 2,
      failedFiles: 2,
      errors: [],
    };
    const realSetError = useFileStore.getState().setError;
    afterEach(() => {
      useFileStore.setState({ setError: realSetError });
    });

    function degrade() {
      act(() => {
        xhrs[0].upload.onload?.();
        xhrs[0].onerror?.();
      });
    }

    it("fails the run when settling from the terminal frame throws", () => {
      // The hook holds the setError it rendered with, so the spy goes in
      // first; only failRun's write of the frame's own error throws, before
      // the run's teardown. (The entry write can't carry this any more: it
      // runs last and logs instead of throwing, #1778.)
      let thrown = false;
      vi.spyOn(useFileStore.getState(), "setError").mockImplementation((message) => {
        if (!thrown && message === "All files failed processing") {
          thrown = true;
          throw new Error("boom");
        }
        realSetError(message);
      });
      const { unmount } = startBatchRun();
      degrade();

      expect(() =>
        act(() => {
          sendBatchFrame(ALL_FAILED_FRAME);
        }),
      ).toThrow("boom");

      expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
      expect(useFileStore.getState().processing).toBe(false);
      expect(useFileStore.getState().activeJobId).toBeNull();
      expect(useFileStore.getState().entries.map((e) => e.status)).toEqual(["failed", "failed"]);
      expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
        [
          "batch_processed",
          {
            tool_id: "resize",
            file_count: 2,
            status: "failed",
            reason: "frame-handling-failed",
            total_bytes: 32,
          },
        ],
      ]);

      unmount();
    });

    it("reports batch_processed as canceled when a canceled batch fails in the frame handler (#1913)", async () => {
      let thrown = false;
      vi.spyOn(useFileStore.getState(), "setError").mockImplementation((message) => {
        if (!thrown && message === "All files failed processing") {
          thrown = true;
          throw new Error("boom");
        }
        realSetError(message);
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ canceled: true }),
          } as Response),
        ),
      );
      const { result, unmount } = startBatchRun();
      degrade();

      await act(async () => {
        await result.current.cancelCurrentJob();
      });

      expect(() =>
        act(() => {
          sendBatchFrame(ALL_FAILED_FRAME);
        }),
      ).toThrow("boom");

      expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
      expect(useFileStore.getState().processing).toBe(false);
      expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
        [
          "batch_processed",
          {
            tool_id: "resize",
            file_count: 2,
            status: "canceled",
            reason: "canceled",
            total_bytes: 32,
          },
        ],
      ]);

      unmount();
    });

    it("keeps the real outcome when the throw lands after the run settled", async () => {
      const { unmount } = startBatchRun();
      degrade();
      // trackBatch is the last thing failRun does, after finishRun settled.
      vi.mocked(track).mockImplementationOnce(() => {
        throw new Error("analytics broke");
      });

      expect(() =>
        act(() => {
          sendBatchFrame(ALL_FAILED_FRAME);
        }),
      ).toThrow("analytics broke");

      expect(useFileStore.getState().error).toBe("All files failed processing");
      expect(useFileStore.getState().processing).toBe(false);
      // The entries settle before the outcome report, so a throw there can't
      // leave them pulsing behind a settled run (#1778).
      expect(useFileStore.getState().entries.map((e) => e.status)).toEqual(["failed", "failed"]);
      expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
        [
          "batch_processed",
          {
            tool_id: "resize",
            file_count: 2,
            status: "failed",
            reason: "all-files-failed",
            total_bytes: 32,
          },
        ],
      ]);

      unmount();
    });

    it("does not report batch_processed when a superseded batch's hook fails on a single-run frame (#1913)", () => {
      const realUpdateEntry = useFileStore.getState().updateEntry;
      try {
        const { result, unmount } = startBatchRun();
        vi.mocked(generateId).mockReturnValueOnce("44444444-4444-4444-8444-444444444444");
        act(() => {
          result.current.processFiles([useFileStore.getState().entries[0].file], { width: 100 });
        });
        vi.spyOn(useFileStore.getState(), "updateEntry")
          .mockImplementationOnce(() => {
            throw new Error("boom");
          })
          .mockImplementation(realUpdateEntry);

        expect(() =>
          act(() => {
            sendSingleFrame({
              jobId: "44444444-4444-4444-8444-444444444444",
              phase: "complete",
              percent: 100,
              result: {
                jobId: "44444444-4444-4444-8444-444444444444",
                downloadUrl: "/api/v1/download/44444444/first_resize.png",
                originalSize: 16,
                processedSize: 8,
              },
            });
          }),
        ).toThrow("boom");

        expect(useFileStore.getState().error).toBe(HANDLER_FAILURE);
        expect(useFileStore.getState().processing).toBe(false);
        expect(
          vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed"),
        ).toEqual([]);

        unmount();
      } finally {
        useFileStore.setState({ updateEntry: realUpdateEntry });
      }
    });
  });

  it("fails a degraded run when a completed terminal frame has no durable result", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    // Custom batch sub-routes (pdf-to-image, svg-to-raster) emit terminal
    // frames without a result; their ZIP only ever existed on the dead
    // response, so the run cannot be recovered.
    act(() => {
      sendBatchFrame({
        status: "completed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 0,
        errors: [],
      });
    });

    await settled(() => {
      expect(useFileStore.getState().error).toBe(
        "Processing was interrupted. Retry when reconnected.",
      );
    });
    expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
    expect(useFileStore.getState().entries[1].errorCategory).toBe("processing_error");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("fails fast with the right message when the durable ZIP is already gone", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: false, status: 404, blob: () => Promise.resolve(new Blob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });

    // A 404 is deterministic: no retries, no network blame.
    await settled(() => {
      expect(useFileStore.getState().error).toBe(
        "Completed result is no longer available. Run the job again.",
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("gives up after download retries are exhausted", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => Promise.reject(new Error("network down")));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useFileStore.getState().error).toBe(
      "Processing was interrupted. Retry when reconnected.",
    );
    expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
    expect(useFileStore.getState().entries[1].errorCategory).toBe("processing_error");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("degrades a batch 524 whose blob body is not JSON (#1161)", async () => {
    const { unmount } = startBatchRun();

    // Cloudflare answers 524 with an HTML page when the origin holds the
    // batch response past its 100 s limit. The batch keeps running
    // server-side exactly as it does behind an nginx 504, so the client
    // must ride the SSE instead of failing the run.
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 524;
      xhrs[0].response = new Blob(["<html><body>524 A timeout occurred</body></html>"], {
        type: "text/html",
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(vi.mocked(track)).toHaveBeenCalledWith("tool_run_degraded", {
        tool_id: "resize",
        is_batch: true,
        trigger: "http-524",
        had_evidence: false,
      });
    });
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    unmount();
  });

  it("reports the HTTP status as the failure reason when the app answers with an error (#1161)", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 422;
      xhrs[0].response = new Blob([JSON.stringify({ error: "All files failed processing" })], {
        type: "application/json",
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().processing).toBe(false);
    });
    expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
      tool_id: "resize",
      file_count: 2,
      status: "failed",
      reason: "http-422",
      total_bytes: 32,
    });

    unmount();
  });

  it("keeps the server's code on the store error so a panel can offer the next step (#4143)", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 422;
      xhrs[0].response = new Blob(
        [JSON.stringify({ error: "All files failed processing", code: "NO_TEXT_LAYER" })],
        { type: "application/json" },
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().processing).toBe(false);
    });
    expect(useFileStore.getState().errorCode).toBe("NO_TEXT_LAYER");

    unmount();
  });

  it("reports the server's error code as the reason when the body carries one (#1161)", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 503;
      xhrs[0].response = new Blob(
        [JSON.stringify({ error: "Workspace storage limit reached", code: "workspace-cap" })],
        { type: "application/json" },
      );
      xhrs[0].onload?.();
    });

    // A JSON 5xx is the app speaking, never an intermediary: it must fail
    // the run with its message, not degrade, and the code beats the bare
    // status so the cap and the disk floor stay apart in analytics.
    await settled(() => {
      expect(useFileStore.getState().processing).toBe(false);
    });
    expect(useFileStore.getState().error).toBe("error");
    expect(vi.mocked(track)).not.toHaveBeenCalledWith("tool_run_degraded", expect.anything());
    expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
      tool_id: "resize",
      file_count: 2,
      status: "failed",
      reason: "workspace-cap",
      total_bytes: 32,
    });

    unmount();
  });

  it("degrades a batch 502 whose blob body is not JSON", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 502;
      xhrs[0].response = new Blob(["<html><body>502 Bad Gateway</body></html>"], {
        type: "text/html",
      });
      xhrs[0].onload?.();
    });

    // The 5xx body read is async (Blob.text), so the degrade lands a tick
    // later; what must never happen is an error.
    await settled(() => {
      expect(vi.mocked(track)).toHaveBeenCalledWith("tool_run_degraded", {
        tool_id: "resize",
        is_batch: true,
        trigger: "http-502",
        had_evidence: false,
      });
    });
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    unmount();
  });

  it.each([
    ["null", "null"],
    ["a primitive", "true"],
    ["an array", "[1, 2]"],
  ])(
    "fails immediately without degrading when a batch 500 body is valid JSON that parses to %s (#3985)",
    async (_label, jsonBody) => {
      const { unmount } = startBatchRun();

      act(() => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 500;
        xhrs[0].response = new Blob([jsonBody], { type: "application/json" });
        xhrs[0].onload?.();
      });

      await settled(() => {
        expect(useFileStore.getState().processing).toBe(false);
      });
      expect(useFileStore.getState().error).toBe(en.errors.batchFailedWithStatus);
      expect(vi.mocked(track)).not.toHaveBeenCalledWith("tool_run_degraded", expect.anything());
      expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
        tool_id: "resize",
        file_count: 2,
        status: "failed",
        reason: "http-500",
        total_bytes: 32,
      });

      unmount();
    },
  );

  it("recovers through the stall timer when the terminal frame was missed", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      // Evidence first, so the 30s evidence timer never arms and the 300s
      // stall timer is the recovery path under test.
      sendBatchFrame({
        status: "processing",
        totalFiles: 2,
        completedFiles: 1,
        failedFiles: 0,
        errors: [],
      });
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    const sourcesAfterDegrade = MockEventSource.instances.length;

    // The terminal frame never arrives on this source (half-open SSE). The
    // stall timer must force a fresh source, whose server-side replay then
    // delivers the terminal frame.
    act(() => {
      vi.advanceTimersByTime(300_001);
    });
    expect(MockEventSource.instances.length).toBeGreaterThan(sourcesAfterDegrade);
    expect(useFileStore.getState().processing).toBe(true);

    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(useFileStore.getState().entries[0].status).toBe("completed");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("emits tool_run_degraded with batch dimensions on degrade", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    await settled(() => {
      expect(vi.mocked(track)).toHaveBeenCalledWith("tool_run_degraded", {
        tool_id: "resize",
        is_batch: true,
        trigger: "socket",
        had_evidence: false,
      });
    });

    unmount();
  });
});

/**
 * #750 item 2: a gateway that answers 502/504 with a body (nginx/haproxy
 * error pages) after a fully sent upload is an intermediary speaking, not the
 * app. The app's own 5xx always carries a parseable JSON error body and must
 * keep its precise message.
 */
describe("useToolProcessor proxy 5xx degrade (#750)", () => {
  it("degrades a post-upload 502 with an unparseable body", async () => {
    const { unmount } = startSingleRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 502;
      xhrs[0].responseText = "<html><body>502 Bad Gateway</body></html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().activeJobId).toBe(JOB_ID);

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
    expect(useFileStore.getState().processing).toBe(false);

    await settled(() => {
      expect(vi.mocked(track)).toHaveBeenCalledWith("tool_run_degraded", {
        tool_id: "trim-video",
        is_batch: false,
        trigger: "http-502",
        had_evidence: false,
      });
    });

    unmount();
  });

  it("degrades a post-upload 504 with an empty body", () => {
    const { unmount } = startSingleRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 504;
      xhrs[0].responseText = "";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().processing).toBe(true);

    unmount();
  });

  it("keeps the precise error for a 504 with a JSON body (the app spoke)", () => {
    const { unmount } = startSingleRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 504;
      xhrs[0].responseText = JSON.stringify({ error: "Page took too long to load" });
      xhrs[0].onload?.();
    });

    // parseApiError is mocked to "error"; the point is it went through the
    // normal error path instead of degrading.
    expect(useFileStore.getState().error).toBe("error");
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("does not degrade a 502 that arrived before the upload finished", () => {
    const { unmount } = startSingleRun();

    act(() => {
      xhrs[0].status = 502;
      xhrs[0].responseText = "<html>bad gateway</html>";
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().error).toBe(en.errors.processingFailedWithStatus);
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });
});

describe("useToolProcessor batch stale-state reset (#746)", () => {
  it("clears each entry's stale processed state and revokes its blob before uploading", () => {
    const files = [
      new File([new ArrayBuffer(16)], "first.png", { type: "image/png" }),
      new File([new ArrayBuffer(16)], "second.jpg", { type: "image/jpeg" }),
    ];
    useFileStore.getState().setFiles(files);
    // A previous run left a result on the first entry.
    useFileStore.getState().updateEntry(0, {
      processedUrl: "blob:old-result",
      processedPreviewUrl: "/api/v1/download/old/preview.webp",
      processedFilename: "first_old.png",
      processedSize: 4321,
      status: "completed",
    });

    const hook = renderHook(() => useToolProcessor("resize"));
    act(() => {
      void hook.result.current.processAllFiles(files, { width: 50 });
    });

    const entry = useFileStore.getState().entries[0];
    expect(entry.processedUrl).toBeNull();
    expect(entry.processedPreviewUrl).toBeNull();
    expect(entry.processedFilename).toBeNull();
    expect(entry.processedSize).toBeNull();
    expect(entry.status).toBe("processing");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:old-result");

    hook.unmount();
  });

  it("settles entries as failed, not stuck at processing, when a whole-run failure never reaches the ZIP", () => {
    const { unmount } = startBatchRun();

    act(() => {
      // Socket dies mid-upload (no upload.onload): the run fails via failRun
      // without a terminal ZIP. Entries must not stay pulsing at "processing".
      xhrs[0].onerror?.();
    });

    const entries = useFileStore.getState().entries;
    expect(entries[0].status).toBe("failed");
    expect(entries[1].status).toBe("failed");
    expect(entries[0].processedUrl).toBeNull();
    expect(useFileStore.getState().processing).toBe(false);

    unmount();
  });

  it("clears the previous batch's ZIP when a rerun fails (#1806)", async () => {
    const { result, unmount } = startBatchRun();
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });
    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    expect(useFileStore.getState().batchZipBlob).not.toBeNull();
    expect(useFileStore.getState().batchZipFilename).toBe("batch-resize.zip");
    useFileStore.getState().markBatchClaimed();
    expect(useFileStore.getState().batchZipClaimed).toBe(true);

    act(() => {
      void result.current.processAllFiles(useFileStore.getState().files, { width: 50 });
    });
    expect(useFileStore.getState().batchZipBlob).toBeNull();
    expect(useFileStore.getState().batchZipFilename).toBeNull();
    expect(useFileStore.getState().batchZipClaimed).toBe(false);

    act(() => {
      xhrs[1].upload.onload?.();
      xhrs[1].status = 422;
      xhrs[1].response = new Blob([JSON.stringify({ error: "All files failed processing" })], {
        type: "application/json",
      });
      xhrs[1].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().processing).toBe(false);
    });
    expect(useFileStore.getState().batchZipBlob).toBeNull();
    expect(useFileStore.getState().batchZipFilename).toBeNull();
    expect(useFileStore.getState().batchZipClaimed).toBe(false);

    unmount();
  });
});

/**
 * #1292: a batch said nothing per file about what a single run says, so
 * "compress 20 photos to 20 KB" could quietly scale half of them down. The
 * server now sends per-file notes keyed like fileResults; they land on each
 * FileEntry, where the panels and the thumbnail strip read them.
 */
describe("useToolProcessor per-file result notes (#1292)", () => {
  const NOTES = { "1": { resizedTo: { width: 800, height: 600 }, targetKb: 20 } };

  it("puts the sync response's X-File-Notes on the matching entries", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) => {
        if (name === "X-File-Results") return encodedFileResults();
        if (name === "X-File-Notes") return encodeURIComponent(JSON.stringify(NOTES));
        return null;
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    const entries = useFileStore.getState().entries;
    expect(entries[0].resultNotes).toBeNull();
    expect(entries[1].resultNotes).toEqual(NOTES["1"]);

    unmount();
  });

  // #1303: a note every file shares arrives once, so a big batch where Deep
  // Enhance couldn't run anywhere doesn't grow the header per file.
  it("applies a note sent for all files to every entry with a result", async () => {
    const { unmount } = startBatchRun();
    const shared = { [FILE_NOTES_ALL_FILES]: { deepEnhanceSkipped: "unavailable" } };

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) => {
        if (name === "X-File-Results") return encodedFileResults();
        if (name === "X-File-Notes") return encodeURIComponent(JSON.stringify(shared));
        return null;
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    for (const entry of useFileStore.getState().entries) {
      expect(entry.resultNotes).toEqual({ deepEnhanceSkipped: "unavailable" });
    }

    unmount();
  });

  it("takes the notes from the terminal frame when the run settles over SSE", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    act(() => {
      sendBatchFrame({
        ...completedTerminalFrame(),
        result: { ...TERMINAL_RESULT, fileNotes: NOTES },
      });
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    expect(useFileStore.getState().entries[1].resultNotes).toEqual(NOTES["1"]);
    expect(useFileStore.getState().entries[0].resultNotes).toBeNull();

    unmount();
  });

  it("leaves every entry without notes when the server sends none", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    for (const entry of useFileStore.getState().entries) expect(entry.resultNotes).toBeNull();

    unmount();
  });

  it("keeps the results when the notes header is junk, and logs it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) => {
        if (name === "X-File-Results") return encodedFileResults();
        // Parses fine, but isn't a map: it used to throw inside the settle
        // and fail a good batch as "Batch processing failed".
        if (name === "X-File-Notes") return encodeURIComponent("null");
        return null;
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });
    expect(useFileStore.getState().error).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    unmount();
  });

  it("clears every entry's notes when a batch starts", () => {
    const files = [
      new File([new ArrayBuffer(16)], "first.png", { type: "image/png" }),
      new File([new ArrayBuffer(16)], "second.jpg", { type: "image/jpeg" }),
    ];
    useFileStore.getState().setFiles(files);
    useFileStore.getState().updateEntry(1, { resultNotes: { targetMet: false } });
    const { result, unmount } = renderHook(() => useToolProcessor("resize"));

    act(() => {
      void result.current.processAllFiles(files, { width: 50 });
    });

    for (const entry of useFileStore.getState().entries) expect(entry.resultNotes).toBeNull();
    unmount();
  });

  it("records a sync single run's notes on its entry", () => {
    const file = new File([new ArrayBuffer(64)], "photo.jpg", { type: "image/jpeg" });
    useFileStore.getState().setFiles([file]);
    const { result, unmount } = renderHook(() => useToolProcessor("compress"));
    act(() => {
      result.current.processFiles([file], { mode: "targetSize", targetSizeKb: 20 });
    });

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].responseText = JSON.stringify({
        jobId: "server-job",
        downloadUrl: "/api/v1/download/server-job/photo.jpg",
        originalSize: 64,
        processedSize: 20,
        targetKb: 20,
        resizedTo: { width: 800, height: 600 },
      });
      xhrs[0].onload?.();
    });

    expect(useFileStore.getState().entries[0].resultNotes).toEqual({
      targetKb: 20,
      resizedTo: { width: 800, height: 600 },
    });
    unmount();
  });

  it("records a single run's notes on its entry too", () => {
    const { unmount } = startSingleRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 202;
      xhrs[0].responseText = JSON.stringify({ jobId: JOB_ID, async: true });
      xhrs[0].onload?.();
    });
    act(() => {
      sendSingleFrame({
        phase: "complete",
        percent: 100,
        result: {
          jobId: "server-job",
          downloadUrl: "/api/v1/download/server-job/clip.pdf",
          originalSize: 64,
          processedSize: 32,
          targetKb: 100,
          targetMet: false,
        },
      });
    });

    expect(useFileStore.getState().entries[0].status).toBe("completed");
    expect(useFileStore.getState().entries[0].resultNotes).toEqual({
      targetKb: 100,
      targetMet: false,
    });

    unmount();
  });
});

/**
 * #4199: a mixed batch's failed files only had the generic "not found in batch
 * results", because the ZIP result carried names for the successes and nothing
 * for the failures. The server now keys each failure like fileResults, so the
 * entry keeps the tool's reason and code (NO_TEXT_LAYER offers OCR).
 */
describe("useToolProcessor per-file batch failure reasons (#4199)", () => {
  const FAILURE = {
    error: "This PDF has no extractable text layer.",
    code: "NO_TEXT_LAYER",
  };
  const partialResults = () => encodeURIComponent(JSON.stringify({ "0": ZIP_NAMES["0"] }));

  it("puts the sync response's X-File-Errors on the failed entry", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) => {
        if (name === "X-File-Results") return partialResults();
        if (name === "X-File-Errors") {
          return encodeURIComponent(JSON.stringify({ "1": FAILURE }));
        }
        return null;
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("failed");
    });
    const [first, second] = useFileStore.getState().entries;
    expect(first.status).toBe("completed");
    expect(first.error).toBeNull();
    expect(second.error).toBe(FAILURE.error);
    expect(second.errorCode).toBe("NO_TEXT_LAYER");

    unmount();
  });

  it("takes the reasons from the terminal frame when the run settles over SSE", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    act(() => {
      sendBatchFrame({
        ...completedTerminalFrame(),
        result: {
          ...TERMINAL_RESULT,
          fileResults: { "0": ZIP_NAMES["0"] },
          fileErrors: { "1": FAILURE },
        },
      });
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("failed");
    });
    expect(useFileStore.getState().entries[1].error).toBe(FAILURE.error);
    expect(useFileStore.getState().entries[1].errorCode).toBe("NO_TEXT_LAYER");

    unmount();
  });

  it("keeps the generic reason when the header is absent or junk", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) => {
        if (name === "X-File-Results") return partialResults();
        if (name === "X-File-Errors") return "%ZZ";
        return null;
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("failed");
    });
    expect(useFileStore.getState().entries[1].error).toBe(en.errors.fileNotFoundInBatch);
    expect(useFileStore.getState().entries[1].errorCode).toBeNull();
    warn.mockRestore();

    unmount();
  });

  it("drops the previous failure's code when the entry fails again without one", () => {
    useFileStore
      .getState()
      .setFiles([new File([new ArrayBuffer(16)], "scan.pdf", { type: "application/pdf" })]);
    const [entry] = useFileStore.getState().entries;
    useFileStore.getState().updateEntryById(entry.id, {
      status: "failed",
      error: FAILURE.error,
      errorCode: "NO_TEXT_LAYER",
    });
    expect(useFileStore.getState().entries[0].errorCode).toBe("NO_TEXT_LAYER");

    useFileStore.getState().updateEntryById(entry.id, { error: "Something else broke" });
    expect(useFileStore.getState().entries[0].errorCode).toBeNull();
  });
});

/**
 * #1778: a failed batch failed its entries before tearing the run down. That
 * entry write is a store write, and when the store keeps throwing (the #1354
 * case) the throw escaped failRun before setError, finishRun and trackBatch,
 * so the spinner stayed up, the cancel button stayed armed and the run never
 * reached batch_processed. The evidence timer and the cancel 404 return
 * straight into failRun, so nothing else was left to settle it. failRun now
 * ends the run first and fails the entries last, logging instead of throwing:
 * the batch twin of #1698.
 */
describe("useToolProcessor ends a failed batch before failing its entries (#1778)", () => {
  const SETTLE_FAILED_LOG = "Failing the run's entry failed";
  // Zustand copies state on every set, so a spy on getState().updateEntry
  // rides along into later states; put the real action back explicitly.
  const realUpdateEntry = useFileStore.getState().updateEntry;
  let consoleError: ReturnType<typeof vi.spyOn>;
  let entryWritesBroken = false;
  let failedEntryWrites = 0;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    entryWritesBroken = false;
    failedEntryWrites = 0;
    // The batch reads updateEntry once at kickoff, so a swap after that
    // never reaches it. Wrap the action before the run starts and break it
    // once the run is in flight: the store's own write throwing.
    vi.spyOn(useFileStore.getState(), "updateEntry").mockImplementation((index, patch) => {
      if (entryWritesBroken) {
        failedEntryWrites++;
        throw new Error("store broke");
      }
      realUpdateEntry(index, patch);
    });
  });
  afterEach(() => {
    consoleError.mockRestore();
    useFileStore.setState({ updateEntry: realUpdateEntry });
  });

  function breakEntryWrites() {
    entryWritesBroken = true;
  }

  // The upload finished and the socket died: the #750 degrade to async, with
  // the cancel handle armed and the evidence timer running.
  function degrade() {
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState().processing).toBe(true);
    expect(useFileStore.getState().cancelCurrentJob).not.toBeNull();
  }

  function expectRunEnded(message: string, status: "failed" | "canceled", reason: string) {
    expect(useFileStore.getState().processing).toBe(false);
    expect(useFileStore.getState().activeJobId).toBeNull();
    expect(useFileStore.getState().cancelCurrentJob).toBeNull();
    expect(useFileStore.getState().error).toBe(message);
    // The outcome still reaches batch_processed (#1161).
    expect(vi.mocked(track)).toHaveBeenCalledWith("batch_processed", {
      tool_id: "resize",
      file_count: 2,
      status,
      reason,
      total_bytes: 32,
    });
    // The entry write really was attempted and failed, and that is logged,
    // not lost.
    expect(failedEntryWrites).toBeGreaterThan(0);
    expect(consoleError).toHaveBeenCalledWith(
      SETTLE_FAILED_LOG,
      expect.objectContaining({ message: "store broke" }),
    );
    // It reaches Sentry too, once per run, as a constant message with fixed
    // tags: nothing from the entries rides along (#1812).
    const reports = vi
      .mocked(captureHandledError)
      .mock.calls.filter(([e]) => e.message === "Failing a batch run's entries failed");
    expect(reports).toHaveLength(1);
    const [error, tags] = reports[0];
    expect(error).toMatchObject({ name: "SafeError", isSafeMessage: true, kind: "bug" });
    expect(error.cause).toMatchObject({ message: "store broke" });
    expect(tags).toEqual({ error_class: "bug", tool_id: "resize" });
  }

  it("ends the run when the server never confirms it and failing the entries throws", () => {
    vi.useFakeTimers();
    const { unmount } = startBatchRun();
    degrade();
    breakEntryWrites();

    act(() => {
      vi.advanceTimersByTime(30_001);
    });

    expectRunEnded(
      "Processing was interrupted and the server never confirmed the job. Retry when reconnected.",
      "failed",
      "unconfirmed",
    );
    unmount();
  });

  it("ends the run when the cancel finds no job and failing the entries throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response)),
    );
    const { unmount } = startBatchRun();
    degrade();
    breakEntryWrites();

    await act(async () => {
      await useFileStore.getState().cancelCurrentJob?.();
    });

    expectRunEnded("Canceled", "canceled", "canceled");
    // The cancel still stops the upload.
    expect(xhrs[0].abort).toHaveBeenCalled();
    unmount();
  });

  it("keeps the failed frame's code on the store error (#4143)", () => {
    const { unmount } = startBatchRun();
    degrade();

    act(() => {
      sendBatchFrame({
        status: "failed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 2,
        errors: [],
        code: "NO_TEXT_LAYER",
      });
    });

    expect(useFileStore.getState().errorCode).toBe("NO_TEXT_LAYER");
    unmount();
  });

  it("ends the run with the frame's own error when failing the entries throws", () => {
    const { unmount } = startBatchRun();
    degrade();
    breakEntryWrites();

    act(() => {
      sendBatchFrame({
        status: "failed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 2,
        errors: [],
      });
    });

    // The frame's failure, not the generic frame-handling one a throw out of
    // failRun used to fall back to.
    expectRunEnded("All files failed processing", "failed", "all-files-failed");
    unmount();
  });

  it("ends the run when a completed frame has no durable result and failing the entries throws", () => {
    const { unmount } = startBatchRun();
    degrade();
    breakEntryWrites();

    act(() => {
      sendBatchFrame({
        status: "completed",
        totalFiles: 2,
        completedFiles: 2,
        failedFiles: 0,
        errors: [],
      });
    });

    expectRunEnded(
      "Processing was interrupted. Retry when reconnected.",
      "failed",
      "no-durable-result",
    );
    unmount();
  });

  it("ends the run when the durable ZIP is gone and failing the entries throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: false, status: 404, blob: () => Promise.resolve(new Blob()) }),
      ),
    );
    const { unmount } = startBatchRun();
    degrade();
    breakEntryWrites();

    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });

    await settled(() => {
      expect(useFileStore.getState().processing).toBe(false);
    });
    expectRunEnded(
      "Completed result is no longer available. Run the job again.",
      "failed",
      "download-404",
    );
    unmount();
  });

  it("ends the run when the download retries run out and failing the entries throws", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network down"))),
    );
    const { unmount } = startBatchRun();
    degrade();
    breakEntryWrites();

    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });
    // This exit's failRun runs inside the download promise, so before the
    // fix the throw was an unhandled rejection on top of the stuck run.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expectRunEnded(
      "Processing was interrupted. Retry when reconnected.",
      "failed",
      "download-failed",
    );
    unmount();
  });

  it("ends the run when the socket dies mid-upload and failing the entries throws", () => {
    const { unmount } = startBatchRun();
    breakEntryWrites();

    act(() => {
      xhrs[0].onerror?.();
    });

    expectRunEnded("Processing was interrupted. Retry when reconnected.", "failed", "socket");
    unmount();
  });

  it("ends the run when the request times out mid-upload and failing the entries throws", () => {
    const { unmount } = startBatchRun();
    breakEntryWrites();

    act(() => {
      xhrs[0].ontimeout?.();
    });

    expectRunEnded(
      "The upload timed out. Check your connection or try a smaller file.",
      "failed",
      "timeout",
    );
    unmount();
  });

  it("ends the run on an error response when failing the entries throws", async () => {
    const { unmount } = startBatchRun();
    breakEntryWrites();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 422;
      xhrs[0].response = new Blob([JSON.stringify({ error: "All files failed processing" })], {
        type: "application/json",
      });
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().processing).toBe(false);
    });
    expectRunEnded("error", "failed", "http-422");
    unmount();
  });

  it("ends the run when settling the ZIP and then failing the entries both throw", async () => {
    const captured = captureRejections();
    try {
      const { unmount } = startBatchRun();
      breakEntryWrites();

      act(() => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 200;
        xhrs[0].response = zipBlob();
        xhrs[0].getResponseHeader = vi.fn((name: string) =>
          name === "X-File-Results" ? encodedFileResults() : null,
        );
        xhrs[0].onload?.();
      });

      // settleFromZip's own entry write throws first; the settle-failed exit's
      // failRun then has to end the run even though its write throws too. The
      // first throw is our own bug, so it's let out, not swallowed (#1805, #1929).
      await settled(() => {
        expect(captured.rejections).toEqual([expect.objectContaining({ message: "store broke" })]);
      });
      expectRunEnded("Batch processing failed", "failed", "settle-failed");
      unmount();
    } finally {
      captured.restore();
    }
  });

  it("still fails the entries when the teardown itself throws, and lets that throw out", () => {
    vi.useFakeTimers();
    const message =
      "Processing was interrupted and the server never confirmed the job. Retry when reconnected.";
    const realSetError = useFileStore.getState().setError;
    // The hook holds the setError it rendered with, so the spy goes in first.
    vi.spyOn(useFileStore.getState(), "setError").mockImplementation((value) => {
      if (value === message) throw new Error("teardown broke");
      realSetError(value);
    });
    try {
      const { unmount } = startBatchRun();
      degrade();

      expect(() =>
        act(() => {
          vi.advanceTimersByTime(30_001);
        }),
      ).toThrow("teardown broke");

      // The entries settle regardless, instead of pulsing behind a run whose
      // teardown died partway.
      const entries = useFileStore.getState().entries;
      expect(entries).toMatchObject([
        { status: "failed", error: message, errorCategory: "upload_error" },
        { status: "failed", error: message, errorCategory: "upload_error" },
      ]);
      unmount();
    } finally {
      useFileStore.setState({ setError: realSetError });
    }
  });

  it("still fails every entry when the store writes fine", () => {
    vi.useFakeTimers();
    const { unmount } = startBatchRun();
    degrade();

    act(() => {
      vi.advanceTimersByTime(30_001);
    });

    const message =
      "Processing was interrupted and the server never confirmed the job. Retry when reconnected.";
    const entries = useFileStore.getState().entries;
    expect(entries[0]).toMatchObject({
      status: "failed",
      error: message,
      errorCategory: "upload_error",
    });
    expect(entries[1]).toMatchObject({
      status: "failed",
      error: message,
      errorCategory: "upload_error",
    });
    expect(useFileStore.getState().processing).toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
    unmount();
  });
});

/**
 * #1814: a failed batch whose teardown writes throw still ends. Zustand
 * commits a write before its listeners run, so a listener that throws used
 * to stop failRun right after its error write: the run kept its timers, its
 * stream and its job handle, and never reached batch_processed. Every exit
 * through failRun now finishes the run, settles the entries and reports the
 * outcome before the first throw goes on to its caller.
 */
describe("useToolProcessor ends a failed batch whose teardown throws (#1814)", () => {
  const UNCONFIRMED =
    "Processing was interrupted and the server never confirmed the job. Retry when reconnected.";
  let consoleError: ReturnType<typeof vi.spyOn>;
  let unsubscribe: (() => void) | null = null;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    consoleError.mockRestore();
  });

  // Every store write throws once it lands.
  function breakEveryWrite() {
    unsubscribe = useFileStore.subscribe(() => {
      throw new Error("teardown broke");
    });
  }

  // The upload finished and the socket died: the #750 degrade to async.
  function degrade() {
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState().processing).toBe(true);
  }

  function expectRunEnded(message: string, reason: string) {
    unsubscribe?.();
    unsubscribe = null;
    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.error).toBe(message);
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    expect(latestSse().close).toHaveBeenCalled();
    expect(state.entries.map((e) => [e.status, e.error])).toEqual([
      ["failed", message],
      ["failed", message],
    ]);
    const outcomes = vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed");
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0][1]).toMatchObject({ status: "failed", reason });
    // Both entry writes threw; the run reports that once (#1812).
    expect(
      vi
        .mocked(captureHandledError)
        .mock.calls.filter(([e]) => e.message === "Failing a batch run's entries failed"),
    ).toHaveLength(1);
  }

  it("ends the run when the server never confirms it", () => {
    vi.useFakeTimers();
    const { unmount } = startBatchRun();
    degrade();
    breakEveryWrite();

    expect(() =>
      act(() => {
        vi.advanceTimersByTime(30_001);
      }),
    ).toThrow("teardown broke");

    expectRunEnded(UNCONFIRMED, "unconfirmed");
    unmount();
  });

  it("ends the run on a failed terminal frame and keeps the server's message", () => {
    const { unmount } = startBatchRun();
    degrade();
    breakEveryWrite();

    expect(() =>
      act(() => {
        sendBatchFrame({
          status: "failed",
          totalFiles: 2,
          completedFiles: 2,
          failedFiles: 2,
          errors: [],
        });
      }),
    ).toThrow("teardown broke");

    // The run ended through failRun, so the frame handler's own fallback
    // (#1287) leaves the real outcome alone.
    expectRunEnded("All files failed processing", "all-files-failed");
    unmount();
  });

  it("ends the run when the durable ZIP is gone, and lets the throw out", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: false, status: 404, blob: () => Promise.resolve(new Blob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    // The download settles in a promise nobody awaits, so its throw is an
    // unhandled rejection. Take vitest's listener over for the test.
    const saved = process.listeners("unhandledRejection");
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => {
      rejections.push(reason);
    };
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", onRejection);
    try {
      const { unmount } = startBatchRun();
      degrade();
      breakEveryWrite();

      act(() => {
        sendBatchFrame(completedTerminalFrame());
      });

      // The throw must not be swallowed as a failed download attempt: one
      // request, and the throw reaches the global handler.
      await settled(() => {
        expect(rejections).toEqual([expect.objectContaining({ message: "teardown broke" })]);
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectRunEnded("Completed result is no longer available. Run the job again.", "download-404");
      unmount();
    } finally {
      process.off("unhandledRejection", onRejection);
      for (const listener of saved) process.on("unhandledRejection", listener);
    }
  });

  it("leaves a cancel live for another click when its error write throws without landing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response)),
    );
    const realSetError = useFileStore.getState().setError;
    let broken = true;
    // The hook holds the setError it rendered with, so the spy goes in first.
    // The first "Canceled" write throws before it writes anything.
    vi.spyOn(useFileStore.getState(), "setError").mockImplementation((value) => {
      if (broken && value === "Canceled") {
        broken = false;
        throw new Error("store broke");
      }
      realSetError(value);
    });
    try {
      const { result, unmount } = startBatchRun();

      await act(async () => {
        await expect(result.current.cancelCurrentJob()).rejects.toThrow("store broke");
      });

      // Nothing was written, so the run is still live and still cancelable.
      expect(useFileStore.getState().processing).toBe(true);
      expect(useFileStore.getState().cancelCurrentJob).not.toBeNull();

      await act(async () => {
        await useFileStore.getState().cancelCurrentJob?.();
      });

      const state = useFileStore.getState();
      expect(state.processing).toBe(false);
      expect(state.error).toBe("Canceled");
      expect(state.activeJobId).toBeNull();
      expect(state.entries.map((e) => e.status)).toEqual(["failed", "failed"]);
      unmount();
    } finally {
      useFileStore.setState({ setError: realSetError });
    }
  });
});
/**
 * #1805, #1929: a batch whose result ZIP won't unpack used to fail with its
 * cause thrown away. Bytes that won't unpack are the server's (or the
 * transfer's) fault: logged, reported under a constant message without the
 * cause (#1740), failed once without retrying as if the network were at fault,
 * and tracked as "unzip-failed" on both the sync and degraded paths. A throw
 * from our own code while settling fails the run as "settle-failed" and
 * reaches the global handler instead of disappearing. An unreadable
 * X-File-Results header tracks status "failed" with reason "bad-file-results".
 */
describe("useToolProcessor batch ZIP that won't unpack (#1805, #1929)", () => {
  const NOT_A_ZIP = () => new Blob(["not a zip"], { type: "application/zip" });
  let consoleError: ReturnType<typeof vi.spyOn>;
  let captured: ReturnType<typeof captureRejections>;
  const realUpdateEntry = useFileStore.getState().updateEntry;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    captured = captureRejections();
  });
  afterEach(() => {
    captured.restore();
    consoleError.mockRestore();
    // Zustand copies state on every set, so a spy on getState().updateEntry
    // rides along into later states; put the real action back explicitly.
    useFileStore.setState({ updateEntry: realUpdateEntry });
  });

  function respond(response: Blob, fileResultsHeader: string | null = encodedFileResults()) {
    xhrs[0].upload.onload?.();
    xhrs[0].status = 200;
    xhrs[0].response = response;
    xhrs[0].getResponseHeader = vi.fn((name: string) =>
      name === "X-File-Results" ? fileResultsHeader : null,
    );
    xhrs[0].onload?.();
  }

  function degradeAndComplete() {
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    act(() => {
      sendBatchFrame(completedTerminalFrame());
    });
  }

  // Installed before the run starts, because the batch captures updateEntry
  // at kickoff.
  function breakCompletedWrites() {
    vi.spyOn(useFileStore.getState(), "updateEntry").mockImplementation((i, patch) => {
      if (patch.status === "completed") throw new Error("store broke");
      realUpdateEntry(i, patch);
    });
  }

  function expectUnpackReported(status?: number) {
    expect(consoleError).toHaveBeenCalledWith(
      "Batch result ZIP could not be unpacked",
      expect.anything(),
    );
    expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
    const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
    expect(error).toMatchObject({ name: "BatchZipUnreadableError", isSafeMessage: true });
    expect(error.message).toBe("Batch result ZIP could not be unpacked");
    expect(error.cause).toBeUndefined();
    expect((error as { statusCode?: number }).statusCode).toBe(status);
    expect(tags).toEqual({ error_class: "operational", tool_id: "resize" });
  }

  function expectBatchFailed(message: string, reason: string) {
    const state = useFileStore.getState();
    expect(state.error).toBe(message);
    expect(state.processing).toBe(false);
    expect(state.activeJobId).toBeNull();
    expect(state.entries.map((e) => [e.status, e.error])).toEqual([
      ["failed", message],
      ["failed", message],
    ]);
    const outcomes = vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed");
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0][1]).toMatchObject({ status: "failed", reason });
  }

  it("logs and reports a sync answer that won't unpack, and keeps no batch ZIP", async () => {
    const { unmount } = startBatchRun();
    act(() => respond(NOT_A_ZIP()));

    await settled(() => expect(useFileStore.getState().processing).toBe(false));
    expectBatchFailed("Batch processing failed", "unzip-failed");
    expectUnpackReported(200);
    // A ZIP that won't open isn't offered as the batch's download.
    expect(useFileStore.getState().batchZipBlob).toBeNull();
    expect(captured.rejections).toEqual([]);
    unmount();
  });

  it("fails a degraded run once when its durable ZIP won't unpack, without blaming the network", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(NOT_A_ZIP()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();
    degradeAndComplete();

    await settled(() => expect(useFileStore.getState().processing).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectBatchFailed("Batch processing failed", "unzip-failed");
    expectUnpackReported(undefined);
    expect(useFileStore.getState().batchZipBlob).toBeNull();
    expect(captured.rejections).toEqual([]);
    unmount();
  });

  it("still retries a durable download the network dropped, body included, then settles", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network down"))
      // The body breaks mid-transfer: still the network, still retried.
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        blob: () => Promise.reject(new TypeError("body stream broke")),
      })
      .mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) });
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = startBatchRun();
    degradeAndComplete();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(7_000);
    });
    vi.useRealTimers();

    await settled(() => expect(useFileStore.getState().entries[1].status).toBe("completed"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useFileStore.getState().error).toBeNull();
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    unmount();
  });

  it.each([
    ["does not decode", "%ZZ"],
    ["is not JSON", encodeURIComponent("{oops")],
    ["is not an object", encodeURIComponent("[1]")],
  ])(
    "logs, reports and fails the batch on a file-results header that %s (#4081)",
    async (_label, header) => {
      const { unmount } = startBatchRun();
      act(() => respond(zipBlob(), header));

      await settled(() => expect(useFileStore.getState().processing).toBe(false));
      // Only the length: the header holds file names.
      expect(consoleError).toHaveBeenCalledWith("Ignoring unreadable X-File-Results", {
        length: header.length,
      });
      expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
      const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
      expect(error).toMatchObject({
        name: "FileResultsUnreadableError",
        message: "Batch result file map could not be read",
        statusCode: 200,
      });
      expect(error.cause).toBeUndefined();
      expect(tags).toEqual({ error_class: "operational", tool_id: "resize" });
      // An unreadable header is not "no results": the batch fails with the
      // header's own reason instead of blaming every file (#4081).
      expectBatchFailed(en.errors.batchFailed, "bad-file-results");
      // Nothing can be matched to a result, so the ZIP is not offered either.
      expect(useFileStore.getState().batchZipBlob).toBeNull();
      unmount();
    },
  );

  it("reads a missing file-results header as no results, without a report", async () => {
    const { unmount } = startBatchRun();
    act(() => respond(zipBlob(), null));

    await settled(() => expect(useFileStore.getState().processing).toBe(false));
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    // The absent-header half of the distinction #4081 relies on: no results,
    // not a failed batch, and the ZIP stays available.
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().entries.map((e) => e.error)).toEqual([
      "File not found in batch results",
      "File not found in batch results",
    ]);
    expect(useFileStore.getState().batchZipBlob).not.toBeNull();
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
      [
        "batch_processed",
        {
          tool_id: "resize",
          file_count: 2,
          status: "completed",
          failed_count: 2,
          total_bytes: 32,
        },
      ],
    ]);
    unmount();
  });

  it("fails the run on a store throw while settling, and lets the throw out", async () => {
    breakCompletedWrites();
    const { unmount } = startBatchRun();
    act(() => respond(zipBlob()));

    await settled(() =>
      expect(captured.rejections).toEqual([expect.objectContaining({ message: "store broke" })]),
    );
    expectBatchFailed("Batch processing failed", "settle-failed");
    // Our own bug, not a bad answer: it isn't reported as one.
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    // The ZIP itself was fine, so it stays downloadable.
    expect(useFileStore.getState().batchZipBlob).not.toBeNull();
    unmount();
  });

  it("fails a degraded run once on a store throw while settling, and lets the throw out", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    breakCompletedWrites();
    const { unmount } = startBatchRun();
    degradeAndComplete();

    await settled(() =>
      expect(captured.rejections).toEqual([expect.objectContaining({ message: "store broke" })]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectBatchFailed("Batch processing failed", "settle-failed");
    unmount();
  });

  it("keeps a settled batch's outcome when its teardown throws, and lets the throw out", async () => {
    const { unmount } = startBatchRun();
    // Breaks the run's teardown after every entry settled: the write that
    // clears the active job throws once it lands.
    const unsubscribe = useFileStore.subscribe((state, prev) => {
      if (prev.activeJobId && !state.activeJobId) throw new Error("teardown broke");
    });

    try {
      act(() => respond(zipBlob()));

      await settled(() =>
        expect(captured.rejections).toEqual([
          expect.objectContaining({ message: "teardown broke" }),
        ]),
      );
      // Not repainted as a failure: every file did complete. Whether the
      // rest of the teardown still runs after such a throw is #1890.
      expect(useFileStore.getState().error).toBeNull();
      expect(useFileStore.getState().entries.map((e) => e.status)).toEqual([
        "completed",
        "completed",
      ]);
      const outcomes = vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed");
      expect(outcomes.map(([, props]) => (props as { status: string }).status)).not.toContain(
        "failed",
      );
    } finally {
      unsubscribe();
      unmount();
    }
  });
  it("leaves a run canceled while its ZIP unpacked alone when the ZIP turns out bad", async () => {
    let resolveBytes: (bytes: ArrayBuffer) => void = () => {};
    const pendingZip = {
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveBytes = resolve;
        }),
    } as unknown as Blob;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 404,
          json: () => Promise.resolve({ error: "Job not found" }),
        }),
      ),
    );
    const { result, unmount } = startBatchRun();

    act(() => respond(pendingZip));
    // The unpack is waiting on the bytes; the cancel finds no job and ends
    // the run locally.
    await act(async () => {
      await result.current.cancelCurrentJob();
    });
    expect(useFileStore.getState().error).toBe("Canceled");

    await act(async () => {
      resolveBytes(new TextEncoder().encode("not a zip").buffer as ArrayBuffer);
    });
    await settled(() => expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1));

    // The bad ZIP is still reported, but the canceled run keeps its outcome.
    expect(useFileStore.getState().error).toBe("Canceled");
    expect(useFileStore.getState().entries.map((e) => e.error)).toEqual(["Canceled", "Canceled"]);
    await settled(() =>
      expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
        ["batch_processed", expect.objectContaining({ status: "canceled" })],
      ]),
    );
    unmount();
  });

  it("keeps a settled batch's outcome when its teardown throws before the job is cleared", async () => {
    const { unmount } = startBatchRun();
    // Every entry settles, then the teardown's first step throws while the
    // job is still this run's: only the "nothing left at processing" check
    // stands between that throw and repainting the batch as failed.
    latestSse().close.mockImplementationOnce(() => {
      throw new Error("close broke");
    });

    act(() => respond(zipBlob()));

    await settled(() =>
      expect(captured.rejections).toEqual([expect.objectContaining({ message: "close broke" })]),
    );
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().entries.map((e) => e.status)).toEqual([
      "completed",
      "completed",
    ]);
    unmount();
  });

  it("fails the run when the unzip code won't load, without reporting a bad answer", async () => {
    batchZipState.unpackThrows = true;
    try {
      const { unmount } = startBatchRun();
      act(() => respond(zipBlob()));

      await settled(() =>
        expect(captured.rejections).toEqual([
          expect.objectContaining({ message: "chunk failed to load" }),
        ]),
      );
      expectBatchFailed("Batch processing failed", "settle-failed");
      // Ours, not the server's: the global handler gets it, not a
      // malformed-result report.
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
      unmount();
    } finally {
      batchZipState.unpackThrows = false;
    }
  });

  it("fails a degraded run as settle-failed when the unzip code won't load, without reporting a bad answer (#1929)", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(zipBlob()) }),
    );
    vi.stubGlobal("fetch", fetchMock);
    batchZipState.unpackThrows = true;
    try {
      const { unmount } = startBatchRun();
      degradeAndComplete();

      await settled(() =>
        expect(captured.rejections).toEqual([
          expect.objectContaining({ message: "chunk failed to load" }),
        ]),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectBatchFailed("Batch processing failed", "settle-failed");
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
      unmount();
    } finally {
      batchZipState.unpackThrows = false;
    }
  });

  it("reports batch_processed as canceled when a canceled batch answers with an unreadable file-results header (#1929)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ canceled: true }),
        }),
      ),
    );
    const { result, unmount } = startBatchRun();
    await act(async () => {
      await result.current.cancelCurrentJob();
    });

    act(() => respond(zipBlob(), "%ZZ"));

    await settled(() => expect(useFileStore.getState().processing).toBe(false));
    expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
    // The cancel outranks the unreadable header: no batch failure is shown.
    expect(useFileStore.getState().error).toBeNull();
    expect(useFileStore.getState().entries.map((e) => e.error)).toEqual(["Canceled", "Canceled"]);
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed")).toEqual([
      [
        "batch_processed",
        {
          tool_id: "resize",
          file_count: 2,
          status: "canceled",
          reason: "canceled",
          total_bytes: 32,
        },
      ],
    ]);
    unmount();
  });
});
/**
 * #1890: #1814 guarded each write of a canceled run's teardown and the batch
 * failRun, but the other exits still ran clearActiveJob, setError and
 * setProcessing one after another. Zustand commits a write before its
 * listeners run, so a listener that threw on the job-clearing write hid the
 * cancel button and skipped the rest: the run sat at processing with nothing
 * left that could end it, and a batch that settled from its ZIP never
 * reported batch_processed. Each exit now runs every write in its own guard,
 * settles the entries last, and still lets the first throw out.
 */
describe("useToolProcessor ends a run whose exit writes throw (#1890)", () => {
  const INTERRUPTED = "Processing was interrupted. Retry when reconnected.";
  const UNCONFIRMED =
    "Processing was interrupted and the server never confirmed the job. Retry when reconnected.";
  type FileStoreState = ReturnType<typeof useFileStore.getState>;
  let consoleError: ReturnType<typeof vi.spyOn>;
  let unsubscribe: (() => void) | null = null;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    consoleError.mockRestore();
  });

  // Only the write that clears the cancel handle throws, so every write after
  // it has to run anyway.
  function breakJobClear() {
    unsubscribe = useFileStore.subscribe((state: FileStoreState, prev: FileStoreState) => {
      if (prev.activeJobId && !state.activeJobId) throw new Error("teardown broke");
    });
  }

  // Only the error write throws, so the writes after it have to run anyway.
  function breakErrorWrite() {
    unsubscribe = useFileStore.subscribe((state: FileStoreState, prev: FileStoreState) => {
      if (!prev.error && state.error) throw new Error("teardown broke");
    });
  }

  // The upload finished and the socket died: the #722 degrade to async.
  function degrade() {
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });
    expect(useFileStore.getState()).toMatchObject({ processing: true, error: null });
  }

  function expectRunEnded(message: string | null, entryStatus = "failed") {
    unsubscribe?.();
    unsubscribe = null;
    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.error).toBe(message);
    expect(state.activeJobId).toBeNull();
    expect(state.cancelCurrentJob).toBeNull();
    expect(state.entries.length).toBeGreaterThan(0);
    for (const entry of state.entries) {
      expect(entry.status).toBe(entryStatus);
      if (message !== null) expect(entry.error).toBe(message);
    }
    expect(consoleError).toHaveBeenCalledWith(
      "Ending the run failed",
      expect.objectContaining({ message: "teardown broke" }),
    );
  }

  it.each([
    ["the cancel-handle write", () => breakJobClear()],
    ["the error write", () => breakErrorWrite()],
  ])(
    "ends a single run when the server never confirms the job and %s throws",
    (_label, breakWrite) => {
      vi.useFakeTimers();
      const { result, unmount } = startSingleRun();
      degrade();
      breakWrite();

      expect(() => act(() => vi.advanceTimersByTime(30_001))).toThrow("teardown broke");

      expectRunEnded(UNCONFIRMED);
      // The throw left act before React committed the progress reset.
      act(() => {});
      expect(result.current.progress.phase).toBe("idle");
      expect(latestSse().close).toHaveBeenCalled();
      unmount();
    },
  );

  it("ends a single run on a failed frame and shows the fallback", () => {
    const { unmount } = startSingleRun();
    // A sync single run arms no cancel handle; the degrade does.
    degrade();
    breakJobClear();

    // The run ended before the throw reached the frame handler's catch, so
    // its #1287 fallback leaves the shown fallback alone.
    expect(() => act(() => sendSingleFrame({ phase: "failed", error: "server said no" }))).toThrow(
      "teardown broke",
    );

    expectRunEnded("Processing failed");
    unmount();
  });

  it("ends a single run on a terminal batch frame it has no closure for", () => {
    const { unmount } = startSingleRun();
    degrade();
    breakJobClear();

    expect(() =>
      act(() =>
        sendBatchFrame({ status: "failed", totalFiles: 1, completedFiles: 1, failedFiles: 1 }),
      ),
    ).toThrow("teardown broke");

    expectRunEnded(INTERRUPTED);
    unmount();
  });

  it("ends a batch that settles from a good ZIP, reports it, and lets the throw out", async () => {
    const captured = captureRejections();
    try {
      const { unmount } = startBatchRun();
      breakJobClear();

      act(() => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 200;
        xhrs[0].response = zipBlob();
        xhrs[0].getResponseHeader = vi.fn((name: string) =>
          name === "X-File-Results" ? encodedFileResults() : null,
        );
        xhrs[0].onload?.();
      });

      // Every entry settled before the teardown threw, so the throw goes on
      // to the global handler instead of failing the batch.
      await settled(() =>
        expect(captured.rejections).toEqual([
          expect.objectContaining({ message: "teardown broke" }),
        ]),
      );
      expectRunEnded(null, "completed");
      const outcomes = vi.mocked(track).mock.calls.filter(([event]) => event === "batch_processed");
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0][1]).toMatchObject({ status: "completed" });
      unmount();
    } finally {
      captured.restore();
    }
  });
  it("reports a failed batch teardown after a settle error, and rethrows the root cause", async () => {
    batchZipState.unpackThrows = true;
    const captured = captureRejections();
    try {
      const { unmount } = startBatchRun();
      breakJobClear();

      act(() => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 200;
        xhrs[0].response = zipBlob();
        xhrs[0].getResponseHeader = vi.fn((name: string) =>
          name === "X-File-Results" ? encodedFileResults() : null,
        );
        xhrs[0].onload?.();
      });

      // The settle error is the one rethrown; failRun's own break is
      // reported, since nothing else would carry it to Sentry (#1812).
      await settled(() =>
        expect(captured.rejections).toEqual([
          expect.objectContaining({ message: "chunk failed to load" }),
        ]),
      );
      expectRunEnded("Batch processing failed");
      const reports = vi
        .mocked(captureHandledError)
        .mock.calls.filter(
          ([e]) => e.message === "Failing a tool batch after a settle error failed",
        );
      expect(reports).toHaveLength(1);
      expect(reports[0][0].cause).toMatchObject({ message: "teardown broke" });
      expect(reports[0][1]).toEqual({ error_class: "bug", tool_id: "resize" });
      unmount();
    } finally {
      batchZipState.unpackThrows = false;
      captured.restore();
    }
  });
});

describe("useToolProcessor batch entry-identity settle (#944)", () => {
  it("settles batch ZIP results onto the original entries after files are reordered", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      useFileStore.getState().reverseFiles();
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[0].status).toBe("completed");
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });

    const entries = useFileStore.getState().entries;
    expect(entries[0].file.name).toBe("second.jpg");
    expect(entries[0].processedFilename).toBe("second_resize.jpg");
    expect(entries[1].file.name).toBe("first.png");
    expect(entries[1].processedFilename).toBe("first_resize.png");
    unmount();
  });

  it("does not sweep a stranger entry added mid-batch when the batch fails", () => {
    const { unmount } = startBatchRun();
    act(() => {
      useFileStore
        .getState()
        .addFiles([new File([new ArrayBuffer(16)], "stranger.png", { type: "image/png" })]);
      useFileStore.getState().updateEntry(2, { status: "processing" });
      xhrs[0].onerror?.();
    });

    const entries = useFileStore.getState().entries;
    expect(entries[0].status).toBe("failed");
    expect(entries[1].status).toBe("failed");
    expect(entries[2]).toMatchObject({ status: "processing", error: null });
    unmount();
  });

  it("skips a removed entry and settles the remaining batch entry from its original slot", async () => {
    const { unmount } = startBatchRun();

    act(() => {
      useFileStore.getState().removeFile(0);
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[0].status).toBe("completed");
    });

    const entries = useFileStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].file.name).toBe("second.jpg");
    expect(entries[0].processedFilename).toBe("second_resize.jpg");
    unmount();
  });

  it("keeps a settled batch's outcome when teardown throws alongside a stranger processing entry", async () => {
    const captured = captureRejections();
    const { unmount } = startBatchRun();
    act(() => {
      useFileStore
        .getState()
        .addFiles([new File([new ArrayBuffer(16)], "stranger.png", { type: "image/png" })]);
      useFileStore.getState().updateEntry(2, { status: "processing" });
    });

    const unsubscribe = useFileStore.subscribe((state, prev) => {
      if (prev.activeJobId && !state.activeJobId) throw new Error("teardown broke");
    });

    try {
      act(() => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 200;
        xhrs[0].response = zipBlob();
        xhrs[0].getResponseHeader = vi.fn((name: string) =>
          name === "X-File-Results" ? encodedFileResults() : null,
        );
        xhrs[0].onload?.();
      });

      await settled(() =>
        expect(captured.rejections).toEqual([
          expect.objectContaining({ message: "teardown broke" }),
        ]),
      );
      expect(useFileStore.getState().error).toBeNull();
      expect(useFileStore.getState().entries.map((e) => e.status)).toEqual([
        "completed",
        "completed",
        "processing",
      ]);
    } finally {
      unsubscribe();
      captured.restore();
      unmount();
    }
  });

  it.each([
    [
      "a batch error response",
      () => {
        xhrs[0].upload.onload?.();
      },
      () => {
        xhrs[0].status = 422;
        xhrs[0].response = new Blob([JSON.stringify({ error: "All files failed processing" })], {
          type: "application/json",
        });
        xhrs[0].onload?.();
      },
    ],
    [
      "a batch error response whose body read resolves after reset",
      () => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 422;
        xhrs[0].response = new Blob([JSON.stringify({ error: "All files failed processing" })], {
          type: "application/json",
        });
        xhrs[0].onload?.();
      },
      () => {},
    ],
    [
      "batch xhr.onerror mid-upload",
      () => {},
      () => {
        xhrs[0].onerror?.();
      },
    ],
    [
      "batch xhr.ontimeout mid-upload",
      () => {},
      () => {
        xhrs[0].ontimeout?.();
      },
    ],
    [
      "batch SSE terminal failed frame",
      () => {
        xhrs[0].upload.onload?.();
        xhrs[0].status = 202;
        xhrs[0].onload?.();
      },
      () => {
        sendBatchFrame({
          status: "failed",
          totalFiles: 2,
          completedFiles: 2,
          failedFiles: 2,
          errors: [],
        });
      },
    ],
  ])("does not write an error onto a reset store on %s (#2622)", async (_label, prepare, fail) => {
    const { result, unmount } = startBatchRun();
    act(() => {
      prepare();
    });

    act(() => {
      useFileStore.getState().reset();
      useFileStore
        .getState()
        .setFiles([new File([new ArrayBuffer(16)], "fresh.png", { type: "image/png" })]);
      fail();
    });

    await new Promise((r) => setTimeout(r, 20));
    const state = useFileStore.getState();
    expect(state.error).toBeNull();
    expect(state.processing).toBe(false);
    expect(state.activeJobId).toBeNull();
    expect(state.entries[0]).toMatchObject({ status: "pending", error: null });
    expect(result.current.progress.phase).toBe("idle");
    unmount();
  });

  it("does not write an error when the batch job-evidence timer fires after reset (#2622)", () => {
    vi.useFakeTimers();
    const { result, unmount } = startBatchRun();
    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].onerror?.();
    });

    act(() => {
      useFileStore.getState().reset();
      useFileStore
        .getState()
        .setFiles([new File([new ArrayBuffer(16)], "fresh.png", { type: "image/png" })]);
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

  it("stops an in-flight batch, cancels the server job, and drops its ZIP when setFiles replaces the file set without reset (#2242)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ canceled: true })));
    vi.stubGlobal("fetch", fetchMock);
    const { result, unmount } = startBatchRun();

    act(() => {
      xhrs[0].upload.onload?.();
      xhrs[0].status = 202;
      xhrs[0].onload?.();
      useFileStore
        .getState()
        .setFiles([new File([new ArrayBuffer(16)], "replacement.png", { type: "image/png" })]);
    });

    const stateAfterReplace = useFileStore.getState();
    expect(stateAfterReplace.processing).toBe(false);
    expect(stateAfterReplace.activeJobId).toBeNull();
    expect(stateAfterReplace.cancelCurrentJob).toBeNull();
    expect(xhrs[0].abort).toHaveBeenCalled();
    expect(latestSse().close).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/jobs/${JOB_ID}/cancel`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.progress.phase).toBe("idle");

    act(() => {
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await new Promise((r) => setTimeout(r, 20));
    const state = useFileStore.getState();
    expect(state.batchZipBlob).toBeNull();
    expect(state.entries[0]).toMatchObject({
      status: "pending",
      processedUrl: null,
      error: null,
    });
    unmount();
  });

  it("skips a batch entry whose file was replaced in place on both ZIP completion and batch failure (#2242)", async () => {
    const { unmount } = startBatchRun();
    const swappedFile = new File([new ArrayBuffer(16)], "swapped.png", { type: "image/png" });

    act(() => {
      useFileStore.getState().updateEntry(0, { file: swappedFile, status: "pending" });
      xhrs[0].upload.onload?.();
      xhrs[0].status = 200;
      xhrs[0].response = zipBlob();
      xhrs[0].getResponseHeader = vi.fn((name: string) =>
        name === "X-File-Results" ? encodedFileResults() : null,
      );
      xhrs[0].onload?.();
    });

    await settled(() => {
      expect(useFileStore.getState().entries[1].status).toBe("completed");
    });

    const entries = useFileStore.getState().entries;
    expect(entries[0]).toMatchObject({
      file: swappedFile,
      status: "pending",
      processedUrl: null,
      error: null,
    });
    expect(entries[1]).toMatchObject({
      status: "completed",
      processedFilename: "second_resize.jpg",
    });
    unmount();

    // Also verify the failure sweep skips an in-place swapped entry.
    const { unmount: unmountFail } = startBatchRun();
    act(() => {
      useFileStore.getState().updateEntry(0, { file: swappedFile, status: "processing" });
      xhrs[1].onerror?.();
    });

    expect(useFileStore.getState().entries[0]).toMatchObject({
      file: swappedFile,
      status: "processing",
      error: null,
    });
    expect(useFileStore.getState().entries[1]).toMatchObject({
      status: "failed",
      error: "Processing was interrupted. Retry when reconnected.",
    });
    unmountFail();
  });

  it("does not start a batch or overwrite replacement files when processAllFiles is called with a stale file array (#2242)", () => {
    const staleFiles = [
      new File([new ArrayBuffer(16)], "first.png", { type: "image/png" }),
      new File([new ArrayBuffer(16)], "second.jpg", { type: "image/jpeg" }),
    ];
    const currentFiles = [
      new File([new ArrayBuffer(16)], "current-a.png", { type: "image/png" }),
      new File([new ArrayBuffer(16)], "current-b.jpg", { type: "image/jpeg" }),
    ];
    useFileStore.getState().setFiles(currentFiles);
    const { result, unmount } = renderHook(() => useToolProcessor("resize"));

    act(() => {
      void result.current.processAllFiles(staleFiles, { width: 50 });
    });

    expect(xhrs).toHaveLength(0);
    const state = useFileStore.getState();
    expect(state.processing).toBe(false);
    expect(state.batchZipBlob).toBeNull();
    expect(state.entries.map((e) => [e.file, e.status, e.processedUrl])).toEqual([
      [currentFiles[0], "pending", null],
      [currentFiles[1], "pending", null],
    ]);
    unmount();
  });
});
