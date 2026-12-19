/**
 * #4383: Chart Maker refused any input over 100 data points with a hard-coded
 * message, so a large CSV had no way through. The cap is MAX_CHART_DATA_POINTS
 * now, 0 means unlimited, and the refusal names the setting so an admin can
 * find it. The default stays 100, because a bar or line chart past that is
 * unreadable at normal chart sizes.
 */

import { ToolInputError } from "@snapotter/shared";
import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import {
  assertChartPointCount,
  maxPointValue,
} from "../../../apps/api/src/routes/tools/chart-maker.js";

const originalLimit = env.MAX_CHART_DATA_POINTS;

afterEach(() => {
  env.MAX_CHART_DATA_POINTS = originalLimit;
});

describe("MAX_CHART_DATA_POINTS (#4383)", () => {
  it("defaults to 100", () => {
    expect(originalLimit).toBe(100);
  });

  it("charts exactly the limit and refuses one point over it, naming the setting", () => {
    expect(() => assertChartPointCount(100)).not.toThrow();
    expect(() => assertChartPointCount(101)).toThrow(
      "Too many data points (100 limit; set MAX_CHART_DATA_POINTS, 0 for unlimited)",
    );
  });

  it("honors a raised limit and reports the configured value", () => {
    env.MAX_CHART_DATA_POINTS = 1000;

    expect(() => assertChartPointCount(1000)).not.toThrow();
    expect(() => assertChartPointCount(1001)).toThrow("(1000 limit; set MAX_CHART_DATA_POINTS");
  });

  it("treats 0 as unlimited", () => {
    env.MAX_CHART_DATA_POINTS = 0;

    expect(() => assertChartPointCount(1_140_000)).not.toThrow();
  });

  it("refuses with the CHART_DATA_INVALID code the web app translates", () => {
    let caught: unknown;
    try {
      assertChartPointCount(101);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ToolInputError);
    expect((caught as ToolInputError).code).toBe("CHART_DATA_INVALID");
  });
});

describe("maxPointValue", () => {
  it("floors at 1, so a chart of zeros still has a scale", () => {
    expect(maxPointValue([{ label: "a", value: 0 }])).toBe(1);
  });

  it("finds the maximum of a data set past the spread argument limit", () => {
    // Math.max(...values) throws once a raised cap lets ~125k points through.
    const points = Array.from({ length: 200_000 }, (_, i) => ({ label: `${i}`, value: i }));
    points.push({ label: "peak", value: 250_000 });

    expect(maxPointValue(points)).toBe(250_000);
  });
});
