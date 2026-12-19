import { describe, expect, it } from "vitest";
import {
  buildFileErrors,
  compactFileErrors,
  mergePreFailureFileErrors,
} from "../../../apps/api/src/lib/batch-file-errors.js";

describe("buildFileErrors (#4199)", () => {
  it("keys each failure by the upload index, not the flow index", () => {
    // Upload 0 pre-failed at ingress, so the flow's index 0 is upload 1 (#645).
    const manifest = [
      { index: 0, outputRef: "outputs/a/text.txt" },
      { index: 1, error: "No text layer", code: "NO_TEXT_LAYER" },
    ];

    expect(buildFileErrors(manifest, [1, 2])).toEqual({
      "2": { error: "No text layer", code: "NO_TEXT_LAYER" },
    });
  });

  it("drops successes and failures with no message", () => {
    const manifest = [
      { index: 0, outputRef: "outputs/a/out.png" },
      { index: 1 },
      { index: 2, error: "Corrupt image" },
    ];

    expect(buildFileErrors(manifest, null)).toEqual({ "2": { error: "Corrupt image" } });
  });

  it("is empty when every file succeeded", () => {
    expect(buildFileErrors([{ index: 0, outputRef: "outputs/a/out.png" }], [0])).toEqual({});
  });
});

describe("mergePreFailureFileErrors (#5737)", () => {
  it("adds an ingress failure's reason and code under its upload index", () => {
    // Upload 0 was empty, so flow index 0 is upload 1: the pre-failure's own
    // index is the only thing that puts its reason on the right entry.
    const merged = mergePreFailureFileErrors(
      { "2": { error: "No text layer", code: "NO_TEXT_LAYER" } },
      [
        { originalIndex: 0, filename: "empty.png", error: "File is empty" },
        { originalIndex: 1, filename: "scan.pdf", error: "No text layer", code: "NO_TEXT_LAYER" },
      ],
    );

    expect(merged).toEqual({
      "0": { error: "File is empty" },
      "1": { error: "No text layer", code: "NO_TEXT_LAYER" },
      "2": { error: "No text layer", code: "NO_TEXT_LAYER" },
    });
  });

  it("skips a fault a route queued before it recorded the upload index", () => {
    const fileErrors = { "1": { error: "Corrupt image" } };

    expect(
      mergePreFailureFileErrors(fileErrors, [
        { filename: "legacy.png", error: "File is empty" },
        { originalIndex: "0", error: "not an index" },
        { originalIndex: 2 },
      ]),
    ).toEqual(fileErrors);
  });

  it("strips internal paths, matching the batch's own error list", () => {
    const merged = mergePreFailureFileErrors({}, [
      { originalIndex: 0, error: "qpdf failed on /data/workspace/uploads/a.pdf" },
    ]);

    expect(merged).toEqual({ "0": { error: "qpdf failed on [internal]" } });
  });

  it("returns the map unchanged for a job with no pre-failures", () => {
    const fileErrors = { "0": { error: "Corrupt image" } };

    expect(mergePreFailureFileErrors(fileErrors, undefined)).toBe(fileErrors);
    expect(mergePreFailureFileErrors(fileErrors, [])).toEqual(fileErrors);
  });
});

describe("compactFileErrors (#4199)", () => {
  it("truncates a long reason so the header stays finite", () => {
    const long = "x".repeat(500);
    const compacted = compactFileErrors({ "0": { error: long, code: "NO_TEXT_LAYER" } });

    expect(compacted["0"].error).toHaveLength(240);
    expect(compacted["0"].error.endsWith("...")).toBe(true);
    expect(compacted["0"].code).toBe("NO_TEXT_LAYER");
  });

  it("keeps the earliest reasons and drops trailing ones past the header budget", () => {
    const fileErrors: Record<string, { error: string }> = {};
    for (let i = 0; i < 40; i++) fileErrors[String(i)] = { error: "y".repeat(240) };

    const compacted = compactFileErrors(fileErrors);
    const keptKeys = Object.keys(compacted);

    expect(keptKeys.length).toBeGreaterThan(0);
    expect(keptKeys.length).toBeLessThan(40);
    // A prefix, so the entries the client keeps are the first ones it reported.
    expect(keptKeys).toEqual(Object.keys(fileErrors).slice(0, keptKeys.length));
    expect(JSON.stringify(compacted).length).toBeLessThanOrEqual(6_000);
  });

  it("returns the map unchanged when it already fits", () => {
    const fileErrors = { "1": { error: "No text layer", code: "NO_TEXT_LAYER" } };
    expect(compactFileErrors(fileErrors)).toEqual(fileErrors);
  });
});
