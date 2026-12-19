// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

import { BarcodeReadSettings } from "@/components/tools/barcode-read-settings";
import { CollageSettings } from "@/components/tools/collage-settings";
import { FaviconSettings } from "@/components/tools/favicon-settings";
import { ImageToPdfSettings } from "@/components/tools/image-to-pdf-settings";
import { StitchSettings } from "@/components/tools/stitch-settings";
import { captureHandledError } from "@/lib/analytics";
import { format } from "@/lib/format";
import { useCollageStore } from "@/stores/collage-store";
import { useFileStore } from "@/stores/file-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

/**
 * Stitch, Collage, Barcode Read, Image to PDF, and Favicon post with their own
 * XHR and read the sync 2xx answer themselves, so nothing in useToolProcessor
 * answers for them (#1795, #3072). These pin the split #1740 and #1734 made
 * for the other callers: a body that isn't a result is the server's fault,
 * fails the run as an invalid response and is reported without any of its
 * text; a throw while landing a good one is ours, ends the run with the
 * tracking message and is rethrown, never reported as a malformed answer.
 */

const NOT_AN_OBJECT = "Tool result body is not a JSON object";
const NO_DOWNLOAD_URL = "Tool result has no download URL";
const NOT_A_BARCODE_RESULT = "Tool result is not a barcode read result";
const MISSING_FIELD = "Tool result is missing a field its tool reads";

/**
 * Stitch and Collage read the job id and both sizes off the answer as well as
 * the URL, and the API always sends all four (#1857). Each of these used to
 * land as a finished run with the size readout gone and nothing reported.
 */
function incompleteBodies(good: Record<string, unknown>): Array<[string, string]> {
  const without = (field: string) => {
    const body = { ...good };
    delete body[field];
    return JSON.stringify(body);
  };
  return [
    ["a download URL alone", JSON.stringify({ downloadUrl: good.downloadUrl })],
    ["no job id", without("jobId")],
    ["a blank job id", JSON.stringify({ ...good, jobId: "" })],
    ["a job id that is not a string", JSON.stringify({ ...good, jobId: 7 })],
    ["no original size", without("originalSize")],
    ["no processed size", without("processedSize")],
    ["a size that is a string", JSON.stringify({ ...good, processedSize: "1500" })],
    ["a size that is null", JSON.stringify({ ...good, originalSize: null })],
    ["a negative size", JSON.stringify({ ...good, processedSize: -1 })],
  ];
}

class FakeXhr {
  static instances: FakeXhr[] = [];

  timeout = 0;
  status = 0;
  responseType = "";
  response: unknown = null;
  responseText = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  upload: { onprogress: unknown; onload: unknown } = { onprogress: null, onload: null };
  url = "";

  constructor() {
    FakeXhr.instances.push(this);
  }

  abort() {}

  open(_method: string, url: string) {
    this.url = url;
  }

  setRequestHeader(_key: string, _value: string) {}

  send(_body: FormData) {}

  respond(status: number, body: unknown) {
    this.respondRaw(status, JSON.stringify(body));
  }

  respondRaw(status: number, text: string) {
    act(() => {
      this.status = status;
      this.responseText = text;
      this.onload?.();
    });
  }

  respondBlob(status: number, blob: Blob) {
    act(() => {
      this.status = status;
      this.response = blob;
      this.onload?.();
    });
  }
}

function image(name: string): File {
  return new File(["png"], name, { type: "image/png" });
}

async function submit(testId: string): Promise<FakeXhr> {
  fireEvent.click(screen.getByTestId(testId));
  await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
  return FakeXhr.instances[0];
}

function expectReported(message: string, toolId: string, statusCode = 200) {
  expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
  const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
  expect(error.message).toBe(message);
  expect(error.cause).toBeUndefined();
  expect((error as { statusCode?: number }).statusCode).toBe(statusCode);
  expect(tags).toEqual({ error_class: "operational", tool_id: toolId });
}

/**
 * Collage lands its result after an await, so a rethrow leaves the click
 * handler as a rejection. Takes that over from vitest until `restore`, so a
 * test can assert on it instead of failing the run. Call `restore` in a
 * finally that starts right after this, or vitest's listener stays gone.
 */
function takeOverUnhandledRejections() {
  const saved = process.listeners("unhandledRejection");
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => {
    rejections.push(reason);
  };
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", onRejection);
  return {
    rejections,
    restore() {
      process.off("unhandledRejection", onRejection);
      for (const listener of saved) process.on("unhandledRejection", listener);
    },
  };
}

/** A body a proxy might send: its text must never reach the report. */
const HTML_BODY = "<html>secret-token</html>";

beforeEach(() => {
  let blobCount = 0;
  stubBlobUrls({ createObjectURL: () => `blob:mock-${++blobCount}` });
  FakeXhr.instances = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.mocked(captureHandledError).mockClear();
  useFileStore.getState().reset();
  useCollageStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useFileStore.getState().reset();
  useCollageStore.getState().reset();
});

