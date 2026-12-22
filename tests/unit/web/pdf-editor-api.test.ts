// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const follow = vi.hoisted(() => ({ followQueuedJob: vi.fn() }));
vi.mock("@/lib/follow-queued-job", async (orig) => ({
  ...(await orig<typeof import("@/lib/follow-queued-job")>()),
  followQueuedJob: follow.followQueuedJob,
}));

import { QueuedJobFailed } from "../../../apps/web/src/lib/follow-queued-job";
import {
  applyEdits,
  createSession,
  deleteSessionOnUnload,
  fetchFontData,
  fontUrl,
  inspectAssetPages,
  inspectPages,
  OPS_FIELD_MAX_BYTES,
  PdfEditorError,
  runOcr,
  uploadAsset,
} from "../../../apps/web/src/lib/pdf-editor/api";

const BASE = "/api/v1/tools/pdf/edit-pdf";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

class FakeXhr {
  static last: FakeXhr | null = null;
  static answer = { status: 200, body: "{}" };
  upload: { onprogress?: (e: unknown) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 0;
  responseText = "";
  method = "";
  url = "";
  sent: FormData | null = null;
  headers: Record<string, string> = {};
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
    FakeXhr.last = this;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body: FormData) {
    this.sent = body;
    this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    queueMicrotask(() => {
      this.status = FakeXhr.answer.status;
      this.responseText = FakeXhr.answer.body;
      this.onload?.();
    });
  }
  abort() {
    this.onabort?.();
  }
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  follow.followQueuedJob.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  FakeXhr.last = null;
});
afterEach(() => vi.unstubAllGlobals());

const inspect = { document: { pageCount: 1 }, pages: [] };

describe("createSession", () => {
  it("posts the file and returns the first inspect, reporting upload progress", async () => {
    FakeXhr.answer = { status: 200, body: JSON.stringify({ sessionId: "s1", inspect }) };
    const progress = vi.fn();
    const out = await createSession(new File(["x"], "a.pdf"), {
      password: "pw",
      fileId: "f1",
      onUploadProgress: progress,
    });
    expect(out).toEqual({ sessionId: "s1", inspect });
    expect(FakeXhr.last?.url).toBe(`${BASE}/session`);
    expect(FakeXhr.last?.sent?.get("password")).toBe("pw");
    expect(FakeXhr.last?.sent?.get("fileId")).toBe("f1");
    expect(progress).toHaveBeenCalledWith(0.25);
  });

  it("follows a 202 job, then reads the inspect result", async () => {
    FakeXhr.answer = { status: 202, body: JSON.stringify({ sessionId: "s1", jobId: "j1" }) };
    follow.followQueuedJob.mockResolvedValue({});
    fetchMock.mockResolvedValue(json(200, { sessionId: "s1", inspect }));
    const out = await createSession(new File(["x"], "a.pdf"));
    expect(follow.followQueuedJob).toHaveBeenCalledWith(
      "j1",
      expect.anything(),
      expect.anything(),
      null,
    );
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/session/s1/inspect-result/j1`);
    expect(out.inspect).toEqual(inspect);
  });

  it("deletes the session when the followed job fails", async () => {
    FakeXhr.answer = { status: 202, body: JSON.stringify({ sessionId: "s1", jobId: "j1" }) };
    follow.followQueuedJob.mockRejectedValue(
      new QueuedJobFailed({ phase: "failed", code: "PDF_DAMAGED" }),
    );
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(createSession(new File(["x"], "a.pdf"))).rejects.toMatchObject({
      code: "PDF_DAMAGED",
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/session/s1`);
    expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
  });

  it.each([
    [400, { error: "x", code: "PASSWORD_REQUIRED" }, "PASSWORD_REQUIRED"],
    [400, { error: "x", code: "WRONG_PASSWORD" }, "WRONG_PASSWORD"],
    [429, { error: "x", code: "SESSION_LIMIT" }, "SESSION_LIMIT"],
    [413, { error: "x", code: "TOO_MANY_PAGES" }, "TOO_MANY_PAGES"],
    [502, "<html>", "HTTP_502"],
  ])("maps a %s answer to a typed error", async (status, body, code) => {
    FakeXhr.answer = {
      status,
      body: typeof body === "string" ? body : JSON.stringify(body),
    };
    const err = await createSession(new File(["x"], "a.pdf")).catch((e) => e);
    expect(err).toBeInstanceOf(PdfEditorError);
    expect(err.code).toBe(code);
    expect(err.status).toBe(status);
  });

  it("rejects with an AbortError when already aborted", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      createSession(new File(["x"], "a.pdf"), { signal: ctrl.signal }),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});

