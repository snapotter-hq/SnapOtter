// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

const captureHandledError = vi.hoisted(() => vi.fn(() => Promise.resolve(null)));
vi.mock("@/lib/analytics", () => ({
  captureHandledError,
  getDistinctId: () => "",
}));

import { cancelAbandonedJob } from "@/lib/cancel-abandoned-job";
import { setJobHistoryEnabled } from "@/lib/instance-capabilities";

afterEach(() => {
  setJobHistoryEnabled(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  captureHandledError.mockClear();
});

describe("cancelAbandonedJob on a restricted no-login instance (#6115)", () => {
  it("skips the cancel request when job control is withheld", async () => {
    setJobHistoryEnabled(false);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await cancelAbandonedJob("job-1", "ocr");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(captureHandledError).not.toHaveBeenCalled();
  });

  it("treats a JOB_CONTROL_DISABLED refusal as expected and quiet", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: "Job control disabled", code: "JOB_CONTROL_DISABLED" }),
            {
              status: 403,
              headers: { "content-type": "application/json" },
            },
          ),
      ),
    );

    await cancelAbandonedJob("job-1", "ocr");

    expect(warn).not.toHaveBeenCalled();
    expect(captureHandledError).not.toHaveBeenCalled();
  });
});
