import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MOCKUP_TEMPLATE_IDS, MOCKUP_TEMPLATES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { isConvexQuad, type Quad } from "../../../apps/api/src/lib/mockup/homography.js";
import { getMockupTemplate } from "../../../apps/api/src/lib/mockup/templates.js";

const FRAMES = join(__dirname, "../../../apps/api/src/assets/frames");

describe("mockup template catalog", () => {
  it("has unique ids and at least the device, print and frame families", () => {
    expect(new Set(MOCKUP_TEMPLATE_IDS).size).toBe(MOCKUP_TEMPLATES.length);
    for (const id of ["iphone", "ipad", "macbook", "monitor", "mug", "tshirt", "poster-frame"]) {
      expect(MOCKUP_TEMPLATE_IDS).toContain(id);
    }
  });

  it.each(MOCKUP_TEMPLATES.map((t) => [t.id, t] as const))(
    "%s declares a convex quad inside its canvas",
    (_id, spec) => {
      for (const p of spec.quad) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(1);
      }
      const px = spec.quad.map((p) => ({
        x: p.x * spec.width,
        y: p.y * spec.height,
      })) as unknown as Quad;
      expect(isConvexQuad(px)).toBe(true);
      expect(spec.width * spec.height).toBeLessThan(4_000_000);
    },
  );

  it.each(MOCKUP_TEMPLATES.map((t) => t.id))("%s has a renderer", (id) => {
    expect(getMockupTemplate(id)).toBeDefined();
  });

  it.each(["iphone", "iphone-dark", "ipad", "ipad-dark", "macbook", "macbook-dark"])(
    "%s quad matches its frame asset's screen rect",
    (id) => {
      const spec = MOCKUP_TEMPLATES.find((t) => t.id === id);
      const meta = JSON.parse(readFileSync(join(FRAMES, `${id}.meta.json`), "utf-8"));
      const png = readFileSync(join(FRAMES, `${id}.png`));
      expect(spec?.width).toBe(png.readUInt32BE(16));
      expect(spec?.height).toBe(png.readUInt32BE(20));
      const [tl, , br] = spec?.quad ?? [];
      expect(Math.round((tl?.x ?? 0) * (spec?.width ?? 1))).toBe(meta.screenX);
      expect(Math.round((tl?.y ?? 0) * (spec?.height ?? 1))).toBe(meta.screenY);
      expect(Math.round((br?.x ?? 0) * (spec?.width ?? 1))).toBe(meta.screenX + meta.screenW);
      expect(Math.round((br?.y ?? 0) * (spec?.height ?? 1))).toBe(meta.screenY + meta.screenH);
    },
  );
});
