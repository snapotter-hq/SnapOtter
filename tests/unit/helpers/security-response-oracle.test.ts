import { describe, expect, it } from "vitest";
import { expectHandledOutcome } from "../../helpers/security-response-oracle.js";

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("expectHandledOutcome control cases", () => {
  it("accepts a 200 with a non-empty, clean result", () => {
    expect(() => expectHandledOutcome({ statusCode: 200, rawPayload: PNG_HEADER })).not.toThrow();
  });

  it("accepts a 400 and a 422 that carry a JSON error", () => {
    const body = JSON.stringify({ error: "Invalid SVG" });
    expect(() => expectHandledOutcome({ statusCode: 400, rawPayload: body })).not.toThrow();
    expect(() => expectHandledOutcome({ statusCode: 422, rawPayload: body })).not.toThrow();
  });

  it("rejects a 200 with an empty body", () => {
    expect(() => expectHandledOutcome({ statusCode: 200, rawPayload: "" })).toThrow();
  });

  it("rejects a 200 whose output still carries a script element", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    expect(() => expectHandledOutcome({ statusCode: 200, rawPayload: svg })).toThrow(
      /active content/,
    );
  });

  it("rejects a 200 whose output still carries a foreignObject or javascript: URI", () => {
    const foreign = "<svg><foreignObject><div>x</div></foreignObject></svg>";
    const scheme = '<svg><a href="javascript:alert(1)"/></svg>';
    expect(() => expectHandledOutcome({ statusCode: 200, rawPayload: foreign })).toThrow();
    expect(() => expectHandledOutcome({ statusCode: 200, rawPayload: scheme })).toThrow();
  });

  it("rejects a 400 whose body is an HTML error page or a stack trace", () => {
    expect(() =>
      expectHandledOutcome({ statusCode: 400, rawPayload: "<html>Bad Request</html>" }),
    ).toThrow(/must be JSON/);
    expect(() =>
      expectHandledOutcome({ statusCode: 422, rawPayload: JSON.stringify({ message: "x" }) }),
    ).toThrow();
  });

  it("rejects a 500 even when its body is valid JSON", () => {
    expect(() =>
      expectHandledOutcome({ statusCode: 500, rawPayload: JSON.stringify({ error: "boom" }) }),
    ).toThrow(/server fault/);
  });
});
