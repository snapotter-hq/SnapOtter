import { describe, expect, it } from "vitest";
import { expectOutcome } from "../../helpers/response-oracle.js";

const json = (value: unknown) => JSON.stringify(value);

describe("expectOutcome control cases", () => {
  it("accepts a 409 only when it declares FEATURE_NOT_INSTALLED", () => {
    const body = json({ error: "Feature not installed", code: "FEATURE_NOT_INSTALLED" });
    expect(() => expectOutcome({ statusCode: 409, rawPayload: body }, [202, 409])).not.toThrow();
  });

  it("accepts a 409 that declares the feature as incompatible with this host", () => {
    const body = json({ error: "Feature not installed", code: "FEATURE_INCOMPATIBLE" });
    expect(() => expectOutcome({ statusCode: 409, rawPayload: body }, [200, 409])).not.toThrow();
  });

  it("accepts a 409 conflict that is not a feature gate", () => {
    const body = json({ error: "Job id already in use", code: "CONFLICT" });
    expect(() => expectOutcome({ statusCode: 409, rawPayload: body }, [202, 409])).not.toThrow();
  });

  it("accepts a 501 that declares the feature as incompatible with this host", () => {
    const body = json({ error: "OCR not supported here", code: "FEATURE_INCOMPATIBLE" });
    expect(() => expectOutcome({ statusCode: 501, rawPayload: body }, [200, 501])).not.toThrow();
  });

  it("rejects a 501 that does not declare the feature, even though 501 is listed", () => {
    expect(() =>
      expectOutcome(
        { statusCode: 501, rawPayload: json({ error: "not implemented" }) },
        [202, 501],
      ),
    ).toThrow();
  });

  it("accepts a 503 only when it declares ENGINE_UNAVAILABLE", () => {
    const body = json({ error: "encoder missing", code: "ENGINE_UNAVAILABLE" });
    expect(() => expectOutcome({ statusCode: 503, rawPayload: body }, [200, 503])).not.toThrow();
    expect(() =>
      expectOutcome({ statusCode: 503, rawPayload: json({ error: "down" }) }, [200, 503]),
    ).toThrow();
  });

  it("rejects a status that is not in the allowed list", () => {
    expect(() =>
      expectOutcome({ statusCode: 422, rawPayload: json({ error: "x" }) }, [200, 202]),
    ).toThrow();
  });

  it("fails a 500 even when it is listed as allowed", () => {
    expect(() =>
      expectOutcome({ statusCode: 500, rawPayload: json({ error: "boom" }) }, [200, 500]),
    ).toThrow(/server fault/);
  });

  it("requires a JSON error body on a 4xx", () => {
    expect(() =>
      expectOutcome({ statusCode: 400, rawPayload: "<html>Bad</html>" }, [400, 422]),
    ).toThrow(/JSON/);
  });

  it("rejects a 202 that does not name the queued job", () => {
    expect(() =>
      expectOutcome({ statusCode: 202, rawPayload: json({ error: "Internal" }) }, [202]),
    ).toThrow();
    expect(() =>
      expectOutcome({ statusCode: 202, rawPayload: json({ jobId: "j-1" }) }, [202]),
    ).not.toThrow();
  });

  it("rejects active content that uses an event handler, iframe, or object", () => {
    for (const payload of [
      '<svg onload="alert(1)"/>',
      "<img src=x onerror=alert(1)>",
      '<iframe src="x"></iframe>',
      "<embed src=x>",
      "<object data=x></object>",
      "data:text/html,<b>x</b>",
    ]) {
      expect(() => expectOutcome({ statusCode: 200, rawPayload: payload }, [200]), payload).toThrow(
        /active content/,
      );
    }
  });

  it("rejects a 200 with an empty body or active content", () => {
    expect(() => expectOutcome({ statusCode: 200, rawPayload: "" }, [200])).toThrow();
    expect(() =>
      expectOutcome({ statusCode: 200, rawPayload: "<svg><script>x</script></svg>" }, [200]),
    ).toThrow(/active content/);
  });
});
