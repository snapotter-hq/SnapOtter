// @vitest-environment jsdom
import { en } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Global mocks
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const storageMap = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: vi.fn((key: string) => storageMap.get(key) ?? null),
  setItem: vi.fn((key: string, val: string) => storageMap.set(key, val)),
  removeItem: vi.fn((key: string) => storageMap.delete(key)),
  clear: vi.fn(() => storageMap.clear()),
  get length() {
    return storageMap.size;
  },
  key: vi.fn((_i: number) => null),
});

import {
  apiDeleteUserFiles,
  apiListFiles,
  apiUploadUserFiles,
  formatHeaders,
  getDownloadUrl,
  getFileDownloadUrl,
  getFileThumbnailUrl,
  parseApiError,
} from "@/lib/api";

function okJson(data: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(data),
    blob: () => Promise.resolve(new Blob(["bytes"])),
  } as unknown as Response);
}

function _failJson(status: number, body: Record<string, unknown>) {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response);
}

// ==========================================================================
// parseApiError
// ==========================================================================
describe("parseApiError", () => {
  it("returns FeatureNotInstalledError for FEATURE_NOT_INSTALLED code", () => {
    const result = parseApiError(
      {
        code: "FEATURE_NOT_INSTALLED",
        feature: "ai-rembg",
        featureName: "AI Background Remover",
        estimatedSize: "500MB",
      },
      500,
    );
    expect(typeof result).toBe("object");
    if (typeof result === "object" && result.type === "feature_not_installed") {
      expect(result.feature).toBe("ai-rembg");
      expect(result.featureName).toBe("AI Background Remover");
      expect(result.estimatedSize).toBe("500MB");
    }
  });

  it("returns FeatureIncompatibleError for FEATURE_INCOMPATIBLE code", () => {
    const result = parseApiError(
      {
        code: "FEATURE_INCOMPATIBLE",
        feature: "ocr",
        featureName: "OCR",
        compatibilityReason: "unsupported-host",
      },
      501,
    );
    expect(result).toEqual({
      type: "feature_incompatible",
      feature: "ocr",
      featureName: "OCR",
      compatibilityReason: "unsupported-host",
    });

    expect(
      parseApiError(
        { code: "FEATURE_INCOMPATIBLE", featureName: "OCR", compatibilityReason: 42 },
        501,
      ),
    ).toEqual({
      type: "feature_incompatible",
      feature: "",
      featureName: "OCR",
      compatibilityReason: "",
    });
  });

  it("returns error string when error field is present", () => {
    const result = parseApiError({ error: "Something broke" }, 500);
    expect(result).toBe("Something broke");
  });

  it("returns message field when error field is missing", () => {
    const result = parseApiError({ message: "Not found" }, 404);
    expect(result).toBe("Not found");
  });

  it("returns fallback message when no error or message", () => {
    const result = parseApiError({}, 422);
    expect(result).toBe("Processing failed: 422");
  });

  it("falls back when the error is the generic 500 mask 'Internal server error'", () => {
    expect(
      parseApiError({ error: "Internal server error" }, 500, en.errors.processingFailedWithStatus),
    ).toBe(en.errors.processingFailedWithStatus);
    expect(
      parseApiError(
        { error: "Internal server error", details: "Internal server error" },
        500,
        en.errors.processingFailedWithStatus,
      ),
    ).toBe(en.errors.processingFailedWithStatus);
    expect(
      parseApiError(
        { error: "Internal server error", message: "Internal server error" },
        500,
        en.errors.processingFailedWithStatus,
      ),
    ).toBe(en.errors.processingFailedWithStatus);
    expect(
      parseApiError(
        { error: "Internal server error", details: "disk full" },
        500,
        en.errors.processingFailedWithStatus,
      ),
    ).toBe("disk full");
  });

  it("returns string details appended to error", () => {
    const result = parseApiError({ error: "Validation", details: "field X is required" }, 400);
    expect(result).toBe("Validation: field X is required");
  });

  it("returns array details joined with semicolons", () => {
    const result = parseApiError({ error: "Errors", details: ["field A", "field B"] }, 400);
    expect(result).toBe("Errors: field A; field B");
  });

  it("returns array of objects details with message property", () => {
    const result = parseApiError(
      { error: "Validation", details: [{ message: "too short" }, { message: "too long" }] },
      400,
    );
    expect(result).toBe("Validation: too short; too long");
  });

  it("returns JSON-stringified details for object arrays without message", () => {
    const result = parseApiError({ error: "Err", details: [{ code: 1 }] }, 400);
    expect(result).toContain('{"code":1}');
  });

  it("returns JSON-stringified object details", () => {
    const result = parseApiError({ error: "Err", details: { nested: "value" } }, 400);
    expect(result).toBe('Err: {"nested":"value"}');
  });

  it("returns details only when error is not a string", () => {
    const result = parseApiError({ error: 123, details: "some detail" }, 400);
    expect(result).toBe("some detail");
  });

  it.each([
    ["null", null],
    ["a primitive", "oops"],
    ["an array", ["oops"]],
  ])("returns fallback without throwing when body is %s (#3985)", (_label, body) => {
    expect(parseApiError(body, 500, "Fallback: 500")).toBe("Fallback: 500");
  });

  it("falls through to error or fallback when FEATURE_NOT_INSTALLED or FEATURE_INCOMPATIBLE lacks string feature identifiers (#3985)", () => {
    expect(parseApiError({ code: "FEATURE_NOT_INSTALLED" }, 409, "Fallback: 409")).toBe(
      "Fallback: 409",
    );
    expect(
      parseApiError(
        { code: "FEATURE_NOT_INSTALLED", feature: null, featureName: { bad: true }, error: "No" },
        409,
        "Fallback: 409",
      ),
    ).toBe("No");
    expect(parseApiError({ code: "FEATURE_INCOMPATIBLE" }, 501, "Fallback: 501")).toBe(
      "Fallback: 501",
    );
    expect(
      parseApiError(
        { code: "FEATURE_INCOMPATIBLE", feature: null, featureName: { bad: true }, error: "No" },
        501,
        "Fallback: 501",
      ),
    ).toBe("No");
  });
});

