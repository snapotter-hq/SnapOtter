// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  jobProgressUrl,
  progressUrlFromPayload,
  progressUrlFromResponseText,
} from "@/lib/job-progress-url";

afterEach(() => {
  document.head.innerHTML = "";
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe("jobProgressUrl", () => {
  it("falls back to the bare job path before a 202 answer arrives", () => {
    expect(jobProgressUrl("job-1")).toBe("/api/v1/jobs/job-1/progress");
  });

  it("uses the server-issued progressUrl when present", () => {
    expect(jobProgressUrl("job-1", "/api/v1/jobs/job-1/progress?token=cap")).toBe(
      "/api/v1/jobs/job-1/progress?token=cap",
    );
  });
});

describe("progressUrlFromPayload", () => {
  it("reads a same-origin /api progressUrl", () => {
    expect(progressUrlFromPayload({ progressUrl: "/api/v1/jobs/job-1/progress?token=cap" })).toBe(
      "/api/v1/jobs/job-1/progress?token=cap",
    );
  });

  it("ignores missing, non-string, and off-origin values", () => {
    expect(progressUrlFromPayload(null)).toBeNull();
    expect(progressUrlFromPayload({})).toBeNull();
    expect(progressUrlFromPayload({ progressUrl: 42 })).toBeNull();
    expect(progressUrlFromPayload({ progressUrl: "https://example.com/progress" })).toBeNull();
    expect(progressUrlFromPayload({ progressUrl: "//example.com/progress" })).toBeNull();
  });

  it("normalizes a BASE_PATH-prefixed progressUrl before prefixing it once", async () => {
    document.head.innerHTML = '<base href="/snapotter/">';
    vi.resetModules();
    const mod = await import("@/lib/job-progress-url");

    const progressUrl = mod.progressUrlFromPayload({
      progressUrl: "/snapotter/api/v1/jobs/job-1/progress?token=cap",
    });
    expect(progressUrl).toBe("/api/v1/jobs/job-1/progress?token=cap");
    expect(mod.jobProgressUrl("job-1", progressUrl)).toBe(
      "/snapotter/api/v1/jobs/job-1/progress?token=cap",
    );
  });
});

describe("progressUrlFromResponseText", () => {
  it("parses a JSON response body", () => {
    expect(
      progressUrlFromResponseText(
        JSON.stringify({ progressUrl: "/api/v1/jobs/job-1/progress?token=cap" }),
      ),
    ).toBe("/api/v1/jobs/job-1/progress?token=cap");
  });

  it("ignores blank and unparseable bodies", () => {
    expect(progressUrlFromResponseText("")).toBeNull();
    expect(progressUrlFromResponseText("<html>")).toBeNull();
    expect(progressUrlFromResponseText(undefined)).toBeNull();
  });
});
