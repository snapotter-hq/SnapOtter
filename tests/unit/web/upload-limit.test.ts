import { describe, expect, it } from "vitest";
import {
  formatUploadLimitMb,
  parseMaxUploadSizeMb,
  uploadLimitFromErrorBody,
} from "@/lib/upload-limit";

describe("parseMaxUploadSizeMb", () => {
  it.each([
    [100, 100],
    [0.5, 0.5],
    [0, 0],
    [-1, 0],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    ["100", 0],
    [null, 0],
    [undefined, 0],
  ])("reads %s as %s", (value, expected) => {
    expect(parseMaxUploadSizeMb(value)).toBe(expected);
  });
});

describe("formatUploadLimitMb", () => {
  it.each([
    [100, "100 MB"],
    [10.5, "10.5 MB"],
    [0.5, "512 KB"],
    [1024 / (1024 * 1024), "1 KB"],
  ])("formats %s as %s", (limitMb, expected) => {
    expect(formatUploadLimitMb(limitMb)).toBe(expected);
  });

  it("never renders a positive cap as 0 MB", () => {
    expect(formatUploadLimitMb(0.0001)).not.toBe("0 MB");
  });
});

describe("uploadLimitFromErrorBody", () => {
  it("reads the limit from the API's details", () => {
    expect(uploadLimitFromErrorBody({ error: "too large", details: { maxUploadSizeMb: 25 } })).toBe(
      25,
    );
  });

  it.each([
    ["an HTML proxy page", "<html>413</html>"],
    ["an empty body", ""],
    ["a body without details", { error: "File exceeds the upload limit" }],
    ["string details", { error: "too large", details: "Max 100 MB" }],
    ["zero", { error: "too large", details: { maxUploadSizeMb: 0 } }],
  ])("reads no limit from %s", (_label, body) => {
    expect(uploadLimitFromErrorBody(body)).toBe(0);
  });
});
