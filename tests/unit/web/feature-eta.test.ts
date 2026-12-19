// Issue #1050: the install ETA used to be a straight line from the bundle's
// start time. After a reload that clock restarted, so 60% read as "less than a
// minute", and every post-download stage sat at a parked percent, so those
// stages read as "less than a minute" for minutes on end. The estimate now
// comes from the byte rate over a short window of real download frames, and
// disappears when the frames stop carrying bytes.
import { describe, expect, it } from "vitest";
import {
  type ByteSample,
  ETA_WINDOW_MS,
  estimateRemainingMs,
  pushByteSample,
} from "@/lib/feature-eta";

const MB = 1024 * 1024;

function samples(...points: Array<[number, number]>): ByteSample[] {
  return points.map(([at, bytes]) => ({ at, bytes }));
}

describe("estimateRemainingMs", () => {
  it("divides the bytes left by the rate over the sample window", () => {
    // 100 MB in 10 s is 10 MB/s; 150 MB of the 250 MB left is 15 s.
    const window = samples([0, 0], [5_000, 50 * MB], [10_000, 100 * MB]);
    expect(estimateRemainingMs(window, 250 * MB, 10_000)).toBe(15_000);
  });

  it("returns null with a single frame, the state after a page reload", () => {
    // The reload path recovers one frame from the server and no history, so
    // there is no rate to divide by and the estimate has to wait.
    expect(estimateRemainingMs(samples([10_000, 2_000 * MB]), 5_000 * MB, 10_000)).toBeNull();
  });

  it("returns null without a byte total", () => {
    const window = samples([0, 0], [5_000, 50 * MB]);
    expect(estimateRemainingMs(window, null, 5_000)).toBeNull();
    expect(estimateRemainingMs(window, 0, 5_000)).toBeNull();
    expect(estimateRemainingMs(window, Number.NaN, 5_000)).toBeNull();
  });

  it("returns null once the sampled window has aged out", () => {
    // A stalled download stops framing; the stale rate must not keep the ETA
    // on screen.
    const window = samples([0, 0], [5_000, 50 * MB]);
    expect(estimateRemainingMs(window, 500 * MB, 5_000 + ETA_WINDOW_MS)).toBeNull();
  });

  it("returns null when the byte count is not moving forward", () => {
    expect(
      estimateRemainingMs(samples([0, 50 * MB], [5_000, 50 * MB]), 100 * MB, 5_000),
    ).toBeNull();
    expect(
      estimateRemainingMs(samples([0, 50 * MB], [5_000, 40 * MB]), 100 * MB, 5_000),
    ).toBeNull();
  });

  it("clamps to zero once the download has reached its total", () => {
    const window = samples([0, 0], [5_000, 500 * MB]);
    expect(estimateRemainingMs(window, 500 * MB, 5_000)).toBe(0);
  });
});

describe("pushByteSample", () => {
  it("ignores a repeat of the same byte count", () => {
    // The status poll re-reads the server's current frame every 3 s. Counting
    // those repeats would stretch the window's elapsed time while the bytes
    // stood still, understating the rate.
    const first = pushByteSample([], { at: 1_000, bytes: 10 * MB });
    const again = pushByteSample(first, { at: 4_000, bytes: 10 * MB });
    expect(again).toEqual(first);
  });

  it("drops samples older than the window", () => {
    const existing = samples([0, 0], [5_000, 10 * MB]);
    const next = pushByteSample(existing, { at: ETA_WINDOW_MS + 1_000, bytes: 20 * MB });
    expect(next.map((s) => s.at)).toEqual([5_000, ETA_WINDOW_MS + 1_000]);
  });
});
