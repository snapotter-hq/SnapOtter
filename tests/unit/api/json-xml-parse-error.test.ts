/**
 * fast-xml-parser refuses a DOCTYPE external entity (its XXE guard) by throwing
 * a plain Error, which classifyError read as our bug and sent to Sentry
 * (NODE-9Y). The XML -> JSON direction now reports it as a 400 input error,
 * like the JSON direction does for invalid JSON (#4204).
 */
import { describe, expect, it } from "vitest";
import { classifyError } from "../../../apps/api/src/lib/error-report.js";
import { InputValidationError } from "../../../apps/api/src/modality/contract.js";
import { parseXmlDocument } from "../../../apps/api/src/routes/tools/json-xml.js";

const EXTERNAL_ENTITY = '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/hostname">]><a>&x;</a>';

describe("parseXmlDocument", () => {
  it("reports an external entity as a 400 input error, not a bug", () => {
    let error: unknown;
    try {
      parseXmlDocument(EXTERNAL_ENTITY);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(InputValidationError);
    expect(error).toMatchObject({
      statusCode: 400,
      message: "XML parse failed: External entities are not supported",
    });
    // What the worker runs on a thrown tool error; "bug" is what went to Sentry.
    expect(classifyError(error, "worker")).toBe("expected");
  });

  it("still parses ordinary XML", () => {
    expect(parseXmlDocument("<a><b>1</b></a>")).toEqual({ a: { b: 1 } });
  });

  it("keeps the nesting cap as a coded 400", () => {
    const deep = `${"<a>".repeat(150)}x${"</a>".repeat(150)}`;
    expect(() => parseXmlDocument(deep)).toThrowError(
      expect.objectContaining({ name: "InputValidationError", code: "NESTING_TOO_DEEP" }),
    );
  });
});
