/**
 * #4374: reverse-video refused anything over a local 300 s constant with a
 * message that named "5 minutes" rather than a configurable limit. The cap is
 * REVERSE_VIDEO_MAX_DURATION_S now, 0 means unlimited, and the refusal names
 * the configured value.
 */

import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { assertReverseDuration } from "../../../apps/api/src/lib/reverse-video-limit.js";

const originalLimit = env.REVERSE_VIDEO_MAX_DURATION_S;

afterEach(() => {
  env.REVERSE_VIDEO_MAX_DURATION_S = originalLimit;
});

describe("REVERSE_VIDEO_MAX_DURATION_S (#4374)", () => {
  it("defaults to 300 seconds", () => {
    expect(originalLimit).toBe(300);
  });

  it("accepts a clip at the limit and refuses one over it, naming the configured value", () => {
    expect(() => assertReverseDuration(300)).not.toThrow();
    expect(() => assertReverseDuration(300.5)).toThrow(
      "Reverse is limited to clips up to 300s (this clip is 301s). Raise REVERSE_VIDEO_MAX_DURATION_S for a longer clip, or set it to 0 for no limit.",
    );
  });

  it("honors a raised limit and reports it", () => {
    env.REVERSE_VIDEO_MAX_DURATION_S = 600;
    expect(() => assertReverseDuration(300)).not.toThrow();
    expect(() => assertReverseDuration(600)).not.toThrow();
    expect(() => assertReverseDuration(601)).toThrow(/Reverse is limited to clips up to 600s/);
  });

  it("treats 0 as unlimited", () => {
    env.REVERSE_VIDEO_MAX_DURATION_S = 0;
    expect(() => assertReverseDuration(10_000)).not.toThrow();
  });

  it("lets a clip of unknown duration through; the job deadline still bounds it", () => {
    expect(() => assertReverseDuration(null)).not.toThrow();
    expect(() => assertReverseDuration(undefined)).not.toThrow();
    expect(() => assertReverseDuration(Number.NaN)).not.toThrow();
  });
});
