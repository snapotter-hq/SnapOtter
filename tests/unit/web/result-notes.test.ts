import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asNotesMap,
  hasResultWarning,
  parseFileNotesHeader,
  pickPipelineResultNotes,
  pickResultNotes,
  resultWarningKey,
} from "@/lib/result-notes";

afterEach(() => {
  vi.restoreAllMocks();
});

// #2060: Chart Maker's rows left out ride the same notes. The panel says so;
// the thumbnail badge's text only covers compress's cases, so it isn't one.
describe("pickResultNotes: chart rows", () => {
  it("keeps the counts and nothing malformed", () => {
    expect(pickResultNotes({ jobId: "x", chartRows: { charted: 4, skipped: 2 } })).toEqual({
      chartRows: { charted: 4, skipped: 2 },
    });
    expect(pickResultNotes({ chartRows: { charted: 4 } })).toBeNull();
  });

  it("doesn't put a resize badge on them", () => {
    expect(hasResultWarning({ chartRows: { charted: 4, skipped: 2 } })).toBe(false);
  });
});

// #954: pdf-to-text says how many pages had no readable text layer.
describe("pickResultNotes: unreadable PDF pages", () => {
  it("keeps the counts and nothing malformed", () => {
    expect(pickResultNotes({ chars: 52, unreadablePages: { count: 2, total: 5 } })).toEqual({
      unreadablePages: { count: 2, total: 5 },
    });
    expect(pickResultNotes({ unreadablePages: { count: "2", total: 5 } })).toBeNull();
  });

  it("doesn't put a resize badge on them", () => {
    expect(hasResultWarning({ unreadablePages: { count: 2, total: 5 } })).toBe(false);
  });
});

// #4947: and how many readable pages also held a line in an unreadable font.
describe("pickResultNotes: partly unreadable PDF pages", () => {
  it("keeps the counts and nothing malformed", () => {
    expect(pickResultNotes({ chars: 52, partlyUnreadablePages: { count: 1, total: 3 } })).toEqual({
      partlyUnreadablePages: { count: 1, total: 3 },
    });
    expect(pickResultNotes({ partlyUnreadablePages: { count: 1, total: "3" } })).toBeNull();
  });

  it("doesn't put a resize badge on them", () => {
    expect(hasResultWarning({ partlyUnreadablePages: { count: 1, total: 3 } })).toBe(false);
  });
});

// #5699: a tool's non-fatal notices ride the same notes, one entry per line.
describe("pickResultNotes: tool warnings", () => {
  it("keeps non-empty warning strings in order", () => {
    const warnings = [
      "2 resources not fetched (remote access is disabled): https://cdn/a.png, https://cdn/b.css",
      "1 resource not fetched (remote access is disabled): file:///x.png",
    ];
    expect(pickResultNotes({ jobId: "x", warnings })).toEqual({ warnings });
  });

  it("drops malformed entries and an empty list", () => {
    expect(pickResultNotes({ warnings: "nope" })).toBeNull();
    expect(pickResultNotes({ warnings: [] })).toBeNull();
    expect(pickResultNotes({ warnings: ["kept", 2, "", "   "] })).toEqual({ warnings: ["kept"] });
  });

  it("doesn't put a resize badge on them", () => {
    expect(hasResultWarning({ warnings: ["something was skipped"] })).toBe(false);
  });
});

// #1292: the notes a result carries beyond the file itself.
describe("pickResultNotes", () => {
  it("keeps resizedTo, targetKb and targetMet and nothing else", () => {
    expect(
      pickResultNotes({
        jobId: "x",
        downloadUrl: "/d",
        targetKb: 20,
        targetMet: true,
        resizedTo: { width: 800, height: 600 },
      }),
    ).toEqual({ targetKb: 20, targetMet: true, resizedTo: { width: 800, height: 600 } });
  });

  it.each([
    ["null", null],
    ["a string", "notes"],
    ["an empty object", {}],
    ["only unrelated keys", { jobId: "x" }],
    ["malformed fields", { targetKb: "20", targetMet: "false", resizedTo: { width: 1 } }],
  ])("gives null for %s", (_label, source) => {
    expect(pickResultNotes(source)).toBeNull();
  });

  // #1303: Image Enhancement's skipped Deep Enhance rides the same notes.
  it.each(["failed", "unavailable", "animated"])("keeps a '%s' Deep Enhance skip", (reason) => {
    expect(pickResultNotes({ jobId: "x", deepEnhanceSkipped: reason })).toEqual({
      deepEnhanceSkipped: reason,
    });
  });

  it("drops a Deep Enhance reason it doesn't know", () => {
    expect(pickResultNotes({ deepEnhanceSkipped: "sideways" })).toBeNull();
  });

  // #1065: minimum-size mode says which lever reached the floor.
  it("keeps minimum-size notes and what the tool did", () => {
    expect(
      pickResultNotes({
        jobId: "x",
        minSizeKb: 20,
        minSizeUpscaledTo: { width: 1600, height: 1200 },
        minSizePadded: true,
      }),
    ).toEqual({
      minSizeKb: 20,
      minSizeUpscaledTo: { width: 1600, height: 1200 },
      minSizePadded: true,
    });
    expect(pickResultNotes({ minSizeKb: 20, minSizeAlreadyAbove: true })).toEqual({
      minSizeKb: 20,
      minSizeAlreadyAbove: true,
    });
  });

  it("drops a malformed minimum-size upscale", () => {
    expect(pickResultNotes({ minSizeKb: 20, minSizeUpscaledTo: { width: 1 } })).toEqual({
      minSizeKb: 20,
    });
  });
});

