/**
 * The settings lane used to report a differential as a failure whenever the two
 * values answered 202 and 501, which is what an AI-gated axis looks like: one
 * value runs on the stock container and the other needs a bundle (#5415). These
 * cases pin the shared gate reading so a paired success/gate is blocked, while
 * a real 5xx beside a gate stays a failure.
 *
 * They also pin the engine reading both lanes share: a failed async job whose
 * SSE frame names a missing binary is a host gap, not a product failure (#5827).
 */

import { describe, expect, it } from "vitest";
import type { SubmitOutcome } from "../../qa/lib/container.js";
import { differentialGate, engineUnavailableFor, gateFor } from "../../qa/lib/gates.js";

function outcome(partial: Partial<SubmitOutcome>): SubmitOutcome {
  return {
    path: "/api/v1/tools/image/ocr",
    httpStatus: null,
    responseContentType: "",
    async: false,
    sseFrames: [],
    durationMs: 0,
    ...partial,
  };
}

describe("gateFor", () => {
  it("reads a missing AI bundle as a feature gate", () => {
    const gate = gateFor(
      outcome({
        httpStatus: 501,
        bodyText: "{}",
        json: { code: "FEATURE_NOT_INSTALLED", featureName: "speech-recognition" },
      }),
    );
    expect(gate?.verdict).toBe("blocked");
    expect(gate?.oracle).toBe("feature-gate");
    expect(gate?.detail).toContain("speech-recognition");
  });

  it("reads an incompatible host as a feature gate", () => {
    const gate = gateFor(
      outcome({
        httpStatus: 501,
        json: { code: "FEATURE_INCOMPATIBLE", feature: "gpu", compatibilityReason: "no GPU" },
      }),
    );
    expect(gate?.detail).toContain("no GPU");
  });

  it("reads a 409 feature-not-installed gate from the tool factory", () => {
    const gate = gateFor(
      outcome({
        httpStatus: 409,
        json: {
          error: "Feature not installed",
          code: "FEATURE_NOT_INSTALLED",
          feature: "face-detection",
        },
      }),
    );
    expect(gate?.verdict).toBe("blocked");
    expect(gate?.detail).toContain("face-detection");
  });

  it("reads quota backpressure as a gate", () => {
    expect(
      gateFor(outcome({ httpStatus: 503, bodyText: "please wait, concurrency quota" }))?.oracle,
    ).toBe("quota-backpressure");
  });

  it("does not hide a plain 501 or a 500", () => {
    expect(gateFor(outcome({ httpStatus: 501, json: { error: "not implemented" } }))).toBeNull();
    expect(gateFor(outcome({ httpStatus: 500, bodyText: "boom" }))).toBeNull();
  });
});

describe("engineUnavailableFor", () => {
  const CAIRE =
    "caire binary not found. Install via: go install github.com/esimov/caire/cmd/caire@v1.5.0";

  function failedJob(error: string, asyncOutcome: "failed" | "timeout" | "complete" = "failed") {
    return outcome({
      path: "/api/v1/tools/image/content-aware-resize",
      httpStatus: 202,
      async: true,
      asyncOutcome,
      asyncError: error,
      jobId: "job-a",
      json: { jobId: "job-a" },
    });
  }

  it("reads a failed single-run job naming a missing binary as blocked", () => {
    const gate = engineUnavailableFor(failedJob(CAIRE));
    expect(gate?.verdict).toBe("blocked");
    expect(gate?.oracle).toBe("engine-unavailable");
    expect(gate?.detail).toContain("caire binary not found");
  });

  it("reads the worker's own missing-engine phrasing as blocked", () => {
    const gate = engineUnavailableFor(
      failedJob("Media processing is unavailable on this server because ffmpeg is not installed."),
    );
    expect(gate?.verdict).toBe("blocked");
  });

  it("keeps a real job error a failure", () => {
    expect(engineUnavailableFor(failedJob("worker crashed on corrupt input"))).toBeNull();
  });

  it("keeps a timeout a failure, since it does not prove the engine is missing", () => {
    expect(engineUnavailableFor(failedJob("is not installed", "timeout"))).toBeNull();
  });

  it("leaves a completed job alone", () => {
    expect(engineUnavailableFor(failedJob("is not installed", "complete"))).toBeNull();
  });

  it("is not reached through the HTTP gate, which only sees the 202", () => {
    expect(gateFor(failedJob(CAIRE))).toBeNull();
    expect(engineUnavailableFor(failedJob(CAIRE))).not.toBeNull();
  });
});

describe("differentialGate", () => {
  it("blocks a 202 / 501 pair", () => {
    const gate = differentialGate([
      outcome({ httpStatus: 202, async: true }),
      outcome({ httpStatus: 501, json: { code: "FEATURE_NOT_INSTALLED" } }),
    ]);
    expect(gate?.verdict).toBe("blocked");
  });

  it("blocks a pair where both values are gated", () => {
    expect(
      differentialGate([
        outcome({ httpStatus: 501, json: { code: "FEATURE_NOT_INSTALLED" } }),
        outcome({ httpStatus: 501, json: { code: "FEATURE_INCOMPATIBLE" } }),
      ]),
    ).not.toBeNull();
  });

  it("leaves an ordinary pair alone", () => {
    expect(
      differentialGate([outcome({ httpStatus: 200 }), outcome({ httpStatus: 200 })]),
    ).toBeNull();
  });

  it("keeps a gated run beside a real server error as a failure", () => {
    expect(
      differentialGate([
        outcome({ httpStatus: 501, json: { code: "FEATURE_NOT_INSTALLED" } }),
        outcome({ httpStatus: 500, bodyText: "boom" }),
      ]),
    ).toBeNull();
  });
});