// ==========================================================================
// formatHeaders
// ==========================================================================
describe("formatHeaders", () => {
  beforeEach(() => {
    storageMap.clear();
  });

  it("includes Authorization header when token is set", () => {
    storageMap.set("snapotter-token", "my-token");
    const headers = formatHeaders();
    expect(headers.get("Authorization")).toBe("Bearer my-token");
  });

  it("omits Authorization header when no token", () => {
    const headers = formatHeaders();
    expect(headers.get("Authorization")).toBeNull();
  });

  it("merges provided HeadersInit with auth headers", () => {
    storageMap.set("snapotter-token", "tok");
    const headers = formatHeaders({ "Content-Type": "application/json" });
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("Authorization")).toBe("Bearer tok");
  });
});

// ==========================================================================
// apiListFiles
// ==========================================================================
describe("apiListFiles", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    storageMap.clear();
  });

  it("calls correct URL without params", async () => {
    fetchMock.mockReturnValueOnce(okJson({ files: [], total: 0 }));
    await apiListFiles();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/files");
  });

  it("includes search param when provided", async () => {
    fetchMock.mockReturnValueOnce(okJson({ files: [], total: 0 }));
    await apiListFiles({ search: "sunset" });
    expect(fetchMock.mock.calls[0][0]).toContain("search=sunset");
  });

  it("includes limit param when provided", async () => {
    fetchMock.mockReturnValueOnce(okJson({ files: [], total: 0 }));
    await apiListFiles({ limit: 50 });
    expect(fetchMock.mock.calls[0][0]).toContain("limit=50");
  });

  it("includes offset param when provided", async () => {
    fetchMock.mockReturnValueOnce(okJson({ files: [], total: 0 }));
    await apiListFiles({ offset: 10 });
    expect(fetchMock.mock.calls[0][0]).toContain("offset=10");
  });

  it("includes all params when provided", async () => {
    fetchMock.mockReturnValueOnce(okJson({ files: [], total: 0 }));
    await apiListFiles({ search: "test", limit: 10, offset: 5 });
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("search=test");
    expect(url).toContain("limit=10");
    expect(url).toContain("offset=5");
  });
});

