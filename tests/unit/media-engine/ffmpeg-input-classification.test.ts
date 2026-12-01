import { toolInputErrorCode } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  markIfInputError,
  markIfMissingFilter,
} from "../../../packages/media-engine/src/ffmpeg.js";

type MaybeMarked = Error & { isToolInputError?: unknown };

describe("markIfInputError", () => {
  it("marks the error when stderr reports no packets received", () => {
    const err = new Error("ffmpeg exited 1: tail of stderr");
    const result = markIfInputError(
      err,
      "Finishing stream without any data written to it.\nOutput received no packets",
    ) as MaybeMarked;
    expect(result).toBe(err);
    expect(result.isToolInputError).toBe(true);
    expect(result.message).toBe("ffmpeg exited 1: tail of stderr");
  });

  it("marks the other known input-failure stderr shapes, case-insensitively", () => {
    const shapes = [
      "input.mp4: Invalid data found when processing input",
      "Could not find codec parameters for stream 0",
      "[mov,mp4,m4a,3gp,3g2,mj2] moov atom not found",
      "OUTPUT RECEIVED NO PACKETS",
    ];
    for (const stderr of shapes) {
      const marked = markIfInputError(new Error("ffmpeg exited 1: x"), stderr) as MaybeMarked;
      expect(marked.isToolInputError, stderr).toBe(true);
      // The web app translates the reason from this code (#4734).
      expect(toolInputErrorCode(marked), stderr).toBe("MEDIA_UNDECODABLE");
    }
  });

  it("leaves unrelated stderr unmarked", () => {
    const err = markIfInputError(
      new Error("ffmpeg exited 1: tail of stderr"),
      "Error while opening encoder: some libx264 build issue",
    ) as MaybeMarked;
    expect(err.isToolInputError).toBeUndefined();
    expect(err.message).toBe("ffmpeg exited 1: tail of stderr");
  });

  it("leaves empty stderr unmarked", () => {
    const err = markIfInputError(new Error("ffmpeg exited 1: "), "") as MaybeMarked;
    expect(err.isToolInputError).toBeUndefined();
  });
});

describe("markIfMissingFilter", () => {
  it("answers a missing filter as a 503 engine fault, not a bad file", () => {
    const err = markIfMissingFilter(
      new Error("ffmpeg exited 8: Error opening output files: Filter not found"),
      "[AVFilterGraph @ 0x1] No such filter: 'drawtext'\nError initializing a simple filtergraph",
    ) as Error & { statusCode?: number; code?: string; kind?: string; isToolInputError?: unknown };
    expect(err.statusCode).toBe(503);
    expect(err.code).toBe("ENGINE_UNAVAILABLE");
    expect(err.kind).toBe("operational");
    expect(err.isToolInputError).toBeUndefined();
  });

  it("matches the 'Filter not found' wording on its own", () => {
    const err = markIfMissingFilter(
      new Error("ffmpeg exited 8: x"),
      "Filter not found",
    ) as Error & {
      statusCode?: number;
    };
    expect(err.statusCode).toBe(503);
  });

  it("gates on the stderr text, not on the error's own message", () => {
    const err = markIfMissingFilter(
      new Error("ffmpeg exited 8: Filter not found"),
      "Error while filtering: Invalid option for the encoder",
    ) as Error & { statusCode?: number };
    expect(err.statusCode).toBeUndefined();
  });

  it("leaves ordinary failures without a server status, so they still read as input errors", () => {
    const bad = markIfMissingFilter(
      new Error("ffmpeg exited 1: x"),
      "Invalid data found when processing input",
    ) as Error & { statusCode?: number };
    expect(bad.statusCode).toBeUndefined();
    const unrelated = markIfMissingFilter(
      new Error("ffmpeg exited 1: x"),
      "Error while opening encoder: some libx264 build issue",
    ) as Error & { statusCode?: number };
    expect(unrelated.statusCode).toBeUndefined();
  });
});
