/**
 * The canonical lane used to send an empty multipart request to the three
 * text and number calculators, which take a JSON body and no file. The route's
 * correct "Invalid settings: Required" was recorded as a harness failure
 * (#5415). These cases keep the bodies in one place and prove they drive the
 * route's pure function to a real result.
 */

import { describe, expect, it } from "vitest";
import { encodeBase64Text } from "../../../apps/api/src/lib/base64-text.js";
import { type CaseMode, convertCase } from "../../../apps/api/src/lib/convert-case.js";
import { solveProportion } from "../../../apps/api/src/lib/proportion.js";
import { TOOLS } from "../../../packages/shared/src/constants.js";
import { JSON_BODY_TOOL_BODIES } from "../../qa/lib/json-body-tools.js";

const byId = new Map(TOOLS.map((tool) => [tool.id, tool]));

describe("JSON-body tool bodies", () => {
  it("names live tools that take no file", () => {
    for (const [id, body] of Object.entries(JSON_BODY_TOOL_BODIES)) {
      const tool = byId.get(id);
      expect(tool, `${id} is not in the catalog`).toBeDefined();
      expect(tool?.acceptedInputs, `${id} accepts files`).toEqual([]);
      expect(Object.keys(body).length, `${id} body is empty`).toBeGreaterThan(0);
    }
  });

  it("converts text for convert-case", () => {
    const body = JSON_BODY_TOOL_BODIES["convert-case"];
    expect(convertCase(body.text as string, body.mode as CaseMode)).toBe("SNAPOTTER QA");
  });

  it("solves the direct proportion for proportion-calculator", () => {
    const body = JSON_BODY_TOOL_BODIES["proportion-calculator"];
    expect(solveProportion(body.a as number, body.b as number, body.c as number, "direct")).toEqual(
      {
        ok: true,
        x: 12,
      },
    );
  });

  it("encodes text for base64", () => {
    const body = JSON_BODY_TOOL_BODIES.base64;
    expect(encodeBase64Text(body.text as string, false).length).toBeGreaterThan(0);
  });
});