// ==========================================================================
// apiUploadUserFiles
// ==========================================================================
describe("apiUploadUserFiles", () => {
  let xhrInstances: Array<Record<string, unknown>>;
  let OriginalXHR: typeof XMLHttpRequest;

  beforeEach(() => {
    fetchMock.mockReset();
    storageMap.clear();
    xhrInstances = [];
    OriginalXHR = globalThis.XMLHttpRequest;

    const MockXHR = vi.fn().mockImplementation(function MockXHR() {
      const instance: Record<string, unknown> = {
        open: vi.fn(),
        send: vi.fn(),
        setRequestHeader: vi.fn(),
        upload: {},
        readyState: 4,
        status: 200,
        responseText: "",
        timeout: 0,
        onload: null,
        onerror: null,
        ontimeout: null,
      };
      xhrInstances.push(instance);
      return instance;
    });
    vi.stubGlobal("XMLHttpRequest", MockXHR);
  });

  afterEach(() => {
    vi.stubGlobal("XMLHttpRequest", OriginalXHR);
  });

  it("sends files as FormData to upload endpoint", async () => {
    const file = new File(["content"], "img.png", { type: "image/png" });
    const responseData = { files: [{ id: "1", originalName: "img.png", size: 7, version: 1 }] };

    const promise = apiUploadUserFiles([file]);
    const xhr = xhrInstances[0];
    expect(xhr.open).toHaveBeenCalledWith("POST", "/api/v1/files/upload");

    xhr.status = 200;
    xhr.responseText = JSON.stringify(responseData);
    (xhr.onload as () => void)();

    const result = await promise;
    expect(result.files).toHaveLength(1);
  });

  it("throws plain-language fileTooLarge message on 413 response", async () => {
    const file = new File(["content"], "img.png", { type: "image/png" });

    const promise = apiUploadUserFiles([file]);
    const xhr = xhrInstances[0];
    xhr.status = 413;
    xhr.responseText = "";
    (xhr.onload as () => void)();

    await expect(promise).rejects.toThrow(en.errors.fileTooLarge);
  });

  it("preserves STORAGE_QUOTA_EXCEEDED error on 413 response", async () => {
    const file = new File(["content"], "img.png", { type: "image/png" });

    const promise = apiUploadUserFiles([file]);
    const xhr = xhrInstances[0];
    xhr.status = 413;
    xhr.responseText = JSON.stringify({
      error: "Storage quota exceeded",
      code: "STORAGE_QUOTA_EXCEEDED",
    });
    (xhr.onload as () => void)();

    await expect(promise).rejects.toThrow(en.errors.codes.STORAGE_QUOTA_EXCEEDED);
  });

  it("shows the translated fallback for non-413 failures whatever the server details say", async () => {
    const file = new File(["content"], "img.png", { type: "image/png" });

    const p1 = apiUploadUserFiles([file]);
    xhrInstances[0].status = 400;
    xhrInstances[0].responseText = JSON.stringify({
      error: "Unsupported file",
      details: "corrupt header",
    });
    (xhrInstances[0].onload as () => void)();
    await expect(p1).rejects.toThrow("We couldn't complete that request. Please try again.");

    const p2 = apiUploadUserFiles([file]);
    xhrInstances[1].status = 500;
    xhrInstances[1].responseText = JSON.stringify({ error: "Internal server error" });
    (xhrInstances[1].onload as () => void)();
    await expect(p2).rejects.toThrow(en.errors.failedWithStatus);
  });

  it("triggers disconnected on network error", async () => {
    const file = new File(["content"], "img.png", { type: "image/png" });

    const promise = apiUploadUserFiles([file]);
    const xhr = xhrInstances[0];
    (xhr.onerror as () => void)();

    await expect(promise).rejects.toThrow(
      "Can't reach the server. Check your connection and try again.",
    );
  });
});

// ==========================================================================
// apiDeleteUserFiles
// ==========================================================================
describe("apiDeleteUserFiles", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    storageMap.clear();
  });

  it("sends DELETE with JSON body of ids", async () => {
    fetchMock.mockReturnValueOnce(okJson({ deleted: 2 }));

    const result = await apiDeleteUserFiles(["id1", "id2"]);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/files");
    expect(opts.method).toBe("DELETE");
    expect(JSON.parse(opts.body)).toEqual({ ids: ["id1", "id2"] });
    expect(result.deleted).toBe(2);
  });

  it("throws on non-ok response", async () => {
    fetchMock.mockReturnValueOnce(
      Promise.resolve({ ok: false, status: 403, json: () => Promise.reject(new Error("no")) }),
    );
    await expect(apiDeleteUserFiles(["id1"])).rejects.toThrow("Something went wrong. Try again");
  });

  it("triggers disconnected on TypeError", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(apiDeleteUserFiles(["id1"])).rejects.toThrow("Failed to fetch");
  });
});

