import { describe, expect, it } from "vitest";
import { TOOL_SEO } from "../../../apps/landing/src/data/tool-seo.js";

describe("change-fps landing SEO copy (#6126)", () => {
  const seo = TOOL_SEO["change-fps"];

  it("has its own entry instead of falling back to the catalog description", () => {
    expect(seo).toBeDefined();
    expect(seo.searchTitle.length).toBeGreaterThan(0);
    expect(seo.longDescription.length).toBeGreaterThan(seo.searchTitle.length);
    expect(seo.useCases.length).toBeGreaterThan(2);
    expect(seo.features.length).toBeGreaterThan(2);
    expect(seo.faqs.length).toBeGreaterThan(2);
  });

  it("describes the single fps setting the tool actually accepts", () => {
    const copy = [seo.longDescription, ...seo.features, ...seo.faqs.map((f) => f.a)].join(" ");
    expect(copy).toMatch(/1 to 120 fps/);
    expect(copy).toMatch(/drops frames/i);
    expect(copy).toMatch(/duplicates frames/i);
    expect(copy).toMatch(/audio/i);
  });

  it("does not claim presets, blending, or variable frame rate handling", () => {
    const copy = [
      seo.longDescription,
      ...seo.useCases,
      ...seo.features,
      ...seo.faqs.flatMap((f) => [f.q, f.a]),
    ].join(" ");
    expect(copy).not.toMatch(/preset/i);
    expect(copy).not.toMatch(/blend/i);
    expect(copy).not.toMatch(/variable frame rate/i);
    expect(copy).not.toMatch(/normaliz/i);
  });

  it("points interpolation at interpolate-video rather than blending this tool", () => {
    expect(seo.faqs.map((f) => f.a).join(" ")).toMatch(/Interpolate Video/);
  });

  it("keeps dashes out of the visible copy", () => {
    const strings = [
      seo.searchTitle,
      seo.longDescription,
      ...seo.useCases,
      ...seo.features,
      ...seo.faqs.flatMap((f) => [f.q, f.a]),
    ];
    for (const s of strings) expect(s).not.toMatch(/\u2014|\u2013| -- /);
  });
});
