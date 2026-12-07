/**
 * Error copy next-step guard (#5441).
 *
 * An error that only reports the failure leaves the user guessing. Every
 * message in `errors.codes`, plus the plain `errors.*` entries #5441 names,
 * must either carry a second sentence or contain a recognised next-step verb.
 *
 * The codes in LEGACY_NO_NEXT_STEP predate this guard and are single-sentence
 * state reports whose next step lives in the surrounding UI (an invalid form
 * field, a disabled account, a terminal cancellation). #5441 scoped itself to
 * nine strings, so the rest are recorded here as debt tracked in #5681. Delete
 * an entry once its code gains a next step; never add one instead of writing
 * copy.
 */

import { en } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

/** Imperative verbs that name something the reader can do next. */
const NEXT_STEP_VERBS = [
  "add",
  "adjust",
  "ask",
  "cancel",
  "change",
  "check",
  "choose",
  "contact",
  "convert",
  "delete",
  "download",
  "embed",
  "enable",
  "enter",
  "fix",
  "install",
  "keep",
  "lower",
  "make",
  "move",
  "open",
  "pick",
  "provide",
  "raise",
  "reduce",
  "refresh",
  "reload",
  "remove",
  "rename",
  "repair",
  "restart",
  "retry",
  "run",
  "save",
  "select",
  "set",
  "sign",
  "simplify",
  "split",
  "start",
  "switch",
  "try",
  "turn",
  "type",
  "unlock",
  "update",
  "upload",
  "use",
  "verify",
  "wait",
];

const NEXT_STEP_PATTERN = new RegExp(`\\b(${NEXT_STEP_VERBS.join("|")})\\b`, "i");
/** A sentence break followed by more text: "That failed. Do this." */
const SECOND_SENTENCE = /[.!?]\s+\S/;

function hasNextStep(message: string): boolean {
  return SECOND_SENTENCE.test(message) || NEXT_STEP_PATTERN.test(message);
}

/**
 * The #5441 keys are held to the stronger bar: an explicit second sentence.
 * The verb scan alone let "too large to upload" through, where "upload" names
 * the failure rather than an action.
 */
function hasNextStepSentence(message: string): boolean {
  return SECOND_SENTENCE.test(message);
}

/**
 * Pre-existing codes that report a state without a user-side action. This is a
 * debt register, not an escape hatch: each entry should be removed as the copy
 * is brought up to the #5441 bar.
 */
const LEGACY_NO_NEXT_STEP = new Set([
  "BROWSER_NOT_AVAILABLE",
  "CANCELED",
  "DECODED_DATA_NOT_TEXT",
  "DEPENDENCY_VALIDATION_FAILED",
  "ENGINE_UNAVAILABLE",
  "ESCALATION_DENIED",
  "FEATURE_NOT_INSTALLED",
  "FEATURE_NOT_LICENSED",
  "INPUT_MISSING",
  "INVALID_CIDR",
  "INVALID_PASSWORD",
  "INVALID_STORED_NAME",
  "LAST_ADMIN",
  "METADATA_DAMAGED",
  "NOT_ANIMATED",
  "PAGE_OUT_OF_RANGE",
  "STAGED_DISCARD_FAILED",
  "SVG_TOO_LARGE",
  "TOO_MANY_FRAMES",
  "UNKNOWN_ROLE",
  "UNKNOWN_SETTING",
  "UNKNOWN_TEAM",
  "USER_DISABLED",
  "USER_LIMIT_REACHED",
]);

/** The plain `errors.*` entries #5441 requires to carry a next step. */
const PLAIN_ERROR_KEYS = ["deleteFailed", "generic", "networkFailed", "resetFailed"] as const;

/** The code entries #5441 requires to carry a next step. */
const ACTIONABLE_CODES = [
  "FEATURE_CPU_UNSUPPORTED",
  "FST_REQ_FILE_TOO_LARGE",
  "READONLY_SETTING",
  "STORAGE_QUOTA_EXCEEDED",
  "TARGET_SIZE_EXCEEDED",
] as const;

describe("error messages give a next step", () => {
  const codes = en.errors.codes as Record<string, string>;

  it.each(PLAIN_ERROR_KEYS)("%s tells the user what to do next", (key) => {
    const message = en.errors[key];
    expect(hasNextStepSentence(message), `${key}: ${JSON.stringify(message)}`).toBe(true);
  });

  it.each(ACTIONABLE_CODES)("%s tells the user what to do next", (code) => {
    const message = codes[code];
    expect(message, `errors.codes.${code} is missing`).toBeDefined();
    expect(hasNextStepSentence(message), `${code}: ${JSON.stringify(message)}`).toBe(true);
  });

  it("walks every code in errors.codes, allowing only documented legacy entries", () => {
    const offenders = Object.entries(codes)
      .filter(([code, message]) => !LEGACY_NO_NEXT_STEP.has(code) && !hasNextStep(message))
      .map(([code, message]) => `${code}: ${JSON.stringify(message)}`);
    expect(
      offenders,
      "give these codes a next step, or document them in LEGACY_NO_NEXT_STEP",
    ).toEqual([]);
  });

  it("keeps the legacy list honest", () => {
    const stale = [...LEGACY_NO_NEXT_STEP].filter((code) => !(code in codes));
    expect(stale, "LEGACY_NO_NEXT_STEP names codes that no longer exist").toEqual([]);

    const alreadyFixed = [...LEGACY_NO_NEXT_STEP].filter((code) => hasNextStep(codes[code]));
    expect(
      alreadyFixed,
      "these codes now give a next step, so remove them from the legacy list",
    ).toEqual([]);

    const scoped = [...ACTIONABLE_CODES, ...PLAIN_ERROR_KEYS].filter((code) =>
      LEGACY_NO_NEXT_STEP.has(code),
    );
    expect(scoped, "#5441's keys must not be exempted").toEqual([]);
  });
});