describe("inspectAssetPages", () => {
  it("inspects an asset's pages on the session's serial queue and follows a 202", async () => {
    const releases: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => releases.push(resolve)));
    const base = inspectPages("sa1", 0, 9);
    const asset = inspectAssetPages("sa1", "a1", 0, 1);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    releases[0](json(200, { inspect }));
    await base;
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/session/sa1/assets/a1/inspect?from=0&to=1`);
    releases[1](json(202, { assetId: "a1", jobId: "j7" }));
    follow.followQueuedJob.mockResolvedValue({});
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2][0]).toBe(`${BASE}/session/sa1/inspect-result/j7`);
    releases[2](json(200, { assetId: "a1", inspect }));
    await expect(asset).resolves.toEqual(inspect);
  });
});

describe("inspectPages", () => {
  it("runs one request at a time per session", async () => {
    const releases: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => releases.push(resolve)));
    const first = inspectPages("s1", 0, 9);
    const second = inspectPages("s1", 10, 19);
    const other = inspectPages("s2", 0, 9);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      `${BASE}/session/s1/inspect?from=0&to=9`,
      `${BASE}/session/s2/inspect?from=0&to=9`,
    ]);
    releases[0](json(200, { inspect: { document: null, pages: [{ index: 0 }] } }));
    await expect(first).resolves.toMatchObject({ pages: [{ index: 0 }] });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2][0]).toBe(`${BASE}/session/s1/inspect?from=10&to=19`);
    releases[1](json(200, { inspect }));
    releases[2](json(200, { inspect }));
    await Promise.all([second, other]);
  });

  it("keeps the queue moving after a failure", async () => {
    fetchMock
      .mockResolvedValueOnce(json(500, { error: "boom" }))
      .mockResolvedValueOnce(json(200, { inspect }));
    const a = inspectPages("s3", 0, 1);
    const b = inspectPages("s3", 2, 3);
    await expect(a).rejects.toBeInstanceOf(PdfEditorError);
    await expect(b).resolves.toEqual(inspect);
  });

  it("follows a 202 and reads the result", async () => {
    fetchMock
      .mockResolvedValueOnce(json(202, { jobId: "j9" }))
      .mockResolvedValueOnce(json(200, { sessionId: "s4", inspect }));
    follow.followQueuedJob.mockResolvedValue({});
    await expect(inspectPages("s4", 0, 1)).resolves.toEqual(inspect);
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/session/s4/inspect-result/j9`);
  });

  it("lets a queued task whose signal aborts reject at once, without breaking the order", async () => {
    const releases: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => releases.push(resolve)));
    const first = inspectPages("sq", 0, 1);
    const ctrl = new AbortController();
    const second = inspectPages("sq", 2, 3, ctrl.signal);
    const third = inspectPages("sq", 4, 5);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    ctrl.abort();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    // The third still waits for the first.
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    releases[0](json(200, { inspect }));
    await first;
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/session/sq/inspect?from=4&to=5`);
    releases[1](json(200, { inspect }));
    await third;
  });

  it("maps a 404 on inspect-result to RESULT_GONE", async () => {
    fetchMock
      .mockResolvedValueOnce(json(202, { jobId: "j7" }))
      .mockResolvedValueOnce(json(404, { error: "Result already read or expired" }));
    follow.followQueuedJob.mockResolvedValue({});
    await expect(inspectPages("sg", 0, 1)).rejects.toMatchObject({
      code: "RESULT_GONE",
      status: 404,
    });
  });

  it("cancels a read job best-effort when its follow is aborted", async () => {
    fetchMock
      .mockResolvedValueOnce(json(202, { jobId: "j8" }))
      .mockResolvedValue(new Response("{}", { status: 200 }));
    follow.followQueuedJob.mockRejectedValue(new DOMException("Aborted", "AbortError"));
    const ctrl = new AbortController();
    await expect(inspectPages("sc", 0, 1, ctrl.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.map((c) => c[0])).toContain("/api/v1/jobs/j8/cancel"),
    );
  });

  it("maps a 404 to SESSION_NOT_FOUND", async () => {
    fetchMock.mockResolvedValue(json(404, { error: "Not found" }));
    await expect(inspectPages("s5", 0, 1)).rejects.toMatchObject({
      code: "SESSION_NOT_FOUND",
      status: 404,
    });
  });

  it("reports a network failure as NETWORK", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(inspectPages("s6", 0, 1)).rejects.toMatchObject({ code: "NETWORK" });
  });
});

describe("uploadAsset", () => {
  it("appends kind before the file", async () => {
    fetchMock.mockResolvedValue(json(200, { assetId: "a1" }));
    await expect(uploadAsset("s1", new File(["x"], "i.png"), "image")).resolves.toEqual({
      assetId: "a1",
    });
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect([...form.keys()]).toEqual(["kind", "file"]);
    expect(form.get("kind")).toBe("image");
  });

  it("returns the inspect of an inserted pdf", async () => {
    fetchMock.mockResolvedValue(json(200, { assetId: "a2", inspect }));
    await expect(uploadAsset("s1", new File(["x"], "i.pdf"), "pdf")).resolves.toEqual({
      assetId: "a2",
      inspect,
    });
  });
});

describe("runOcr", () => {
  it("posts the language as JSON", async () => {
    fetchMock.mockResolvedValue(json(200, { ocr: { pages: 1 }, inspect }));
    await runOcr("s1", "eng");
    const init = fetchMock.mock.calls[0][1];
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/session/s1/ocr`);
    expect(init.body).toBe(JSON.stringify({ language: "eng" }));
  });
});

