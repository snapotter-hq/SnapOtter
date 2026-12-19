import { FILE_NOTES_ALL_FILES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  compactFileNotes,
  pickBatchFileNotes,
  pickChildFileNotes,
} from "../../../apps/api/src/lib/batch-file-notes.js";

// #1292: a batch reports a note only for a file with something to warn about,
// so X-File-Notes stays small however many files the batch has.
describe("pickBatchFileNotes", () => {
  it("keeps a resize with its target", () => {
    expect(
      pickBatchFileNotes({ targetKb: 20, resizedTo: { width: 800, height: 600 }, jobId: "x" }),
    ).toEqual({ targetKb: 20, resizedTo: { width: 800, height: 600 } });
  });

  it("keeps dropped APNG frames with their target (#5930)", () => {
    expect(pickBatchFileNotes({ targetKb: 1, frames: { kept: 3, original: 4 } })).toEqual({
      targetKb: 1,
      frames: { kept: 3, original: 4 },
    });
    expect(pickBatchFileNotes({ targetKb: 1, frames: { kept: 3 } })).toBeUndefined();
  });

  it("keeps a missed target with its target", () => {
    expect(pickBatchFileNotes({ targetKb: 100, targetMet: false })).toEqual({
      targetKb: 100,
      targetMet: false,
    });
  });

  it.each([
    ["a met target", { targetKb: 100, targetMet: true }],
    ["a target alone", { targetKb: 20 }],
    ["an unrelated result", { jobId: "x", downloadUrl: "/d" }],
    ["an empty result", {}],
    ["no result", null],
    ["a resize missing a dimension", { targetKb: 20, resizedTo: { width: 800 } }],
    ["a resize with string dimensions", { resizedTo: { width: "800", height: "600" } }],
    ["a truthy non-boolean miss", { targetKb: 100, targetMet: "false" }],
  ])("gives nothing for %s", (_label, result) => {
    expect(pickBatchFileNotes(result as Record<string, unknown> | null)).toBeUndefined();
  });

  it("drops a non-numeric target but keeps the warning", () => {
    expect(pickBatchFileNotes({ targetKb: "100", targetMet: false })).toEqual({
      targetMet: false,
    });
  });
});

// #1303: one note every file shares goes out once, keeping X-File-Notes small.
describe("pickBatchFileNotes: chart rows (#2060)", () => {
  it("keeps Chart Maker's skipped-row count", () => {
    expect(pickBatchFileNotes({ chartRows: { charted: 4, skipped: 2 } })).toEqual({
      chartRows: { charted: 4, skipped: 2 },
    });
  });

  it("drops a malformed one", () => {
    expect(pickBatchFileNotes({ chartRows: { charted: "4", skipped: 2 } })).toBeUndefined();
  });
});

describe("pickBatchFileNotes: unreadable PDF pages (#954)", () => {
  it("keeps pdf-to-text's unreadable page count", () => {
    expect(pickBatchFileNotes({ chars: 52, unreadablePages: { count: 2, total: 5 } })).toEqual({
      unreadablePages: { count: 2, total: 5 },
    });
  });

  it("drops a malformed one", () => {
    expect(pickBatchFileNotes({ unreadablePages: { count: 2 } })).toBeUndefined();
  });
});

describe("pickBatchFileNotes: partly unreadable PDF pages (#4947)", () => {
  it("keeps pdf-to-text's partly unreadable page count", () => {
    expect(
      pickBatchFileNotes({ chars: 52, partlyUnreadablePages: { count: 1, total: 3 } }),
    ).toEqual({ partlyUnreadablePages: { count: 1, total: 3 } });
  });

  it("drops a malformed one", () => {
    expect(pickBatchFileNotes({ partlyUnreadablePages: { total: 3 } })).toBeUndefined();
  });
});

