/**
 * The settings lane compares two submissions of the same tool and reads a
 * differing output identity as "the setting did something". A failed async job
 * has no output, and the 202 body it used to fall back to carries a per-run
 * jobId, so two identical engine failures read as a change (#5811). These cases
 * pin the differential reading: a run that never completed is a failure, or
 * blocked when the host lacks the engine, and only two completed runs can show
 * a change.
 */

import { describe, expect, it } from "vitest";
import type { SubmitOutcome } from "../../qa/lib/container.js";
import {
  type DifferentialCase,
  differentialHash,
  judgeDifferential,
} from "../../qa/lib/differential.js";

const CAIRE =
  "caire binary not found. Install via: go install github.com/esimov/caire/cmd/caire@v1.5.0";

function outcome(partial: Partial<SubmitOutcome>): SubmitOutcome {
  return {
    path: "/api/v1/tools/image/content-aware-resize",
    httpStatus: null,
    responseContentType: "",
    async: false,
    sseFrames: [],
    durationMs: 0,
    ...partial,
  };
}

function failedJob(jobId: string, error = "worker crashed"): SubmitOutcome {
  return outcome({
    httpStatus: 202,
    async: true,
    asyncOutcome: "failed",
    asyncError: error,
    jobId,
    json: { jobId },
  });
}

function caseFor(
  runs: [SubmitOutcome, SubmitOutcome],
  hashes?: [string, string],
): DifferentialCase {
  return {
    outcomes: runs,
    hashes: hashes ?? [differentialHash(runs[0]), differentialHash(runs[1])],
    axisKey: "width",
    values: [160, 1280],
    base: { width: 640 },
  };
}

describe("differentialHash", () => {
  it("ignores the per-run jobId when a job failed", () => {
    expect(differentialHash(failedJob("job-a"))).toBe(differentialHash(failedJob("job-b")));
  });

  it("keeps the artifact hash when the run produced one", () => {
    expect(differentialHash(outcome({ httpStatus: 200 }), "sha256:abc")).toBe("sha256:abc");
  });
});

describe("judgeDifferential", () => {
  it("fails two failed async jobs instead of reading them as a change", () => {
    const judgement = judgeDifferential(caseFor([failedJob("job-a"), failedJob("job-b")]));
    expect(judgement.verdict).toBe("fail");
    expect(judgement.oracle).toBe("async-completion");
    expect(judgement.detail).toContain("worker crashed");
  });

  it("blocks a pair that failed because the host lacks the engine", () => {
    const judgement = judgeDifferential(
      caseFor([failedJob("job-a", CAIRE), failedJob("job-b", CAIRE)]),
    );
    expect(judgement.verdict).toBe("blocked");
    expect(judgement.oracle).toBe("engine-unavailable");
  });

  it("blocks the worker's own missing-engine phrasing", () => {
    const error = "Media processing is unavailable on this server because ffmpeg is not installed.";
    const judgement = judgeDifferential(
      caseFor([failedJob("job-a", error), failedJob("job-b", error)]),
    );
    expect(judgement.verdict).toBe("blocked");
  });

  it("does not accept a change when the other value's job failed", () => {
    const judgement = judgeDifferential(
      caseFor(
        [failedJob("job-a"), outcome({ httpStatus: 200 })],
        [differentialHash(failedJob("job-a")), "sha256:bbb"],
      ),
    );
    expect(judgement.verdict).toBe("fail");
  });

  it("treats a job that timed out as a failure", () => {
    const judgement = judgeDifferential(
      caseFor([
        outcome({ httpStatus: 202, async: true, asyncOutcome: "timeout", jobId: "job-a" }),
        outcome({ httpStatus: 202, async: true, asyncOutcome: "timeout", jobId: "job-b" }),
      ]),
    );
    expect(judgement.verdict).toBe("fail");
    expect(judgement.oracle).toBe("async-completion");
  });

  it("still passes a pair of completed runs with different outputs", () => {
    const judgement = judgeDifferential(
      caseFor(
        [outcome({ httpStatus: 200 }), outcome({ httpStatus: 200 })],
        ["sha256:aaa", "sha256:bbb"],
      ),
    );
    expect(judgement.verdict).toBe("pass");
    expect(judgement.oracle).toBe("differential");
  });

  it("stays inert when completed runs produce the same bytes", () => {
    const judgement = judgeDifferential(
      caseFor(
        [outcome({ httpStatus: 200 }), outcome({ httpStatus: 200 })],
        ["sha256:aaa", "sha256:aaa"],
      ),
    );
    expect(judgement.verdict).toBe("inert");
  });

  it("keeps a gated pair blocked, even beside a failed job", () => {
    const judgement = judgeDifferential(
      caseFor([
        outcome({ httpStatus: 202, async: true, asyncOutcome: "complete" }),
        outcome({
          httpStatus: 501,
          json: { code: "FEATURE_NOT_INSTALLED", feature: "seam-carving" },
        }),
      ]),
    );
    expect(judgement.verdict).toBe("blocked");
    expect(judgement.oracle).toBe("feature-gate");
  });

  it("keeps a typed 4xx pair as an expected rejection", () => {
    const judgement = judgeDifferential(
      caseFor([
        outcome({ httpStatus: 400, bodyText: '{"error":"bad value"}' }),
        outcome({ httpStatus: 400, bodyText: '{"error":"bad value"}' }),
      ]),
    );
    expect(judgement.verdict).toBe("expected-reject");
  });

  it("keeps a 5xx pair as a failure", () => {
    const judgement = judgeDifferential(
      caseFor([
        outcome({ httpStatus: 500, bodyText: "boom" }),
        outcome({ httpStatus: 500, bodyText: "boom" }),
      ]),
    );
    expect(judgement.verdict).toBe("fail");
    expect(judgement.detail).toContain("statuses 500/500");
  });

  it("keeps an undecodable artifact as a failure", () => {
    const judgement = judgeDifferential(
      caseFor(
        [outcome({ httpStatus: 200 }), outcome({ httpStatus: 200 })],
        ["undecodable:png", "sha256:bbb"],
      ),
    );
    expect(judgement.verdict).toBe("fail");
    expect(judgement.detail).toContain("undecodable");
  });

  it("keeps a real server error beside an engine failure as a failure", () => {
    const judgement = judgeDifferential(
      caseFor([failedJob("job-a", CAIRE), outcome({ httpStatus: 500, bodyText: "boom" })]),
    );
    expect(judgement.verdict).toBe("fail");
  });
});