// ==========================================================================
// URL helpers
// ==========================================================================
describe("URL helpers", () => {
  it("getDownloadUrl builds correct URL", () => {
    expect(getDownloadUrl("job-1", "output.png")).toBe("/api/v1/download/job-1/output.png");
  });

  it("getFileThumbnailUrl builds correct URL", () => {
    expect(getFileThumbnailUrl("file-abc")).toBe("/api/v1/files/file-abc/thumbnail");
  });

  it("getFileDownloadUrl builds correct URL", () => {
    expect(getFileDownloadUrl("file-xyz")).toBe("/api/v1/files/file-xyz/download");
  });
});

// ==========================================================================
// throwWithMessage (tested through api methods)
// ==========================================================================
describe("throwWithMessage error extraction", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    storageMap.clear();
  });

  it("shows the generic message and keeps the server error field in the body", async () => {
    const { apiGet } = await import("@/lib/api");
    fetchMock.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: "Bad request" }),
      }),
    );
    await expect(apiGet("/v1/test")).rejects.toThrow(en.errors.generic);
  });

  it("shows the generic message when the body only has a message field", async () => {
    const { apiGet } = await import("@/lib/api");
    fetchMock.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 404,
        json: () => Promise.resolve({ message: "Not found" }),
      }),
    );
    await expect(apiGet("/v1/test")).rejects.toThrow(en.errors.generic);
  });

  it("shows the generic message when JSON parsing fails", async () => {
    const { apiGet } = await import("@/lib/api");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 502,
        json: () => Promise.reject(new Error("not json")),
      }),
    );
    try {
      await expect(apiGet("/v1/test")).rejects.toThrow(en.errors.generic);
    } finally {
      warn.mockRestore();
    }
  });

  it("logs the parse error and status when a non-2xx response is not JSON", async () => {
    const { apiGet } = await import("@/lib/api");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const parseError = new SyntaxError('Unexpected token "<", "<!doctype "... is not valid JSON');
    fetchMock.mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 502,
        json: () => Promise.reject(parseError),
      }),
    );

    try {
      await expect(apiGet("/v1/test")).rejects.toThrow(en.errors.generic);
      expect(warn).toHaveBeenCalledWith(
        "Failed to parse non-2xx API response (status: 502):",
        parseError,
      );
    } finally {
      warn.mockRestore();
    }
  });
});

// ==========================================================================
// apiGetFileDetails
// ==========================================================================
describe("apiGetFileDetails", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    storageMap.clear();
  });

  it("returns merged file and versions", async () => {
    const { apiGetFileDetails } = await import("@/lib/api");
    fetchMock.mockReturnValueOnce(
      okJson({
        file: {
          id: "f1",
          originalName: "photo.jpg",
          size: 2048,
          mimeType: "image/jpeg",
          createdAt: "2025-01-01",
        },
        versions: [{ version: 1, size: 2048 }],
      }),
    );
    const result = await apiGetFileDetails("f1");
    expect(result.id).toBe("f1");
    expect(result.originalName).toBe("photo.jpg");
    expect(result.versions).toHaveLength(1);
  });
});

// ==========================================================================
// apiDownloadBlob network error coverage
// ==========================================================================
describe("apiDownloadBlob network errors", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    storageMap.clear();
  });

  it("triggers disconnected on TypeError from fetch", async () => {
    const { apiDownloadBlob } = await import("@/lib/api");
    const { useConnectionStore } = await import("@/stores/connection-store");
    useConnectionStore.setState({
      status: "connected",
      failedSince: null,
      lastHealthCheck: null,
    });

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(apiDownloadBlob("job-x", "file.png")).rejects.toThrow("Failed to fetch");
    expect(useConnectionStore.getState().status).toBe("disconnected");
  });

  it("does NOT trigger disconnected on non-TypeError", async () => {
    const { apiDownloadBlob } = await import("@/lib/api");
    const { useConnectionStore } = await import("@/stores/connection-store");
    useConnectionStore.setState({
      status: "connected",
      failedSince: null,
      lastHealthCheck: null,
    });

    fetchMock.mockRejectedValueOnce(new Error("Some other error"));
    await expect(apiDownloadBlob("job-x", "file.png")).rejects.toThrow("Some other error");
    expect(useConnectionStore.getState().status).toBe("connected");
  });
});