// #5704: a batch child's result carries the tool's own warnings, as a single
// run does (#5699), so a refused-resource notice survives the note rebuild.
describe("pickBatchFileNotes: tool warnings (#5704)", () => {
  const notice = (detail: string) =>
    `2 resources not fetched (remote access is disabled): ${detail}`;

  it("keeps a tool's warnings", () => {
    expect(pickBatchFileNotes({ warnings: [notice("https://example.com/x.png")] })).toEqual({
      warnings: [notice("https://example.com/x.png")],
    });
  });

  it("keeps warnings next to another note", () => {
    expect(
      pickBatchFileNotes({
        targetKb: 20,
        targetMet: false,
        warnings: [notice("https://example.com/x.png")],
      }),
    ).toEqual({
      targetKb: 20,
      targetMet: false,
      warnings: [notice("https://example.com/x.png")],
    });
  });

  it.each([
    ["a non-array", { warnings: "not a list" }],
    ["an empty list", { warnings: [] }],
    ["only blank strings", { warnings: ["", "   "] }],
    ["only non-strings", { warnings: [1, null, { note: "x" }] }],
  ])("gives nothing for %s", (_label, result) => {
    expect(pickBatchFileNotes(result as Record<string, unknown>)).toBeUndefined();
  });

  it("drops blank and non-string entries, keeping the rest", () => {
    expect(pickBatchFileNotes({ warnings: ["", 7, notice("kept")] })).toEqual({
      warnings: [notice("kept")],
    });
  });

  it("truncates a long notice so one entry stays header-sized", () => {
    const long = notice(`https://example.com/${"a".repeat(180)}.png`);
    const notes = pickBatchFileNotes({ warnings: [long] });
    expect(notes?.warnings).toHaveLength(1);
    expect(notes?.warnings?.[0]).toHaveLength(240);
    expect(notes?.warnings?.[0]?.endsWith("...")).toBe(true);
  });

  it("caps how many warnings one file carries", () => {
    const notes = pickBatchFileNotes({
      warnings: [1, 2, 3, 4, 5].map((n) => notice(`https://example.com/${n}.png`)),
    });
    expect(notes?.warnings).toHaveLength(3);
  });
});

describe("compactFileNotes", () => {
  const skip = { deepEnhanceSkipped: "unavailable" as const };
  const results = { "0": "a.png", "1": "b.png", "2": "c.png" };

  it("sends one entry when every file with a result has the same note", () => {
    expect(compactFileNotes({ "0": skip, "1": { ...skip }, "2": skip }, results)).toEqual({
      [FILE_NOTES_ALL_FILES]: skip,
    });
  });

  it.each([
    ["one file lacks the note", { "0": skip, "2": skip }],
    [
      "the notes differ",
      { "0": skip, "1": { deepEnhanceSkipped: "animated" as const }, "2": skip },
    ],
    ["no file has a note", {}],
  ])("keeps the per-file map when %s", (_label, notes) => {
    expect(compactFileNotes(notes, results)).toBe(notes);
  });

  it("leaves a single-file batch alone", () => {
    const notes = { "0": skip };
    expect(compactFileNotes(notes, { "0": "a.png" })).toBe(notes);
  });

  // #5704: a notice names its own URLs, so distinct files rarely share one and
  // compaction can't shrink the map. Each entry is capped, and a map that is
  // still too big for a header drops warnings instead of the response.
  it("keeps distinct warnings while the map fits a header", () => {
    const notes = {
      "0": { warnings: ["2 resources not fetched: https://example.com/a.png"] },
      "1": { warnings: ["2 resources not fetched: https://example.com/b.png"] },
    };
    expect(compactFileNotes(notes, { "0": "a.pdf", "1": "b.pdf" })).toBe(notes);
  });

  it("drops warnings when the per-file map would overflow the header", () => {
    const results: Record<string, string> = {};
    const notes: Record<string, { warnings: string[] }> = {};
    for (let i = 0; i < 40; i++) {
      results[String(i)] = `file-${i}.pdf`;
      notes[String(i)] = {
        warnings: [
          `2 resources not fetched (remote access is disabled): https://example.com/${i}/${"a".repeat(120)}.png`,
        ],
      };
    }
    const compacted = compactFileNotes(notes, results);
    expect(JSON.stringify(compacted).length).toBeLessThanOrEqual(6_000);
    expect(Object.values(compacted).every((note) => note.warnings === undefined)).toBe(true);
  });

  it("keeps the other note fields when warnings overflow the header", () => {
    const results: Record<string, string> = {};
    const notes: Record<string, { targetMet?: boolean; warnings: string[] }> = {};
    for (let i = 0; i < 40; i++) {
      results[String(i)] = `file-${i}.pdf`;
      notes[String(i)] = {
        targetMet: false,
        warnings: [
          `2 resources not fetched (remote access is disabled): https://example.com/${i}/${"a".repeat(120)}.png`,
        ],
      };
    }
    const compacted = compactFileNotes(notes, results);
    expect(compacted["0"]).toEqual({ targetMet: false });
    expect(JSON.stringify(compacted).length).toBeLessThanOrEqual(6_000);
  });
});

