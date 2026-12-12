import { physicalToPixels } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

describe("physicalToPixels", () => {
  it("converts centimetres at 300 DPI with Math.round", () => {
    // 3.5 cm = 35 mm = 1.3779 in; at 300 DPI that is 413.39 px.
    expect(physicalToPixels(3.5, "cm", 300)).toBe(413);
  });

  it("converts millimetres and inches through the same millimetre base", () => {
    expect(physicalToPixels(35, "mm", 300)).toBe(413);
    expect(physicalToPixels(2, "in", 300)).toBe(600);
    expect(physicalToPixels(2.5, "in", 72)).toBe(180);
  });

  it("rounds half pixels up and keeps small values from flooring to zero", () => {
    // 1 mm at 300 DPI is 11.81 px.
    expect(physicalToPixels(1, "mm", 300)).toBe(12);
    expect(physicalToPixels(0.01, "mm", 300)).toBe(0);
  });

  it("treats px as a pass-through rounded to a whole pixel", () => {
    expect(physicalToPixels(100, "px", 300)).toBe(100);
    expect(physicalToPixels(100.4, "px", 300)).toBe(100);
    expect(physicalToPixels(100.5, "px", 300)).toBe(101);
  });

  it("scales linearly with DPI", () => {
    expect(physicalToPixels(10, "cm", 150)).toBe(591);
    expect(physicalToPixels(10, "cm", 600)).toBe(2362);
  });
});
