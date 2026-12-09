/**
 * The settings lane sends the same input twice with two values of one axis and
 * asks whether the setting changed anything. That reading lives here so it can
 * be pinned by a unit test instead of only in a live sweep.
 *
 * A run that never completed has no output to compare. Its immediate 202 body
 * is `{jobId}`, and the id is unique per submission, so comparing that body
 * used to report two identical engine failures as an observable change. A
 * failed job is now judged before the hashes are compared (#5811).
 */

import type { SubmitOutcome } from "./container.js";
import { differentialGate, type GateResult } from "./gates.js";

export type DifferentialVerdict = "pass" | "fail" | "blocked" | "expected-reject" | "inert";

export interface DifferentialJudgement {
  verdict: DifferentialVerdict;
  oracle: string;
  detail: string;
}

export interface DifferentialCase {
  /** Both submissions of the same tool, in axis-value order. */
  outcomes: SubmitOutcome[];
  /** One identity per outcome, from differentialHash. */
  hashes: string[];
  /** The axis under test, for the detail line. */
  axisKey: string;
  /** The two axis values, for the detail line. */
  values: readonly unknown[];
  /** Everything else held constant, for the inert detail. */
  base: Readonly<Record<string, unknown>>;
}

/**
 * Job errors that mean this container lacks the engine, not that the setting
 * broke something. The packages name the missing binary directly ("caire
 * binary not found", "ffmpeg binary not found", "soffice binary not found"),
 * the media and document input handlers say the engine "is not installed", and
 * the worker rewrites a failed spawn to its own phrasing. A missing feature
 * bundle in the same text is a gate too, which reads as blocked either way.
 */
const ENGINE_UNAVAILABLE =
  /binary not found|required engine binary could not be started|is not installed\b/i;

/** The engine gate a failed job hit, or null when it failed for another reason. */
function engineUnavailableFor(outcome: SubmitOutcome): GateResult | null {
  if (!outcome.async || outcome.asyncOutcome !== "failed") return null;
  const error = outcome.asyncError ?? "";
  if (!ENGINE_UNAVAILABLE.test(error)) return null;
  return {
    verdict: "blocked",
    oracle: "engine-unavailable",
    detail: `engine unavailable on this host: ${error.slice(0, 160)}`,
  };
}

/**
 * The identity one submission contributes to a differential. A real artifact
 * hashes on its bytes. A job that produced no artifact hashes on its terminal
 * state, never on the jobId in its acknowledgement body, so two identical
 * failures compare equal instead of always looking like a change (#5811).
 */
export function differentialHash(outcome: SubmitOutcome, artifact?: string): string {
  if (artifact !== undefined) return artifact;
  if (outcome.async) {
    return outcome.asyncOutcome === "failed"
      ? `async-failed:${outcome.asyncError ?? "unknown"}`
      : `async-${outcome.asyncOutcome ?? "unfinished"}`;
  }
  return `no-bytes:${outcome.httpStatus}:${(outcome.bodyText ?? "").slice(0, 80)}`;
}

/**
 * Turns a two-run settings differential into a verdict. Only two runs that
 * reached a successful terminal state can show a change; a failed or timed out
 * job is a failure, or blocked when every failure is a missing engine.
 */
export function judgeDifferential(input: DifferentialCase): DifferentialJudgement {
  const { outcomes, hashes, axisKey, values, base } = input;

  const gate = differentialGate(outcomes);
  if (gate) {
    return { verdict: "blocked", oracle: gate.oracle, detail: `${gate.detail} for ${axisKey}` };
  }

  const incomplete = outcomes.filter(
    (outcome) => outcome.async && outcome.asyncOutcome !== "complete",
  );
  if (incomplete.length > 0) {
    const engineGates = incomplete.map(engineUnavailableFor);
    // Same discipline as differentialGate: a failure is only blocked when the
    // runs that did answer succeeded, so a real 5xx beside it stays a failure.
    const remainingSucceeded = outcomes.every(
      (outcome) =>
        incomplete.includes(outcome) || (outcome.httpStatus !== null && outcome.httpStatus < 300),
    );
    if (remainingSucceeded && engineGates.every((value): value is GateResult => value !== null)) {
      return {
        verdict: "blocked",
        oracle: "engine-unavailable",
        detail: `${engineGates[0].detail} for ${axisKey}`,
      };
    }
    const failed = incomplete.find((outcome) => outcome.asyncOutcome === "failed");
    return {
      verdict: "fail",
      oracle: "async-completion",
      detail: failed
        ? `async job failed for ${axisKey}: ${(failed.asyncError ?? "unknown").slice(0, 160)}`
        : `async job did not reach a terminal state for ${axisKey}`,
    };
  }

  const undecodable = hashes.find((hash) => hash.startsWith("undecodable:"));
  if (undecodable) {
    return {
      verdict: "fail",
      oracle: "differential",
      detail: `undecodable output for ${axisKey}: ${undecodable}`,
    };
  }

  const bothSucceeded = outcomes.every(
    (outcome) => outcome.httpStatus !== null && outcome.httpStatus < 300,
  );
  if (!bothSucceeded) {
    const statuses = outcomes.map((outcome) => outcome.httpStatus);
    return {
      verdict: statuses.some((status) => status !== null && status >= 500)
        ? "fail"
        : "expected-reject",
      oracle: "differential",
      detail: `statuses ${statuses.join("/")} for ${axisKey}=${JSON.stringify(values)}`,
    };
  }

  if (new Set(hashes).size > 1) {
    return {
      verdict: "pass",
      oracle: "differential",
      detail: `${axisKey} changed the output across ${JSON.stringify(values)}`,
    };
  }
  // Byte-identical output can mean the setting does nothing, or that it does
  // nothing under this base configuration (fit is inert when only width is
  // given; withoutEnlargement is inert when downscaling). Reported for triage
  // rather than asserted as a defect.
  return {
    verdict: "inert",
    oracle: "differential",
    detail: `${axisKey} produced byte identical output across ${JSON.stringify(values)} under base ${JSON.stringify(base)}`,
  };
}
