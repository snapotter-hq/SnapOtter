// @vitest-environment jsdom

import { en } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { jobBaseRoute, jobOpenTarget, jobToolDisplayName } from "@/lib/job-navigation";

describe("job-navigation", () => {
  it("resolves tool routes and pipeline routes", () => {
    expect(jobBaseRoute("resize")).toBe("/image/resize");
    expect(jobBaseRoute("pipeline")).toBe("/automate");
    expect(jobBaseRoute("pipeline-batch")).toBe("/automate");
    expect(jobBaseRoute("upload")).toBeNull();
    expect(jobBaseRoute("fetch-urls")).toBeNull();
    expect(jobBaseRoute(null)).toBeNull();
  });

  it("includes jobId for non-swept settled rows and drops it for running or swept rows", () => {
    expect(
      jobOpenTarget({
        jobId: "job-1",
        toolId: "resize",
        status: "completed",
        swept: false,
      }),
    ).toBe("/image/resize?jobId=job-1");

    expect(
      jobOpenTarget({
        jobId: "job-pipe",
        toolId: "pipeline-batch",
        status: "completed",
        swept: false,
      }),
    ).toBe("/automate?jobId=job-pipe");

    expect(
      jobOpenTarget({
        jobId: "job-run",
        toolId: "resize",
        status: "processing",
        swept: false,
      }),
    ).toBe("/image/resize");

    expect(
      jobOpenTarget({
        jobId: "job-swept",
        toolId: "crop",
        status: "completed",
        swept: true,
      }),
    ).toBe("/image/crop");

    expect(
      jobOpenTarget({
        jobId: "job-upload",
        toolId: "upload",
        status: "completed",
        swept: false,
      }),
    ).toBeNull();
  });

  it("formats tool and pipeline names consistently", () => {
    expect(jobToolDisplayName(en, "resize")).toBe("Resize Image");
    expect(jobToolDisplayName(en, "pipeline")).toBe("Pipeline");
    expect(jobToolDisplayName(en, "pipeline-batch")).toBe("Pipeline");
    expect(jobToolDisplayName(en, "unknown-tool-xyz")).toBe("Job");
    expect(jobToolDisplayName(en, null)).toBe("Job");
  });
});
