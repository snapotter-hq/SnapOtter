import { describe, expect, it } from "vitest";
import {
  DEFAULT_GENERATED_JOB_TIMEOUT_MS,
  generatedJobTimeoutMs,
} from "../../helpers/generated-job-timeout.js";

describe("generatedJobTimeoutMs", () => {
  it("waits the default for an ordinary tool", () => {
    expect(generatedJobTimeoutMs("resize")).toBe(DEFAULT_GENERATED_JOB_TIMEOUT_MS);
  });

  // The CI lanes set CONTENT_AWARE_TIMEOUT_S_PER_MP=20 and the matrix carves the
  // 8.2 MP sample.dng, so the tool's own deadline is about 164 s (#6295).
  it("covers the caire deadline for the 8.2 MP sample.dng under 20 s per MP", () => {
    const caireDeadlineMs = 8.2 * 20 * 1000;
    expect(generatedJobTimeoutMs("content-aware-resize")).toBeGreaterThan(caireDeadlineMs);
  });
});
