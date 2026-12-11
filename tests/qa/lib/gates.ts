/**
 * Deliberate gates the container answers with, extracted so every lane reads
 * them the same way.
 *
 * The single-run classifier used to inline the 501 feature gate and the 503
 * quota backpressure. The settings lane compares two runs of the same tool, so
 * a pair like 202 / 501 (one value needs an AI bundle) must count as blocked
 * rather than a differential failure. Sharing one predicate keeps the two
 * readings from drifting apart (#5415).
 */

import type { SubmitOutcome } from "./container.js";

export interface GateResult {
  verdict: "blocked";
  oracle: string;
  detail: string;
}

/** The gate this response hit, or null when it is an ordinary answer. */
export function gateFor(outcome: SubmitOutcome): GateResult | null {
  const status = outcome.httpStatus;
  // A bundle that is missing answers 409 from the tool factory and 501 from the
  // capability probe; an incompatible host is 501. Both are gates, not errors.
  if (status === 409 || status === 501) {
    const code = outcome.json?.code;
    if (code === "FEATURE_NOT_INSTALLED" || code === "FEATURE_INCOMPATIBLE") {
      const feature = String(outcome.json?.featureName ?? outcome.json?.feature ?? "AI bundle");
      const reason =
        code === "FEATURE_INCOMPATIBLE"
          ? `unavailable on this host (${String(outcome.json?.compatibilityReason ?? "incompatible")})`
          : "not installed on this container";
      return {
        verdict: "blocked",
        oracle: "feature-gate",
        detail: `AI bundle ${reason}: ${feature}`,
      };
    }
  }
  if (status === 503 && /concurrent|quota|please wait/i.test(outcome.bodyText ?? "")) {
    return {
      verdict: "blocked",
      oracle: "quota-backpressure",
      detail: `refused by concurrency quota: ${(outcome.bodyText ?? "").slice(0, 160)}`,
    };
  }
  return null;
}

/**
 * Job errors that mean this container lacks the engine, not that the setting or
 * the input broke something. The packages name the missing binary directly
 * ("caire binary not found", "ffmpeg binary not found", "soffice binary not
 * found"), the media and document input handlers say the engine "is not
 * installed", and the worker rewrites a failed spawn to its own phrasing. A
 * missing feature bundle in the same text is a gate too, which reads as blocked
 * either way.
 */
const ENGINE_UNAVAILABLE =
  /binary not found|required engine binary could not be started|is not installed\b/i;

/**
 * The engine gate a failed async job hit, or null when it failed for another
 * reason. A missing binary answers 202 and fails inside the worker, so the SSE
 * frame's message is the only discriminator; the single-run lanes and the
 * settings differential both read it here (#5827, #5811).
 *
 * A timeout is not proof the engine is missing, so it is left to the caller as
 * an ordinary failure.
 */
export function engineUnavailableFor(outcome: SubmitOutcome): GateResult | null {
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
 * True when a two-run differential is blocked rather than divergent: at least
 * one run hit a gate and every run that did not is a 2xx. A 202 counts as
 * success because this lane compares ingress behaviour; the job's terminal
 * state is judged elsewhere.
 *
 * A gated run paired with a real 5xx is not blocked. It stays a failure, so a
 * genuine server error cannot hide behind a feature gate on the other value.
 */
export function differentialGate(outcomes: SubmitOutcome[]): GateResult | null {
  const gates = outcomes.map(gateFor);
  const gate = gates.find((value): value is GateResult => value !== null);
  if (!gate) return null;
  const ungatedSucceeded = outcomes.every(
    (outcome, index) =>
      gates[index] !== null || (outcome.httpStatus !== null && outcome.httpStatus < 300),
  );
  return ungatedSucceeded ? gate : null;
}
