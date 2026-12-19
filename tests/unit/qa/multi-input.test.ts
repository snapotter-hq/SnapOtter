/**
 * The formats and canonical lanes send one file per case. A tool that needs two
 * files then answers a correct "needs at least 2 files", and the sweep calls it
 * a failure. `replace-audio` has the same shape on its secondary field: `.aif`
 * is an audio alias that was missing from SECONDARY_ONLY, so the formats lane
 * fed a short audio file to the video primary and recorded "no video track"
 * (#5415). These cases pin both tables against the live contract.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../../packages/shared/src/constants.js";
import { SECONDARY_INPUTS, SECONDARY_ONLY } from "../../qa/lib/multi-input.js";

const byId = new Map(TOOLS.map((tool) => [tool.id, tool]));

/** Arity is generated into the contract, not carried on the shared metadata. */
const CONTRACT: Array<{ id: string; maxInputs?: number }> = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "qa", "tool-contract.json"), "utf8"),
);
const contractById = new Map(CONTRACT.map((tool) => [tool.id, tool]));

/** Extensions every audio-modality tool declares, as the catalog's audio set. */
function catalogAudioExtensions(): Set<string> {
  return new Set(
    TOOLS.filter((tool) => tool.modality === "audio").flatMap((tool) => tool.acceptedInputs),
  );
}

describe("QA secondary input tables", () => {
  it("names only tools that exist in the catalog", () => {
    for (const id of Object.keys(SECONDARY_INPUTS)) {
      expect(byId.has(id), `${id} is not in the catalog`).toBe(true);
    }
    for (const id of Object.keys(SECONDARY_ONLY)) {
      expect(byId.has(id), `${id} is not in the catalog`).toBe(true);
    }
  });

  it("feeds merge-text two files like the other merge routes", () => {
    expect(SECONDARY_INPUTS["merge-text"]).toEqual([{ field: "file", sameAsPrimary: true }]);
    expect(contractById.get("merge-text")?.maxInputs).toBeGreaterThan(1);
  });

  it("treats every audio format replace-audio declares as secondary-only", () => {
    const tool = byId.get("replace-audio");
    const pattern = SECONDARY_ONLY["replace-audio"];
    expect(tool, "replace-audio is not in the catalog").toBeDefined();
    expect(pattern, "replace-audio has no SECONDARY_ONLY entry").toBeDefined();
    const audio = catalogAudioExtensions();
    for (const ext of tool?.acceptedInputs ?? []) {
      if (!audio.has(ext)) continue;
      expect(pattern.test(ext), `${ext} is audio but was not skipped as primary`).toBe(true);
    }
  });

  it("keeps the .aif alias secondary-only", () => {
    // .aif resolves to the .aiff fixture through EXT_ALIASES, so leaving it out
    // of the regex put an audio file on replace-audio's video primary.
    expect(SECONDARY_ONLY["replace-audio"].test(".aif")).toBe(true);
    expect(SECONDARY_ONLY["replace-audio"].test(".aiff")).toBe(true);
  });

  it("keeps video formats eligible as replace-audio's primary", () => {
    for (const ext of [".mp4", ".mov", ".mkv", ".webm"]) {
      expect(SECONDARY_ONLY["replace-audio"].test(ext), ext).toBe(false);
    }
  });

  it("keeps subtitles secondary-only for the subtitle routes", () => {
    for (const id of ["burn-subtitles", "embed-subtitles"]) {
      for (const ext of [".srt", ".vtt", ".ass"]) {
        expect(SECONDARY_ONLY[id].test(ext), `${id} ${ext}`).toBe(true);
      }
      expect(SECONDARY_ONLY[id].test(".mp4")).toBe(false);
    }
  });
});