describe("applyEdits", () => {
  const doc = { version: 1, pages: [], objects: [] } as never;

  it("sends small ops as a field and normalizes the result", async () => {
    fetchMock.mockResolvedValue(
      json(200, { downloadUrl: "/api/v1/download/j/a.pdf", savedFileId: "v2", warnings: [] }),
    );
    const out = await applyEdits("s1", doc, { fileId: "f1", saveMode: "overwrite" });
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(typeof form.get("ops")).toBe("string");
    expect(form.get("sessionId")).toBe("s1");
    expect(form.get("fileId")).toBe("f1");
    expect(form.get("saveMode")).toBe("overwrite");
    expect(form.get("clientJobId")).toBeTruthy();
    expect(out).toEqual({
      downloadUrl: "/api/v1/download/j/a.pdf",
      savedFileId: "v2",
      warnings: [],
      replaceSkipped: 0,
      readOnlyFilled: [],
    });
  });

  it("switches ops to a file part past the field limit", async () => {
    fetchMock.mockResolvedValue(json(200, { downloadUrl: "/api/v1/download/j/a.pdf" }));
    const big = { blob: "x".repeat(OPS_FIELD_MAX_BYTES + 10) } as never;
    await applyEdits("s1", big);
    const form = fetchMock.mock.calls[0][1].body as FormData;
    const ops = form.get("ops");
    expect(ops).toBeInstanceOf(Blob);
    expect(await (ops as Blob).text()).toBe(JSON.stringify(big));
    expect(form.has("fileId")).toBe(false);
  });

  it("takes warnings from the completion result of a 202", async () => {
    fetchMock.mockResolvedValue(json(202, { jobId: "j1", progressJobId: "j1" }));
    follow.followQueuedJob.mockImplementation(async (_id, _sig, onProgress) => {
      onProgress(50);
      return {
        downloadUrl: "/api/v1/download/j1/a.pdf",
        warnings: [{ code: "FONT_FALLBACK", objectId: null, message: "m" }],
        replaceSkipped: 2,
        readOnlyFilled: ["f"],
      };
    });
    const onProgress = vi.fn();
    const out = await applyEdits("s1", doc, { onProgress });
    expect(onProgress).toHaveBeenCalledWith(50);
    expect(out.warnings).toHaveLength(1);
    expect(out.replaceSkipped).toBe(2);
    expect(out.readOnlyFilled).toEqual(["f"]);
  });

  it("rejects a result with no download url", async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await expect(applyEdits("s1", doc)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("maps coded 400s", async () => {
    fetchMock.mockResolvedValue(json(400, { error: "x", code: "ASSET_MISSING" }));
    await expect(applyEdits("s1", doc)).rejects.toMatchObject({
      code: "ASSET_MISSING",
      status: 400,
    });
  });
});

describe("PdfEditorError 404s", () => {
  it("does not call a createSession 404 a missing session", async () => {
    FakeXhr.answer = { status: 404, body: "{}" };
    await expect(createSession(new File(["x"], "a.pdf"))).rejects.toMatchObject({
      code: "HTTP_404",
    });
  });
});

describe("fontUrl", () => {
  it("builds the font route", () => {
    expect(fontUrl("noto-sans", "regular")).toBe(`${BASE}/fonts/noto-sans/regular`);
  });
});

describe("fetchFontData", () => {
  it("returns the font bytes, null for a font the server lacks, and throws on other errors", async () => {
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const data = await fetchFontData("noto-sans", "bold");
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/fonts/noto-sans/bold`);
    expect(new Uint8Array(data as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    fetchMock.mockResolvedValueOnce(json(404, { error: "Font not installed" }));
    expect(await fetchFontData("noto-serif", "regular")).toBeNull();
    fetchMock.mockResolvedValueOnce(json(500, {}));
    await expect(fetchFontData("noto-serif", "regular")).rejects.toMatchObject({
      code: "HTTP_500",
    });
  });
});

describe("deleteSessionOnUnload", () => {
  it("sends a keepalive DELETE that outlives the closing page and never throws", async () => {
    fetchMock.mockRejectedValue(new TypeError("page gone"));
    expect(() => deleteSessionOnUnload("s9")).not.toThrow();
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/session/s9`);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "DELETE", keepalive: true });
    await Promise.resolve();
  });
});
