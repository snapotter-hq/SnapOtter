import { TOOLS } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { CUSTOM_ROUTE_TOOLS, nonImageFactoryTools } from "../helpers/custom-route-tools.js";

/**
 * chart-maker used to sit in CUSTOM_ROUTE_TOOLS, which kept its CSV/JSON
 * fixtures out of the multimodal factory matrix even though it is a
 * createToolRoute tool (#1200). The matrices assert the factory error contract
 * only for tools they actually drive, so a stale exclusion silently drops a
 * whole tool's fixture coverage.
 */
describe("generated factory matrix tool selection", () => {
  it("drives chart-maker through the factory endpoint", () => {
    expect(CUSTOM_ROUTE_TOOLS.has("chart-maker")).toBe(false);
    expect(nonImageFactoryTools().map((tool) => tool.id)).toContain("chart-maker");
  });

  it("still excludes non-image tools that only serve custom routes", () => {
    const selected = new Set(nonImageFactoryTools().map((tool) => tool.id));
    for (const id of ["base64", "convert-case", "proportion-calculator"]) {
      expect(selected.has(id), `${id} serves a custom route`).toBe(false);
    }
  });

  it("selects chart-maker's CSV and JSON fixtures", () => {
    const chartMaker = TOOLS.find((tool) => tool.id === "chart-maker");
    expect(chartMaker?.acceptedInputs).toEqual([".csv", ".json"]);
  });
});