// #1303: a batch says which files skipped Deep Enhance, as a single run does (#950).
describe("pickBatchFileNotes: skipped Deep Enhance", () => {
  it.each(["failed", "unavailable", "animated"])("keeps a '%s' skip on its own", (reason) => {
    expect(pickBatchFileNotes({ deepEnhanceSkipped: reason, jobId: "x" })).toEqual({
      deepEnhanceSkipped: reason,
    });
  });

  it("drops a reason it doesn't know", () => {
    expect(pickBatchFileNotes({ deepEnhanceSkipped: "sideways" })).toBeUndefined();
  });

  it("keeps a skip alongside a resize", () => {
    expect(
      pickBatchFileNotes({
        deepEnhanceSkipped: "failed",
        targetKb: 20,
        resizedTo: { width: 10, height: 10 },
      }),
    ).toEqual({ deepEnhanceSkipped: "failed", targetKb: 20, resizedTo: { width: 10, height: 10 } });
  });
});

// #1374: a pipeline child's stored result is { stepsCompleted, steps }, with
// each step's note under steps[k].notes.
describe("pickChildFileNotes", () => {
  it("lifts a missed target out of a pipeline child's steps", () => {
    expect(
      pickChildFileNotes({
        stepsCompleted: 2,
        steps: [
          { step: 1, toolId: "resize", size: 9 },
          { step: 2, toolId: "compress-pdf", size: 8, notes: { targetKb: 100, targetMet: false } },
        ],
      }),
    ).toEqual({ targetKb: 100, targetMet: false });
  });

  it("merges every step's notes, a later step overriding an earlier field", () => {
    expect(
      pickChildFileNotes({
        steps: [
          { notes: { resizedTo: { width: 10, height: 5 }, targetMet: false, targetKb: 1 } },
          { notes: { targetMet: false, targetKb: 2 } },
        ],
      }),
    ).toEqual({ resizedTo: { width: 10, height: 5 }, targetMet: false, targetKb: 2 });
  });

  it("lets a later step's own target replace an earlier miss", () => {
    expect(
      pickChildFileNotes({
        steps: [
          { notes: { targetKb: 20, targetMet: false } },
          { notes: { targetKb: 50, resizedTo: { width: 10, height: 5 } } },
        ],
      }),
    ).toEqual({ targetKb: 50, resizedTo: { width: 10, height: 5 } });
  });

  it("reads a tool whose steps are plain strings as an ordinary result", () => {
    expect(
      pickChildFileNotes({ steps: ["detect", "restore"], targetKb: 100, targetMet: false }),
    ).toEqual({ targetKb: 100, targetMet: false });
  });

  it("gives nothing when no step has a note", () => {
    expect(pickChildFileNotes({ steps: [{ step: 1, toolId: "resize", size: 9 }] })).toBeUndefined();
  });

  it("reads a plain tool child's result as before", () => {
    expect(pickChildFileNotes({ targetKb: 100, targetMet: false })).toEqual({
      targetKb: 100,
      targetMet: false,
    });
    expect(pickChildFileNotes(null)).toBeUndefined();
  });

  it("lifts a step's warnings onto the pipeline child's note (#5704)", () => {
    expect(
      pickChildFileNotes({
        steps: [
          { step: 1, toolId: "html-to-pdf", notes: { warnings: ["2 resources not fetched"] } },
          { step: 2, toolId: "rotate-pdf" },
        ],
      }),
    ).toEqual({ warnings: ["2 resources not fetched"] });
  });
});