describe("stitch: a malformed sync answer apart from our own store write", () => {
  const DOWNLOAD_URL = "/api/v1/download/job-1/stitched.png";
  const GOOD_BODY = {
    jobId: "job-1",
    downloadUrl: DOWNLOAD_URL,
    originalSize: 2000,
    processedSize: 1500,
  };

  beforeEach(() => {
    useFileStore.getState().setFiles([image("one.png"), image("two.png")]);
  });

  it("lands a good result", async () => {
    render(<StitchSettings />);

    (await submit("stitch-submit")).respond(200, GOOD_BODY);

    await waitFor(() => expect(screen.getByTestId("stitch-download")).toBeInTheDocument());
    expect(screen.getByTestId("stitch-download")).toHaveAttribute("href", DOWNLOAD_URL);
    expect(useFileStore.getState().entries[0].processedUrl).toBe(DOWNLOAD_URL);
    expect(useFileStore.getState().processing).toBe(false);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it.each([
    ["a body that does not parse", HTML_BODY, NOT_AN_OBJECT],
    ["a JSON null body", "null", NOT_AN_OBJECT],
    ["an empty object", "{}", NO_DOWNLOAD_URL],
  ])("fails as an invalid response, and reports it, for %s", async (_label, text, message) => {
    render(<StitchSettings />);

    (await submit("stitch-submit")).respondRaw(200, text);

    await waitFor(() => expect(screen.getByText(en.errors.invalidResponse)).toBeInTheDocument());
    expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
    expect(screen.queryByTestId("stitch-download")).not.toBeInTheDocument();
    expect(useFileStore.getState().processing).toBe(false);
    expectReported(message, "stitch");
  });

  it.each(incompleteBodies(GOOD_BODY))(
    "fails as an invalid response, and reports it, for %s (#1857)",
    async (_label, text) => {
      render(<StitchSettings />);

      (await submit("stitch-submit")).respondRaw(200, text);

      await waitFor(() => expect(screen.getByText(en.errors.invalidResponse)).toBeInTheDocument());
      expect(screen.queryByTestId("stitch-download")).not.toBeInTheDocument();
      expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
      expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
      expect(useFileStore.getState().processing).toBe(false);
      expectReported(MISSING_FIELD, "stitch");
    },
  );

  it("lands a result whose output is empty", async () => {
    render(<StitchSettings />);

    (await submit("stitch-submit")).respond(200, { ...GOOD_BODY, processedSize: 0 });

    await waitFor(() => expect(screen.getByTestId("stitch-download")).toBeInTheDocument());
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it("reports the status the answer came with", async () => {
    render(<StitchSettings />);

    (await submit("stitch-submit")).respondRaw(201, "{}");

    await waitFor(() => expect(screen.getByText(en.errors.invalidResponse)).toBeInTheDocument());
    expectReported(NO_DOWNLOAD_URL, "stitch", 201);
  });

  it("reports a malformed body and rethrows the first teardown error when showing the error throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<StitchSettings />);
    const xhr = await submit("stitch-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respondRaw(200, "{}")).toThrow(/^teardown broke$/);
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().entries[0].status).toBe("failed");
      expect(useFileStore.getState().entries[0].error).toBe(en.errors.invalidResponse);
      expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("stitch-submit")).toBeEnabled();
      expectReported(NO_DOWNLOAD_URL, "stitch");
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
  });

  it("ends the run with the tracking message when landing the result throws", async () => {
    render(<StitchSettings />);
    const xhr = await submit("stitch-submit");
    let thrown = false;
    const unsubscribe = useFileStore.subscribe((s) => {
      if (s.entries[0]?.processedUrl && !thrown) {
        thrown = true;
        throw new Error("boom");
      }
    });

    try {
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow("boom");
      await act(async () => {});

      await waitFor(() =>
        expect(screen.getByText(en.errors.jobTrackingFailed)).toBeInTheDocument(),
      );
      expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
      expect(screen.queryByText(en.errors.invalidResponse)).not.toBeInTheDocument();
      expect(useFileStore.getState().processing).toBe(false);
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("rethrows the root cause and reports the teardown failure when ending the run throws too", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<StitchSettings />);
    const xhr = await submit("stitch-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      if (writes === 1) throw new Error("root cause");
      throw new Error(writes === 2 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow(/^root cause$/);
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().entries[0].status).toBe("failed");
      expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
      expect(useFileStore.getState().entries[0].error).toBe(en.errors.jobTrackingFailed);
      expect(useFileStore.getState().entries[0].errorCategory).toBe("processing_error");
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("stitch-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
      const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
      expect(error.message).toBe("Ending a sync tool run after a result handling error failed");
      expect(error.cause).toMatchObject({ message: "teardown broke" });
      expect(tags).toEqual({ error_class: "bug", tool_id: "stitch" });
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
  });

  it("keeps the landed result when clearing processing after a good answer throws", async () => {
    render(<StitchSettings />);
    const xhr = await submit("stitch-submit");
    let thrown = false;
    const unsubscribe = useFileStore.subscribe((s) => {
      if (!s.processing && !thrown) {
        thrown = true;
        throw new Error("settle boom");
      }
    });

    try {
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow(/^settle boom$/);
      await act(async () => {});

      expect(useFileStore.getState().entries[0].status).toBe("completed");
      expect(useFileStore.getState().entries[0].processedUrl).toBe(DOWNLOAD_URL);
      expect(useFileStore.getState().entries[0].error).toBeNull();
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("stitch-download")).toHaveAttribute("href", DOWNLOAD_URL);
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("shows the translated fallback for a failed request, keeping the server's text out of the UI, without reporting it", async () => {
    render(<StitchSettings />);

    (await submit("stitch-submit")).respond(422, { error: "Stitching failed" });

    await waitFor(() => expect(screen.getByText(en.errors.failedWithStatus)).toBeInTheDocument());
    expect(screen.queryByText("Stitching failed")).not.toBeInTheDocument();
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it("keeps the translated fallback and rethrows the first teardown error when failing a non-2xx request throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<StitchSettings />);
    const xhr = await submit("stitch-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respond(422, { error: "Stitching failed" })).toThrow(/^teardown broke$/);
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().entries[0].status).toBe("failed");
      expect(useFileStore.getState().entries[0].error).toBe(en.errors.failedWithStatus);
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("stitch-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
  });
});

describe("collage: a malformed sync answer apart from our own store write", () => {
  const DOWNLOAD_URL = "/api/v1/download/job-1/collage.png";
  const GOOD_BODY = {
    jobId: "job-1",
    downloadUrl: DOWNLOAD_URL,
    originalSize: 2000,
    processedSize: 1500,
  };

  beforeEach(() => {
    useCollageStore.getState().addImages([image("one.png"), image("two.png")]);
  });

  it("lands a good result", async () => {
    render(<CollageSettings />);

    (await submit("collage-submit")).respond(200, GOOD_BODY);

    // The panel keeps the spinner up for a moment before it lands the result.
    await waitFor(() => expect(screen.getByTestId("collage-download")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.getByTestId("collage-download")).toHaveAttribute("href", DOWNLOAD_URL);
    expect(useCollageStore.getState().phase).toBe("result");
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it("clears previous download link and size summary when starting a second run or editing settings (#3217)", async () => {
    render(<CollageSettings />);

    (await submit("collage-submit")).respond(200, GOOD_BODY);

    await waitFor(() => expect(screen.getByTestId("collage-download")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.getByText(/Input total:/i)).toBeInTheDocument();
    expect(screen.getByText(/Collage:/i)).toBeInTheDocument();

    // Editing a setting clears both the download link and the size readout
    act(() => {
      useCollageStore.getState().setGap(16);
    });
    expect(screen.queryByTestId("collage-download")).not.toBeInTheDocument();
    expect(screen.queryByText(/Input total:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Collage:/i)).not.toBeInTheDocument();

    // Run again to restore a completed result, then start a second run that fails
    FakeXhr.instances = [];
    (await submit("collage-submit")).respond(200, GOOD_BODY);
    await waitFor(() => expect(screen.getByTestId("collage-download")).toBeInTheDocument(), {
      timeout: 3000,
    });

    FakeXhr.instances = [];
    const secondXhr = await submit("collage-submit");
    // While the second run is in flight, previous result metadata and UI are cleared
    expect(screen.queryByTestId("collage-download")).not.toBeInTheDocument();
    expect(screen.queryByText(/Input total:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Collage:/i)).not.toBeInTheDocument();
    expect(useCollageStore.getState().resultUrl).toBeNull();
    expect(useCollageStore.getState().resultSize).toBeNull();
    expect(useCollageStore.getState().originalSize).toBeNull();
    expect(useCollageStore.getState().jobId).toBeNull();

    // If the second run fails, stale result link and sizes stay hidden
    secondXhr.respondRaw(500, JSON.stringify({ error: "Server exploded" }));
    await waitFor(() => expect(screen.getByText(en.errors.failedWithStatus)).toBeInTheDocument());
    expect(screen.queryByText("Server exploded")).not.toBeInTheDocument();
    expect(screen.queryByTestId("collage-download")).not.toBeInTheDocument();
    expect(screen.queryByText(/Input total:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Collage:/i)).not.toBeInTheDocument();
  });

  it.each([
    ["a body that does not parse", HTML_BODY, NOT_AN_OBJECT],
    ["a JSON array body", "[]", NOT_AN_OBJECT],
    ["an empty object", "{}", NO_DOWNLOAD_URL],
  ])("fails as an invalid response, and reports it, for %s", async (_label, text, message) => {
    render(<CollageSettings />);

    (await submit("collage-submit")).respondRaw(200, text);

    await waitFor(() => expect(screen.getByText(en.errors.invalidResponse)).toBeInTheDocument());
    expect(screen.queryByTestId("collage-download")).not.toBeInTheDocument();
    expect(useCollageStore.getState().phase).toBe("editing");
    expectReported(message, "collage");
  });

  it.each(incompleteBodies(GOOD_BODY))(
    "fails as an invalid response, and reports it, for %s (#1857)",
    async (_label, text) => {
      render(<CollageSettings />);

      (await submit("collage-submit")).respondRaw(200, text);

      await waitFor(() => expect(screen.getByText(en.errors.invalidResponse)).toBeInTheDocument());
      expect(screen.queryByTestId("collage-download")).not.toBeInTheDocument();
      expect(useCollageStore.getState().phase).toBe("editing");
      expect(useCollageStore.getState().resultUrl).toBeNull();
      expectReported(MISSING_FIELD, "collage");
    },
  );

  it("lands a result whose output is empty", async () => {
    render(<CollageSettings />);

    (await submit("collage-submit")).respond(200, { ...GOOD_BODY, processedSize: 0 });

    await waitFor(() => expect(screen.getByTestId("collage-download")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(useCollageStore.getState().resultSize).toBe(0);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it("reports the status the answer came with", async () => {
    render(<CollageSettings />);

    (await submit("collage-submit")).respondRaw(201, "{}");

    await waitFor(() => expect(screen.getByText(en.errors.invalidResponse)).toBeInTheDocument());
    expectReported(NO_DOWNLOAD_URL, "collage", 201);
  });

  it("ends the run when the progress write on a good answer throws", async () => {
    render(<CollageSettings />);
    const xhr = await submit("collage-submit");
    let thrown = false;
    const unsubscribe = useCollageStore.subscribe((s) => {
      if (s.progress === 100 && !thrown) {
        thrown = true;
        throw new Error("boom");
      }
    });

    try {
      // Before #1795 this throw skipped resolve and reject both, so the run
      // sat at processing for good.
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow("boom");
      await act(async () => {});

      await waitFor(() =>
        expect(screen.getByText(en.errors.jobTrackingFailed)).toBeInTheDocument(),
      );
      expect(useCollageStore.getState().phase).toBe("editing");
      expect(screen.queryByTestId("collage-download")).not.toBeInTheDocument();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("ends the run with the tracking message when landing the result throws", async () => {
    const { rejections, restore } = takeOverUnhandledRejections();
    let unsubscribe = () => {};
    try {
      render(<CollageSettings />);
      const xhr = await submit("collage-submit");
      let thrown = false;
      unsubscribe = useCollageStore.subscribe((s) => {
        if (s.resultUrl && !thrown) {
          thrown = true;
          throw new Error("boom");
        }
      });

      xhr.respond(200, GOOD_BODY);

      await waitFor(
        () => expect(screen.getByText(en.errors.jobTrackingFailed)).toBeInTheDocument(),
        { timeout: 3000 },
      );
      await waitFor(() =>
        expect(rejections).toEqual([expect.objectContaining({ message: "boom" })]),
      );
      expect(screen.queryByText(en.errors.invalidResponse)).not.toBeInTheDocument();
      expect(useCollageStore.getState().phase).toBe("editing");
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      restore();
    }
  });

  it("still rethrows the root cause when ending the run throws too", async () => {
    const { rejections, restore } = takeOverUnhandledRejections();
    let unsubscribe = () => {};
    try {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      render(<CollageSettings />);
      const xhr = await submit("collage-submit");
      // Breaks every write once the result lands: setResult throws the root
      // cause, then the teardown's setError throws again.
      let writes = 0;
      unsubscribe = useCollageStore.subscribe((s) => {
        if (!s.resultUrl) return;
        writes++;
        throw new Error(writes === 1 ? "root cause" : "teardown broke");
      });

      xhr.respond(200, GOOD_BODY);

      await waitFor(
        () => expect(rejections).toEqual([expect.objectContaining({ message: "root cause" })]),
        { timeout: 3000 },
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run after a result handling error failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      // zustand sets the state before its listeners run, so the write landed.
      expect(useCollageStore.getState().error).toBe(en.errors.jobTrackingFailed);
      // The teardown's own throw reaches Sentry once, as a handled error
      // (#1882). The root cause is rethrown, so it isn't reported here.
      expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
      const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
      expect(error.message).toBe("Ending a Collage run after a result handling error failed");
      expect(error.cause).toMatchObject({ message: "teardown broke" });
      expect(tags).toEqual({ error_class: "bug", tool_id: "collage" });
    } finally {
      unsubscribe();
      restore();
    }
  });
});

describe("barcode read: a malformed sync answer apart from our own store write", () => {
  const ANNOTATED_URL = "/api/v1/download/job-1/annotated-photo.png";
  const GOOD_BODY = {
    filename: "photo.png",
    barcodes: [
      {
        type: "QRCode",
        text: "hello-otter",
        position: {
          topLeft: { x: 0, y: 0 },
          topRight: { x: 10, y: 0 },
          bottomLeft: { x: 0, y: 10 },
          bottomRight: { x: 10, y: 10 },
        },
      },
    ],
    annotatedUrl: ANNOTATED_URL,
    previewUrl: ANNOTATED_URL,
  };

  beforeEach(() => {
    useFileStore.getState().setFiles([image("photo.png")]);
  });

  async function settle() {
    await waitFor(() => expect(useFileStore.getState().processing).toBe(false));
  }

  it("lands a good result", async () => {
    render(<BarcodeReadSettings />);

    (await submit("barcode-read-submit")).respond(200, GOOD_BODY);
    await settle();

    expect(screen.getByText("hello-otter")).toBeInTheDocument();
    expect(useFileStore.getState().entries[0].processedUrl).toBe(ANNOTATED_URL);
    expect(useFileStore.getState().error).toBeNull();
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it("lands an answer with nothing found", async () => {
    render(<BarcodeReadSettings />);

    (await submit("barcode-read-submit")).respond(200, {
      filename: "photo.png",
      barcodes: [],
      annotatedUrl: null,
      previewUrl: null,
    });
    await settle();

    expect(screen.getAllByText(en.toolSettings["barcode-read"].noBarcodesFound).length).toBe(2);
    expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
    expect(useFileStore.getState().error).toBeNull();
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it.each([
    ["a body that does not parse", HTML_BODY, NOT_AN_OBJECT],
    ["a JSON string body", '"ok"', NOT_AN_OBJECT],
    ["a JSON array body", "[]", NOT_AN_OBJECT],
    ["an empty object", "{}", NOT_A_BARCODE_RESULT],
    [
      "a filename that is not a string",
      JSON.stringify({ filename: 7, barcodes: [], annotatedUrl: null }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "a barcode with no type",
      JSON.stringify({ filename: "photo.png", barcodes: [{ text: "x" }], annotatedUrl: null }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "a barcode that is null",
      JSON.stringify({ filename: "photo.png", barcodes: [null], annotatedUrl: null }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "a blank annotated image URL",
      JSON.stringify({ filename: "photo.png", barcodes: [], annotatedUrl: "" }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "no annotated image URL at all",
      JSON.stringify({ filename: "photo.png", barcodes: [] }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "a barcode list that is not a list",
      JSON.stringify({ filename: "photo.png", barcodes: "none", annotatedUrl: null }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "a barcode with no text",
      JSON.stringify({ filename: "photo.png", barcodes: [{ type: "QRCode" }], annotatedUrl: null }),
      NOT_A_BARCODE_RESULT,
    ],
    [
      "an annotated image URL that is not one",
      JSON.stringify({ filename: "photo.png", barcodes: [], annotatedUrl: 7 }),
      NOT_A_BARCODE_RESULT,
    ],
  ])("fails as an invalid response, and reports it, for %s", async (_label, text, message) => {
    render(<BarcodeReadSettings />);

    (await submit("barcode-read-submit")).respondRaw(200, text);
    await settle();

    expect(useFileStore.getState().error).toBe(`photo.png: ${en.errors.invalidResponse}`);
    expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
    expectReported(message, "barcode-read");
  });

  it("reports the status the answer came with", async () => {
    render(<BarcodeReadSettings />);

    (await submit("barcode-read-submit")).respondRaw(201, "{}");
    await settle();

    expectReported(NOT_A_BARCODE_RESULT, "barcode-read", 201);
  });

  it("fails the file with the tracking message when landing its result throws", async () => {
    const realUpdateEntry = useFileStore.getState().updateEntry;
    // The panel reads updateEntry off the store when the run starts, and
    // landing the result is the run's first entry write.
    vi.spyOn(useFileStore.getState(), "updateEntry")
      .mockImplementationOnce(() => {
        throw new Error("boom");
      })
      .mockImplementation(realUpdateEntry);
    render(<BarcodeReadSettings />);
    const xhr = await submit("barcode-read-submit");

    try {
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow("boom");
      await act(async () => {});
      await settle();

      expect(useFileStore.getState().error).toBe(`photo.png: ${en.errors.jobTrackingFailed}`);
      expect(useFileStore.getState().error).not.toContain(en.errors.invalidResponse);
      // The barcodes went in before the write that threw: one row, no
      // placeholder row on top of it.
      expect(screen.getAllByText("hello-otter")).toHaveLength(1);
      expect(
        screen.queryByText(en.toolSettings["barcode-read"].noBarcodesFound),
      ).not.toBeInTheDocument();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      useFileStore.setState({ updateEntry: realUpdateEntry });
    }
  });

  describe("over several files", () => {
    beforeEach(() => {
      useFileStore.getState().setFiles([image("one.png"), image("two.png")]);
    });

    /** Answers each file's request in turn, once the panel has sent it. */
    async function answerEach(...answers: Array<(xhr: FakeXhr) => void>) {
      render(<BarcodeReadSettings />);
      fireEvent.click(screen.getByTestId("barcode-read-submit"));
      for (const [i, answer] of answers.entries()) {
        await waitFor(() => expect(FakeXhr.instances).toHaveLength(i + 1));
        answer(FakeXhr.instances[i]);
        await act(async () => {});
      }
      await settle();
    }

    const filesFailed = (count: number) =>
      format(en.toolSettings["barcode-read"].filesFailed, { count, total: 2 });

    it("keeps a good file's result when the other answer is malformed", async () => {
      await answerEach(
        (xhr) => xhr.respond(200, {}),
        (xhr) => xhr.respond(200, { ...GOOD_BODY, filename: "two.png" }),
      );

      expect(useFileStore.getState().error).toBe(filesFailed(1));
      expect(screen.getByText("one.png")).toBeInTheDocument();
      expect(screen.getByText("two.png")).toBeInTheDocument();
      expect(screen.getByText("hello-otter")).toBeInTheDocument();
      expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
      expect(useFileStore.getState().entries[1].processedUrl).toBe(ANNOTATED_URL);
      expectReported(NOT_A_BARCODE_RESULT, "barcode-read");
    });

    it("keeps a row for a malformed answer that comes second", async () => {
      await answerEach(
        (xhr) => xhr.respond(200, { ...GOOD_BODY, filename: "one.png" }),
        (xhr) => xhr.respondRaw(200, HTML_BODY),
      );

      expect(useFileStore.getState().error).toBe(filesFailed(1));
      expect(screen.getByText("one.png")).toBeInTheDocument();
      expect(screen.getByText("two.png")).toBeInTheDocument();
      expectReported(NOT_AN_OBJECT, "barcode-read");
    });

    it("adds no extra row when landing the second file throws", async () => {
      const realUpdateEntry = useFileStore.getState().updateEntry;
      vi.spyOn(useFileStore.getState(), "updateEntry")
        .mockImplementationOnce(realUpdateEntry)
        .mockImplementationOnce(() => {
          throw new Error("boom");
        })
        .mockImplementation(realUpdateEntry);

      try {
        await answerEach(
          (xhr) => xhr.respond(200, { ...GOOD_BODY, filename: "one.png" }),
          (xhr) =>
            expect(() => xhr.respond(200, { ...GOOD_BODY, filename: "two.png" })).toThrow("boom"),
        );

        expect(useFileStore.getState().error).toBe(filesFailed(1));
        expect(screen.getAllByText("hello-otter")).toHaveLength(2);
        expect(
          screen.queryByText(en.toolSettings["barcode-read"].noBarcodesFound),
        ).not.toBeInTheDocument();
        expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
      } finally {
        useFileStore.setState({ updateEntry: realUpdateEntry });
      }
    });

    it("lands each file's annotated image on its own entry when reordered mid-scan (#1114)", async () => {
      render(<BarcodeReadSettings />);
      fireEvent.click(screen.getByTestId("barcode-read-submit"));
      await waitFor(() => expect(FakeXhr.instances).toHaveLength(1));

      // Reorder [one.png, two.png] -> [two.png, one.png] while one.png is in flight.
      act(() => useFileStore.getState().reorderFiles(0, 1));
      FakeXhr.instances[0].respond(200, { ...GOOD_BODY, filename: "one.png" });
      await act(async () => {});

      await waitFor(() => expect(FakeXhr.instances).toHaveLength(2));
      FakeXhr.instances[1].respond(200, {
        ...GOOD_BODY,
        filename: "two.png",
        annotatedUrl: undefined,
      });
      await act(async () => {});
      await settle();

      const { entries } = useFileStore.getState();
      expect(entries[1].file.name).toBe("one.png");
      expect(entries[1].processedUrl).toBe(ANNOTATED_URL);
      expect(entries[0].file.name).toBe("two.png");
      expect(entries[0].processedUrl).toBeNull();
    });
  });

  it("shows the translated fallback for a failed request, keeping the server's text out of the error, without reporting it", async () => {
    render(<BarcodeReadSettings />);

    (await submit("barcode-read-submit")).respond(422, { error: "Barcode detection failed" });
    await settle();

    expect(useFileStore.getState().error).toBe(`photo.png: ${en.errors.failedWithStatus}`);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });
});

describe("image-to-pdf: a malformed sync answer apart from our own store write (#3072)", () => {
  const DOWNLOAD_URL = "/api/v1/download/job-1/images.pdf";
  const GOOD_BODY = {
    jobId: "job-1",
    downloadUrl: DOWNLOAD_URL,
    originalSize: 2000,
    processedSize: 1500,
  };

  beforeEach(() => {
    useFileStore.getState().setFiles([image("page1.png")]);
  });

  it("lands a good result", async () => {
    render(<ImageToPdfSettings />);

    (await submit("image-to-pdf-submit")).respond(200, GOOD_BODY);

    await waitFor(() => expect(screen.getByTestId("image-to-pdf-download")).toBeInTheDocument());
    expect(screen.getByTestId("image-to-pdf-download")).toHaveAttribute("href", DOWNLOAD_URL);
    expect(useFileStore.getState().entries[0].processedUrl).toBe(DOWNLOAD_URL);
    expect(useFileStore.getState().processing).toBe(false);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it.each([
    ["a body that does not parse", HTML_BODY, NOT_AN_OBJECT],
    ["a JSON null body", "null", NOT_AN_OBJECT],
    ["a JSON array body", "[]", NOT_AN_OBJECT],
    ["an empty object", "{}", NO_DOWNLOAD_URL],
    ["a blank download URL", JSON.stringify({ downloadUrl: "" }), NO_DOWNLOAD_URL],
  ])("fails as a parse response error, and reports it, for %s", async (_label, text, message) => {
    render(<ImageToPdfSettings />);

    (await submit("image-to-pdf-submit")).respondRaw(200, text);

    await waitFor(() =>
      expect(
        screen.getByText(en.toolSettings["image-to-pdf"].parseResponseFailed),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("image-to-pdf-download")).not.toBeInTheDocument();
    expect(useFileStore.getState().entries[0].processedUrl).toBeNull();
    expect(useFileStore.getState().processing).toBe(false);
    expectReported(message, "image-to-pdf");
  });

  it("reports the status the answer came with", async () => {
    render(<ImageToPdfSettings />);

    (await submit("image-to-pdf-submit")).respondRaw(201, "{}");

    await waitFor(() =>
      expect(
        screen.getByText(en.toolSettings["image-to-pdf"].parseResponseFailed),
      ).toBeInTheDocument(),
    );
    expectReported(NO_DOWNLOAD_URL, "image-to-pdf", 201);
  });

  it("reports a malformed body and rethrows the first teardown error when showing the error throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ImageToPdfSettings />);
    const xhr = await submit("image-to-pdf-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respondRaw(200, "{}")).toThrow("teardown broke");
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe(
        en.toolSettings["image-to-pdf"].parseResponseFailed,
      );
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("image-to-pdf-submit")).toBeEnabled();
      expectReported(NO_DOWNLOAD_URL, "image-to-pdf");
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
  });

  it("ends the run with the tracking message when landing the result throws", async () => {
    render(<ImageToPdfSettings />);
    const xhr = await submit("image-to-pdf-submit");
    let thrown = false;
    const unsubscribe = useFileStore.subscribe((s) => {
      if (s.entries[0]?.processedUrl && !thrown) {
        thrown = true;
        throw new Error("boom");
      }
    });

    try {
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow("boom");
      await act(async () => {});

      await waitFor(() =>
        expect(screen.getByText(en.errors.jobTrackingFailed)).toBeInTheDocument(),
      );
      expect(
        screen.queryByText(en.toolSettings["image-to-pdf"].parseResponseFailed),
      ).not.toBeInTheDocument();
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("image-to-pdf-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("rethrows the root cause and reports the teardown failure when ending the run throws too", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ImageToPdfSettings />);
    const xhr = await submit("image-to-pdf-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      if (writes === 1) throw new Error("root cause");
      throw new Error(writes === 2 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respond(200, GOOD_BODY)).toThrow("root cause");
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe(en.errors.jobTrackingFailed);
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("image-to-pdf-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
      const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
      expect(error.message).toBe("Ending a sync tool run after a result handling error failed");
      expect(error.cause).toMatchObject({ message: "teardown broke" });
      expect(tags).toEqual({ error_class: "bug", tool_id: "image-to-pdf" });
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
  });

  it("keeps the translated fallback and rethrows the first teardown error when failing a non-2xx request throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = render(<ImageToPdfSettings />);
    const xhr = await submit("image-to-pdf-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respond(422, { error: "PDF creation failed" })).toThrow(/^teardown broke$/);
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe(en.errors.failedWithStatus);
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("image-to-pdf-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
    unmount();
    expect(useFileStore.getState().error).toBe(en.errors.failedWithStatus);
  });

  it("keeps the error and settles processing and busy when onerror or ontimeout teardown writes throw (#3472)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: Array<["onerror" | "ontimeout", string]> = [
      ["onerror", en.toolSettings["image-to-pdf"].networkErrorCreation],
      ["ontimeout", en.toolSettings["image-to-pdf"].requestTimedOut],
    ];

    try {
      for (const [handler, expectedError] of cases) {
        cleanup();
        FakeXhr.instances = [];
        consoleError.mockClear();
        useFileStore.getState().reset();
        useFileStore.getState().setFiles([image("page1.png")]);

        const { unmount } = render(<ImageToPdfSettings />);
        const xhr = await submit("image-to-pdf-submit");
        let writes = 0;
        const unsubscribe = useFileStore.subscribe(() => {
          writes++;
          throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
        });

        try {
          expect(() =>
            act(() => {
              xhr[handler]?.();
            }),
          ).toThrow(/^teardown broke$/);
          await act(async () => {});

          expect(consoleError).toHaveBeenCalledWith(
            "Ending the run failed",
            expect.objectContaining({ message: "teardown broke" }),
          );
          expect(consoleError).toHaveBeenCalledWith(
            "Ending the run failed",
            expect.objectContaining({ message: "later teardown broke" }),
          );
          expect(useFileStore.getState().error).toBe(expectedError);
          expect(useFileStore.getState().processing).toBe(false);
          expect(screen.getByTestId("image-to-pdf-submit")).toBeEnabled();
          expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
        } finally {
          unsubscribe();
        }
        unmount();
        expect(useFileStore.getState().error).toBe(expectedError);
      }
    } finally {
      consoleError.mockRestore();
    }
  });

  it("keeps the error and settles processing and busy when synchronous xhr.send and teardown writes throw (#3472)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const windowErrors: unknown[] = [];
    const onWindowError = (event: ErrorEvent) => {
      event.preventDefault();
      windowErrors.push(event.error);
    };
    window.addEventListener("error", onWindowError);
    let unsubscribe = () => {};
    const sendSpy = vi.spyOn(FakeXhr.prototype, "send").mockImplementationOnce(() => {
      let writes = 0;
      unsubscribe = useFileStore.subscribe(() => {
        writes++;
        throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
      });
      throw new Error("send boom");
    });
    const { unmount } = render(<ImageToPdfSettings />);

    try {
      fireEvent.click(screen.getByTestId("image-to-pdf-submit"));
      await act(async () => {});

      expect(windowErrors).toEqual([expect.objectContaining({ message: "teardown broke" })]);
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe("send boom");
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("image-to-pdf-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      window.removeEventListener("error", onWindowError);
      sendSpy.mockRestore();
      consoleError.mockRestore();
    }
    unmount();
    expect(useFileStore.getState().error).toBe("send boom");
  });
});

describe("favicon: our own store write failure when landing a sync 2xx answer (#3072)", () => {
  const GOOD_BLOB = new Blob(["zip-bytes"], { type: "application/zip" });

  beforeEach(() => {
    useFileStore.getState().setFiles([image("logo.png")]);
  });

  it("lands a good result", async () => {
    render(<FaviconSettings />);

    (await submit("favicon-submit")).respondBlob(200, GOOD_BLOB);

    await waitFor(() => expect(screen.getByTestId("favicon-download")).toBeInTheDocument());
    expect(useFileStore.getState().entries[0].processedUrl).toMatch(/^blob:mock-/);
    expect(useFileStore.getState().processing).toBe(false);
    expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
  });

  it("ends the run with the tracking message when landing the result throws", async () => {
    render(<FaviconSettings />);
    const xhr = await submit("favicon-submit");
    let thrown = false;
    const unsubscribe = useFileStore.subscribe((s) => {
      if (s.entries[0]?.processedUrl && !thrown) {
        thrown = true;
        throw new Error("boom");
      }
    });

    try {
      expect(() => xhr.respondBlob(200, GOOD_BLOB)).toThrow("boom");
      await act(async () => {});

      await waitFor(() =>
        expect(screen.getByText(en.errors.jobTrackingFailed)).toBeInTheDocument(),
      );
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("favicon-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("rethrows the root cause and reports the teardown failure when ending the run throws too", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<FaviconSettings />);
    const xhr = await submit("favicon-submit");
    let writes = 0;
    const unsubscribe = useFileStore.subscribe(() => {
      writes++;
      if (writes === 1) throw new Error("root cause");
      throw new Error(writes === 2 ? "teardown broke" : "later teardown broke");
    });

    try {
      expect(() => xhr.respondBlob(200, GOOD_BLOB)).toThrow("root cause");
      await act(async () => {});

      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe(en.errors.jobTrackingFailed);
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("favicon-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).toHaveBeenCalledTimes(1);
      const [error, tags] = vi.mocked(captureHandledError).mock.calls[0];
      expect(error.message).toBe("Ending a sync tool run after a result handling error failed");
      expect(error.cause).toMatchObject({ message: "teardown broke" });
      expect(tags).toEqual({ error_class: "bug", tool_id: "favicon" });
    } finally {
      unsubscribe();
      consoleError.mockRestore();
    }
  });

  it("revokes the blob URL and settles the run when updateEntryById throws before storing it", async () => {
    const realUpdateEntryById = useFileStore.getState().updateEntryById;
    vi.spyOn(useFileStore.getState(), "updateEntryById")
      .mockImplementationOnce(() => {
        throw new Error("entry write failed");
      })
      .mockImplementation(realUpdateEntryById);
    render(<FaviconSettings />);
    const xhr = await submit("favicon-submit");

    try {
      expect(() => xhr.respondBlob(200, GOOD_BLOB)).toThrow("entry write failed");
      await act(async () => {});

      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-2");
      expect(useFileStore.getState().error).toBe(en.errors.jobTrackingFailed);
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("favicon-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      useFileStore.setState({ updateEntryById: realUpdateEntryById });
    }
  });

  it("keeps the translated fallback and rethrows the first teardown error when a non-2xx onload teardown throws (#3472)", async () => {
    const { rejections, restore } = takeOverUnhandledRejections();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let unsubscribe = () => {};
    let unmount = () => {};
    try {
      ({ unmount } = render(<FaviconSettings />));
      const xhr = await submit("favicon-submit");
      let writes = 0;
      unsubscribe = useFileStore.subscribe(() => {
        writes++;
        throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
      });

      xhr.respondBlob(
        422,
        new Blob([JSON.stringify({ error: "Favicon failed" })], { type: "application/json" }),
      );

      await waitFor(() =>
        expect(rejections).toEqual([expect.objectContaining({ message: "teardown broke" })]),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe(en.toolSettings.favicon.generationFailed);
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("favicon-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      consoleError.mockRestore();
      restore();
    }
    unmount();
    expect(useFileStore.getState().error).toBe(en.toolSettings.favicon.generationFailed);
  });

  it("keeps the error and settles processing and busy when onerror or ontimeout teardown writes throw (#3472)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: Array<["onerror" | "ontimeout", string]> = [
      ["onerror", en.toolSettings.favicon.networkError],
      ["ontimeout", en.toolSettings.favicon.timeout],
    ];

    try {
      for (const [handler, expectedError] of cases) {
        cleanup();
        FakeXhr.instances = [];
        consoleError.mockClear();
        useFileStore.getState().reset();
        useFileStore.getState().setFiles([image("logo.png")]);

        const { unmount } = render(<FaviconSettings />);
        const xhr = await submit("favicon-submit");
        let writes = 0;
        const unsubscribe = useFileStore.subscribe(() => {
          writes++;
          throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
        });

        try {
          expect(() =>
            act(() => {
              xhr[handler]?.();
            }),
          ).toThrow(/^teardown broke$/);
          await act(async () => {});

          expect(consoleError).toHaveBeenCalledWith(
            "Ending the run failed",
            expect.objectContaining({ message: "teardown broke" }),
          );
          expect(consoleError).toHaveBeenCalledWith(
            "Ending the run failed",
            expect.objectContaining({ message: "later teardown broke" }),
          );
          expect(useFileStore.getState().error).toBe(expectedError);
          expect(useFileStore.getState().processing).toBe(false);
          expect(screen.getByTestId("favicon-submit")).toBeEnabled();
          expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
        } finally {
          unsubscribe();
        }
        unmount();
        expect(useFileStore.getState().error).toBe(expectedError);
      }
    } finally {
      consoleError.mockRestore();
    }
  });

  it("keeps the error and settles processing and busy when synchronous xhr.send and teardown writes throw (#3472)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const windowErrors: unknown[] = [];
    const onWindowError = (event: ErrorEvent) => {
      event.preventDefault();
      windowErrors.push(event.error);
    };
    window.addEventListener("error", onWindowError);
    let unsubscribe = () => {};
    const sendSpy = vi.spyOn(FakeXhr.prototype, "send").mockImplementationOnce(() => {
      let writes = 0;
      unsubscribe = useFileStore.subscribe(() => {
        writes++;
        throw new Error(writes === 1 ? "teardown broke" : "later teardown broke");
      });
      throw new Error("send boom");
    });
    const { unmount } = render(<FaviconSettings />);

    try {
      fireEvent.click(screen.getByTestId("favicon-submit"));
      await act(async () => {});

      expect(windowErrors).toEqual([expect.objectContaining({ message: "teardown broke" })]);
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "teardown broke" }),
      );
      expect(consoleError).toHaveBeenCalledWith(
        "Ending the run failed",
        expect.objectContaining({ message: "later teardown broke" }),
      );
      expect(useFileStore.getState().error).toBe("send boom");
      expect(useFileStore.getState().processing).toBe(false);
      expect(screen.getByTestId("favicon-submit")).toBeEnabled();
      expect(vi.mocked(captureHandledError)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      window.removeEventListener("error", onWindowError);
      sendSpy.mockRestore();
      consoleError.mockRestore();
    }
    unmount();
    expect(useFileStore.getState().error).toBe("send boom");
  });
});
