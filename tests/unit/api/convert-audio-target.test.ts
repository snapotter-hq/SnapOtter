import { describe, expect, it } from "vitest";
import {
  smallestTargetKbFor,
  TARGET_MAX_KBPS,
  TARGET_MIN_KBPS,
  targetBitrateCeiling,
  targetBitrateKbps,
} from "../../../apps/api/src/routes/tools/convert-audio.js";

describe("targetBitrateKbps", () => {
  it("rounds down so the estimate never spends over the byte budget", () => {
    // 32,000 bytes over one second is 250.88 kbps after the 2% headroom.
    expect(targetBitrateKbps(32_000, 1)).toBe(250);
    expect(targetBitrateKbps(10_000_000, 600)).toBe(130);
  });

  it("scales with duration: the same budget buys a lower bitrate over a longer clip", () => {
    expect(targetBitrateKbps(5_000_000, 150)).toBe(261);
    expect(targetBitrateKbps(5_000_000, 300)).toBe(130);
  });
});

describe("targetBitrateCeiling", () => {
  it("caps MP3 at the rate libmp3lame silently clamps to at low sample rates", () => {
    expect(targetBitrateCeiling("mp3", 8000)).toBe(64);
    expect(targetBitrateCeiling("mp3", 16000)).toBe(160);
    expect(targetBitrateCeiling("mp3", 22050)).toBe(160);
  });

  it("allows the full range at normal rates, for M4A, and when the rate is unknown", () => {
    expect(targetBitrateCeiling("mp3", 44100)).toBe(TARGET_MAX_KBPS);
    expect(targetBitrateCeiling("mp3", 48000)).toBe(TARGET_MAX_KBPS);
    expect(targetBitrateCeiling("m4a", 8000)).toBe(TARGET_MAX_KBPS);
    expect(targetBitrateCeiling("mp3", null)).toBe(TARGET_MAX_KBPS);
  });
});

describe("smallestTargetKbFor", () => {
  it("is the floor bitrate's bytes over the duration, rounded up", () => {
    expect(smallestTargetKbFor(1)).toBe(TARGET_MIN_KBPS / 8);
    expect(smallestTargetKbFor(61)).toBe(244);
    expect(smallestTargetKbFor(0.1)).toBe(1);
  });
});
