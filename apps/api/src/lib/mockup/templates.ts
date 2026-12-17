import { MOCKUP_TEMPLATES, type MockupTemplateSpec } from "@snapotter/shared";
import type { Point, Quad } from "./homography.js";

/**
 * A built-in template is either one of the beautifier's PNG device frames
 * (drawn over the design) or SVG drawn here. SVG layers are returned as markup
 * so the catalog stays free of sharp and can be tested without decoding.
 */
export interface MockupTemplate extends MockupTemplateSpec {
  /** Beautifier frame id whose PNG is laid over the design. */
  frameAsset?: string;
  /** SVG laid under the design: the object body and its screen or print fill. */
  under?: string;
  /** SVG laid over the design: glare, cutouts and shading. */
  over?: string;
}

const FRAME_ASSETS = new Set([
  "iphone",
  "iphone-dark",
  "ipad",
  "ipad-dark",
  "macbook",
  "macbook-dark",
]);

export function pixelQuad(spec: MockupTemplateSpec): Quad {
  const [tl, tr, br, bl] = spec.quad.map((p) => ({ x: p.x * spec.width, y: p.y * spec.height }));
  return [tl, tr, br, bl];
}

/** Point at fraction (u, v) across the quad, following its perspective edges. */
function lerpQuad(q: Quad, u: number, v: number): Point {
  const top = { x: q[0].x + (q[1].x - q[0].x) * u, y: q[0].y + (q[1].y - q[0].y) * u };
  const bottom = { x: q[3].x + (q[2].x - q[3].x) * u, y: q[3].y + (q[2].y - q[3].y) * u };
  return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
}

const points = (ps: readonly Point[]) =>
  ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

function svg(spec: MockupTemplateSpec, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.width}" height="${spec.height}">${body}</svg>`;
}

/** A polygon thickened on every side by `outset`, with rounded corners. */
function thickPolygon(q: Quad, outset: number, color: string): string {
  return `<polygon points="${points(q)}" fill="${color}" stroke="${color}" stroke-width="${outset * 2}" stroke-linejoin="round"/>`;
}

function glare(q: Quad): string {
  const band = [lerpQuad(q, 0, 0), lerpQuad(q, 0.6, 0), lerpQuad(q, 0.2, 1), lerpQuad(q, 0, 1)];
  return `<polygon points="${points(band)}" fill="#ffffff" opacity="0.07"/>`;
}

function phoneTilted(spec: MockupTemplateSpec): MockupTemplate {
  const q = pixelQuad(spec);
  const notch = [
    lerpQuad(q, 0.34, 0.015),
    lerpQuad(q, 0.66, 0.015),
    lerpQuad(q, 0.66, 0.045),
    lerpQuad(q, 0.34, 0.045),
  ];
  return {
    ...spec,
    under: svg(
      spec,
      `${thickPolygon(q, 26, "#1c1c1e")}<polygon points="${points(q)}" fill="#000000"/>`,
    ),
    over: svg(spec, `${glare(q)}<polygon points="${points(notch)}" fill="#000000"/>`),
  };
}

function monitor(spec: MockupTemplateSpec): MockupTemplate {
  const q = pixelQuad(spec);
  const stand = `<polygon points="720,880 880,880 920,1090 680,1090" fill="#3a3a3d"/><rect x="500" y="1080" width="600" height="40" rx="20" fill="#2b2b2e"/>`;
  const chin = `<rect x="182" y="850" width="1236" height="76" rx="14" fill="#1d1d1f"/>`;
  return {
    ...spec,
    under: svg(
      spec,
      `${stand}${thickPolygon(q, 28, "#1d1d1f")}${chin}<polygon points="${points(q)}" fill="#000000"/>`,
    ),
    over: svg(spec, glare(q)),
  };
}

function poster(spec: MockupTemplateSpec, frameColor: string): MockupTemplate {
  const q = pixelQuad(spec);
  return {
    ...spec,
    under: svg(spec, `${thickPolygon(q, 90, frameColor)}${thickPolygon(q, 60, "#fafafa")}`),
  };
}

function mug(spec: MockupTemplateSpec): MockupTemplate {
  const body = "M330 250 H910 V870 Q910 930 850 930 H390 Q330 930 330 870 Z";
  const handle = `<path d="M905 360 C1090 360 1090 780 905 780" fill="none" stroke="#d9d9d9" stroke-width="74" stroke-linecap="round"/><path d="M905 360 C1090 360 1090 780 905 780" fill="none" stroke="#f7f7f7" stroke-width="58" stroke-linecap="round"/>`;
  const shade = `<defs><linearGradient id="s" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.32"/><stop offset="0.18" stop-color="#000" stop-opacity="0"/><stop offset="0.45" stop-color="#fff" stop-opacity="0.16"/><stop offset="0.8" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.34"/></linearGradient><clipPath id="c"><path d="${body}"/></clipPath></defs><rect x="330" y="250" width="580" height="680" fill="url(#s)" clip-path="url(#c)"/>`;
  return {
    ...spec,
    under: svg(
      spec,
      `${handle}<path d="${body}" fill="#f7f7f7" stroke="#d9d9d9" stroke-width="6"/>`,
    ),
    over: svg(spec, shade),
  };
}

function tshirt(spec: MockupTemplateSpec): MockupTemplate {
  const shirt =
    "M470 130 Q700 330 930 130 L1160 230 L1340 520 L1150 620 L1060 520 L1060 1380 L340 1380 L340 520 L250 620 L60 520 L240 230 Z";
  return {
    ...spec,
    under: svg(
      spec,
      `<path d="${shirt}" fill="#f5f5f5" stroke="#cfcfcf" stroke-width="6" stroke-linejoin="round"/><path d="M470 130 Q700 330 930 130" fill="none" stroke="#cfcfcf" stroke-width="14"/>`,
    ),
  };
}

const BUILDERS: Record<string, (spec: MockupTemplateSpec) => MockupTemplate> = {
  "phone-tilted": phoneTilted,
  monitor,
  "poster-frame": (spec) => poster(spec, "#3b2f28"),
  "poster-angled": (spec) => poster(spec, "#1f1f1f"),
  mug,
  tshirt,
};

const cache = new Map<string, MockupTemplate>();

export function getMockupTemplate(id: string): MockupTemplate | undefined {
  const cached = cache.get(id);
  if (cached) return cached;
  const spec = MOCKUP_TEMPLATES.find((t) => t.id === id);
  if (!spec) return undefined;
  const built = FRAME_ASSETS.has(id) ? { ...spec, frameAsset: id } : BUILDERS[id]?.(spec);
  if (built) cache.set(id, built);
  return built;
}
