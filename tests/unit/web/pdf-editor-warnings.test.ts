import { en } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { warningMessage } from "../../../apps/web/src/lib/pdf-editor/warnings.js";

// Every ApplyWarning code in packages/shared/src/pdf-editor/inspect-types.ts.
const CODES = [
  "FONT_FALLBACK",
  "SPAN_NOT_FOUND",
  "TEXT_EDIT_REDACTED",
  "TEXT_OVERFLOW",
  "REDACT_NO_MATCH",
  "SIGNATURE_INVALIDATED",
  "FIELD_NOT_FOUND",
  "ANNOT_NOT_FOUND",
  "XFA_PRESENT",
  "TAGS_STALE",
  "ROTATION_SNAPPED",
] as const;

describe("save warning messages", () => {
  it("has its own copy for every warning code", () => {
    expect(Object.keys(en.pdfEditor.warnings.codes).sort()).toEqual([...CODES].sort());
    const messages = CODES.map((code) => warningMessage(en, { code }));
    for (const message of messages) {
      expect(message).not.toBe(en.pdfEditor.warnings.unknown);
      expect(message.length).toBeGreaterThan(0);
    }
    expect(new Set(messages).size).toBe(CODES.length);
  });

  it("uses the generic copy for a code this build does not know", () => {
    const code = "SOMETHING_NEW" as unknown as (typeof CODES)[number];
    expect(warningMessage(en, { code })).toBe(en.pdfEditor.warnings.unknown);
    const inherited = "toString" as unknown as (typeof CODES)[number];
    expect(warningMessage(en, { code: inherited })).toBe(en.pdfEditor.warnings.unknown);
  });
});
