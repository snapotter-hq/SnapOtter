/**
 * Routes that take a JSON body and no file.
 *
 * The canonical and generators lanes drive these through the JSON path. Before
 * this they were handed an empty multipart request and the route's correct
 * "Invalid settings: Required" was recorded as a failure (#5415).
 *
 * Kept out of api-sweep.mts so the bodies can be unit-tested against the pure
 * functions each route delegates to.
 */

export const JSON_BODY_TOOL_BODIES: Record<string, Record<string, unknown>> = {
  "convert-case": { text: "SnapOtter QA", mode: "upper" },
  // Direct proportion: 2 / 4 = 6 / x, so x is 12.
  "proportion-calculator": { a: 2, b: 4, c: 6 },
  base64: { text: "SnapOtter QA", mode: "encode" },
};
