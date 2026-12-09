import { describe, expect, it, vi } from "vitest";
import { asFileErrors, parseFileErrorsHeader } from "@/lib/batch-file-errors";

describe("asFileErrors (#4199)", () => {
  it("keeps a reason with its code, keyed by upload index", () => {
    expect(
      asFileErrors({
        "1": { error: "This PDF has no extractable text layer.", code: "NO_TEXT_LAYER" },
        "2": { error: "File is empty" },
      }),
    ).toEqual({
      "1": { error: "This PDF has no extractable text layer.", code: "NO_TEXT_LAYER" },
      "2": { error: "File is empty" },
    });
  });

  it("drops entries that aren't a non-empty message", () => {
    expect(
      asFileErrors({
        "0": null,
        "1": "not an object",
        "2": { error: "   " },
        "3": { error: 42 },
        "4": { code: "NO_TEXT_LAYER" },
      }),
    ).toEqual({});
  });

  it("ignores anything that isn't a plain object", () => {
    expect(asFileErrors(null)).toEqual({});
    expect(asFileErrors("x")).toEqual({});
    expect(asFileErrors([{ error: "nope" }])).toEqual({});
  });

  it("drops an empty or non-string code", () => {
    expect(asFileErrors({ "0": { error: "broken", code: "" } })).toEqual({
      "0": { error: "broken" },
    });
    expect(asFileErrors({ "0": { error: "broken", code: 7 } })).toEqual({
      "0": { error: "broken" },
    });
  });
});

describe("parseFileErrorsHeader (#4199)", () => {
  it("decodes the batch route's header", () => {
    const header = encodeURIComponent(
      JSON.stringify({ "1": { error: "No text layer", code: "NO_TEXT_LAYER" } }),
    );
    expect(parseFileErrorsHeader(header)).toEqual({
      "1": { error: "No text layer", code: "NO_TEXT_LAYER" },
    });
  });

  it("treats a missing header as no reasons, for an older server", () => {
    expect(parseFileErrorsHeader(null)).toEqual({});
  });

  it("keeps the results settling when the header is junk, and logs it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseFileErrorsHeader("%ZZ")).toEqual({});
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
