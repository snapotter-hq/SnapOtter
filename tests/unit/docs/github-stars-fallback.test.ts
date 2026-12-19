import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatCompact,
  loadStarCount,
  STAR_FALLBACK,
} from "../../../apps/docs/.vitepress/theme/github-stars.js";
import { STAR_FALLBACK as LANDING_STAR_FALLBACK } from "../../../apps/landing/src/lib/stats.js";

// The docs loader used to swallow every failure and return its hand-edited
// constant with nothing in the build log, so the navbar could ship a stale
// figure forever (#5725). These pin the landing rule from #1113: a transient
// outage warns and ships the constant, a 2xx without the figure fails the load.

describe("docs navbar star fallback", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses the live count and stays quiet when GitHub answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ stargazers_count: 4242 }),
      })),
    );

    expect(await loadStarCount()).toBe(4242);
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back and warns when the fetch throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("simulated outage");
      }),
    );

    expect(await loadStarCount()).toBe(STAR_FALLBACK);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("simulated outage");
    expect(logged).toContain(STAR_FALLBACK.toLocaleString());
  });

  it("treats a rate-limited or otherwise non-2xx answer as a transient outage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) })),
    );

    expect(await loadStarCount()).toBe(STAR_FALLBACK);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).toContain("HTTP 403");
  });

  it("fails the load when a 2xx answer no longer carries the figure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ message: "moved" }) })),
    );

    await expect(loadStarCount()).rejects.toThrow(/without its figure/);
  });

  it("fails the load when a 2xx answer is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      })),
    );

    await expect(loadStarCount()).rejects.toThrow(/not JSON/);
  });

  // The docs navbar keeps its own copy because the landing module imports
  // node:fs and runs through Node's type stripping in a separate script. This is
  // the guard that the two copies cannot drift: the daily freshness workflow
  // checks the landing constant against the live figure, so a mismatch here
  // would leave the docs copy silently stale.
  it("keeps the docs fallback equal to the landing fallback", () => {
    expect(STAR_FALLBACK).toBe(LANDING_STAR_FALLBACK);
  });
});

describe("docs navbar star formatting", () => {
  it("compacts thousands and millions", () => {
    expect(formatCompact(1720)).toBe("1.7k");
    expect(formatCompact(1000)).toBe("1k");
    expect(formatCompact(2_300_000)).toBe("2.3M");
    expect(formatCompact(999)).toBe("999");
  });
});