// #5930: compress kept fewer frames of an animated PNG to reach its target.
describe("pickResultNotes: dropped APNG frames", () => {
  it("keeps the counts and nothing malformed", () => {
    expect(pickResultNotes({ targetKb: 1, frames: { kept: 3, original: 4 } })).toEqual({
      targetKb: 1,
      frames: { kept: 3, original: 4 },
    });
    expect(pickResultNotes({ frames: { kept: 3 } })).toBeNull();
    expect(pickResultNotes({ frames: { kept: "3", original: 4 } })).toBeNull();
  });

  it("flags the result and names the dropped frames", () => {
    const notes = { targetKb: 1, frames: { kept: 3, original: 4 } };
    expect(hasResultWarning(notes)).toBe(true);
    expect(resultWarningKey(notes)).toBe("resultFramesDropped");
  });

  it("names the resize when the animation also had to shrink", () => {
    expect(
      resultWarningKey({ resizedTo: { width: 27, height: 27 }, frames: { kept: 2, original: 4 } }),
    ).toBe("resultResizedToFit");
    expect(resultWarningKey({ targetMet: false, frames: { kept: 2, original: 4 } })).toBe(
      "resultMissedTarget",
    );
  });
});

describe("hasResultWarning", () => {
  it("flags a resize or a missed target, not a met one", () => {
    expect(hasResultWarning({ resizedTo: { width: 1, height: 1 } })).toBe(true);
    expect(hasResultWarning({ targetMet: false })).toBe(true);
    expect(hasResultWarning({ targetKb: 20, targetMet: true })).toBe(false);
    expect(hasResultWarning(null)).toBe(false);
  });

  it("leaves a skipped Deep Enhance to the panel's summary line (#1303)", () => {
    expect(hasResultWarning({ deepEnhanceSkipped: "failed" })).toBe(false);
  });
});

describe("parseFileNotesHeader", () => {
  it("decodes the header's map", () => {
    const map = { "1": { targetMet: false, targetKb: 100 } };
    expect(parseFileNotesHeader(encodeURIComponent(JSON.stringify(map)))).toEqual(map);
  });

  it("treats a missing header (an older server) as no notes, quietly", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseFileNotesHeader(null)).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ["unparseable JSON", "%7Bnot-json"],
    ["a null", encodeURIComponent("null")],
    ["an array", encodeURIComponent("[1,2]")],
    ["a bad escape", "%E0%A4%A"],
  ])("logs and ignores %s instead of failing the batch", (_label, header) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseFileNotesHeader(header)).toEqual({});
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("asNotesMap", () => {
  it("passes an object through and replaces anything else with an empty map", () => {
    expect(asNotesMap({ "0": {} })).toEqual({ "0": {} });
    expect(asNotesMap(null)).toEqual({});
    expect(asNotesMap(undefined)).toEqual({});
    expect(asNotesMap([])).toEqual({});
    expect(asNotesMap("x")).toEqual({});
  });
});

// #4542: a single-file pipeline's notes ride each step record, merged the way
// the server merges a pipeline batch child's (#1374).
describe("pickPipelineResultNotes", () => {
  it("picks a step's missed target", () => {
    expect(
      pickPipelineResultNotes({
        steps: [
          { step: 1, toolId: "compress-pdf", size: 9, notes: { targetKb: 1, targetMet: false } },
        ],
      }),
    ).toEqual({ targetKb: 1, targetMet: false });
  });

  it("lets a later step's target verdict replace an earlier one", () => {
    expect(
      pickPipelineResultNotes({
        steps: [
          { step: 1, notes: { targetKb: 1, targetMet: false } },
          { step: 2, notes: { targetKb: 50, resizedTo: { width: 10, height: 20 } } },
        ],
      }),
    ).toEqual({ targetKb: 50, resizedTo: { width: 10, height: 20 } });
  });

  it("keeps an earlier step's other notes when a later one has a target", () => {
    expect(
      pickPipelineResultNotes({
        steps: [
          { step: 1, notes: { deepEnhanceSkipped: "unavailable" } },
          { step: 2, notes: { targetKb: 5, targetMet: false } },
        ],
      }),
    ).toEqual({ deepEnhanceSkipped: "unavailable", targetKb: 5, targetMet: false });
  });

  it("keeps a missed target when a later step has nothing to say", () => {
    expect(
      pickPipelineResultNotes({
        steps: [{ step: 1, notes: { targetKb: 1, targetMet: false } }, { step: 2 }],
      }),
    ).toEqual({ targetKb: 1, targetMet: false });
  });

  it.each([
    ["no steps", { jobId: "x" }],
    ["steps without notes", { steps: [{ step: 1 }, null, "resize"] }],
    [
      "malformed notes",
      {
        steps: [
          { step: 1, notes: "late" },
          { step: 2, notes: { targetMet: "no" } },
        ],
      },
    ],
    ["a non-object", null],
  ])("is null for %s", (_label, result) => {
    expect(pickPipelineResultNotes(result)).toBeNull();
  });
});
