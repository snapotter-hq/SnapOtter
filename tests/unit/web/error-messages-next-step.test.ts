/**
 * Error copy next-step guard (#5441).
 *
 * An error that only reports the failure leaves the user guessing. Every
 * message in `errors.codes`, plus the plain `errors.*` entries #5441 names,
 * must either carry a second sentence or contain a recognised next-step verb.
 *
 * NO_NEXT_STEP_EXEMPTIONS holds the two codes that deliberately carry no next
 * step. Both are single-sentence state reports that need no action line:
 *
 * - CANCELED: the operation was stopped on purpose. There is no action for the
 *   reader to take, so adding one would invent work.
 * - INVALID_PASSWORD: shown in the change-password form under the current
 *   password field and in Unlock PDF under the PDF password field, so the next
 *   step is the adjacent input. A sentence here would repeat it.
 *
 * Never add an entry instead of writing copy; add one only with a reason of
 * that shape. Delete an entry once its code gains a next step.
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
 * Codes that report a state without a user-side action. A deliberate
 * exemption list, not an escape hatch: see the header for why each is here.
 */
const NO_NEXT_STEP_EXEMPTIONS = new Set(["CANCELED", "INVALID_PASSWORD"]);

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

  it("walks every code in errors.codes, allowing only documented exemptions", () => {
    const offenders = Object.entries(codes)
      .filter(([code, message]) => !NO_NEXT_STEP_EXEMPTIONS.has(code) && !hasNextStep(message))
      .map(([code, message]) => `${code}: ${JSON.stringify(message)}`);
    expect(
      offenders,
      "give these codes a next step, or document them in NO_NEXT_STEP_EXEMPTIONS",
    ).toEqual([]);
  });

  it("keeps the exemption list honest", () => {
    const stale = [...NO_NEXT_STEP_EXEMPTIONS].filter((code) => !(code in codes));
    expect(stale, "NO_NEXT_STEP_EXEMPTIONS names codes that no longer exist").toEqual([]);

    const alreadyFixed = [...NO_NEXT_STEP_EXEMPTIONS].filter((code) => hasNextStep(codes[code]));
    expect(
      alreadyFixed,
      "these codes now give a next step, so remove them from the exemption list",
    ).toEqual([]);

    const scoped = [...ACTIONABLE_CODES, ...PLAIN_ERROR_KEYS].filter((code) =>
      NO_NEXT_STEP_EXEMPTIONS.has(code),
    );
    expect(scoped, "#5441's keys must not be exempted").toEqual([]);
  });
});
