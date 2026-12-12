import { describe, expect, it } from "vitest";
import { aspectPadSettingsSchema } from "../../../apps/api/src/routes/tools/aspect-pad.js";

describe("aspect-pad settings schema", () => {
  it("defaults to 9:16 with solid colour padding", () => {
    expect(aspectPadSettingsSchema.parse({})).toEqual({
      target: "9:16",
      ratioW: 1,
      ratioH: 1,
      fill: "pad",
      color: "#000000",
      blur: 20,
    });
  });

  it("accepts all four social aspect presets", () => {
    for (const target of ["9:16", "4:5", "1:1", "16:9"]) {
      expect(aspectPadSettingsSchema.parse({ target }).target).toBe(target);
    }
  });

  it("accepts a custom ratio", () => {
    const parsed = aspectPadSettingsSchema.parse({ target: "custom", ratioW: 21, ratioH: 9 });
    expect(parsed.target).toBe("custom");
    expect(parsed.ratioW).toBe(21);
    expect(parsed.ratioH).toBe(9);
  });

  it("accepts pad, blur, and crop fills", () => {
    for (const fill of ["pad", "blur", "crop"]) {
      expect(aspectPadSettingsSchema.parse({ fill }).fill).toBe(fill);
    }
  });

  it("rejects an unknown fill mode", () => {
    expect(aspectPadSettingsSchema.safeParse({ fill: "stretch" }).success).toBe(false);
  });

  it("rejects blur sigma outside 2-50", () => {
    expect(aspectPadSettingsSchema.safeParse({ blur: 1 }).success).toBe(false);
    expect(aspectPadSettingsSchema.safeParse({ blur: 51 }).success).toBe(false);
  });

  it("rejects a custom ratio outside 1-100", () => {
    expect(aspectPadSettingsSchema.safeParse({ target: "custom", ratioW: 0 }).success).toBe(false);
    expect(aspectPadSettingsSchema.safeParse({ target: "custom", ratioH: 101 }).success).toBe(
      false,
    );
  });

  it("rejects a non-hex background colour", () => {
    expect(aspectPadSettingsSchema.safeParse({ color: "red" }).success).toBe(false);
  });
});
