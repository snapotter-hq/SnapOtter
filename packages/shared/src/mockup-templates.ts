/**
 * Geometry for the mockup generator's built-in templates. The API draws them
 * and the web picker sketches them from the same numbers, so the print area a
 * user sees in the picker is the one the server warps onto.
 */
export interface MockupPoint {
  x: number;
  y: number;
}

/** Normalized (0..1) corners in clockwise order from the top-left: TL, TR, BR, BL. */
export type MockupQuad = readonly [MockupPoint, MockupPoint, MockupPoint, MockupPoint];

export interface MockupTemplateSpec {
  id: string;
  /** Canvas size in pixels the template is drawn at. */
  width: number;
  height: number;
  /** Where the design lands, as fractions of the canvas. */
  quad: MockupQuad;
}

type PixelCorners = readonly [
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
];

function template(
  id: string,
  width: number,
  height: number,
  corners: PixelCorners,
): MockupTemplateSpec {
  const [tl, tr, br, bl] = corners.map(([x, y]) => ({ x: x / width, y: y / height }));
  return { id, width, height, quad: [tl, tr, br, bl] };
}

function screenRect(
  id: string,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
): MockupTemplateSpec {
  return template(id, width, height, [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);
}

export const MOCKUP_TEMPLATES: readonly MockupTemplateSpec[] = [
  screenRect("iphone", 430, 880, 20, 80, 390, 720),
  screenRect("iphone-dark", 430, 880, 20, 80, 390, 720),
  screenRect("ipad", 540, 720, 25, 25, 490, 670),
  screenRect("ipad-dark", 540, 720, 25, 25, 490, 670),
  screenRect("macbook", 1200, 780, 100, 30, 1000, 625),
  screenRect("macbook-dark", 1200, 780, 100, 30, 1000, 625),
  template("phone-tilted", 1400, 1400, [
    [430, 260],
    [930, 200],
    [990, 1160],
    [380, 1230],
  ]),
  template("monitor", 1600, 1300, [
    [210, 150],
    [1390, 130],
    [1390, 870],
    [210, 850],
  ]),
  template("poster-frame", 1400, 1800, [
    [300, 350],
    [1100, 320],
    [1110, 1450],
    [290, 1470],
  ]),
  template("poster-angled", 1400, 1800, [
    [250, 300],
    [1150, 430],
    [1150, 1370],
    [250, 1500],
  ]),
  template("mug", 1400, 1200, [
    [380, 330],
    [860, 310],
    [860, 830],
    [380, 850],
  ]),
  template("tshirt", 1400, 1500, [
    [520, 560],
    [880, 560],
    [880, 980],
    [520, 980],
  ]),
];

export const MOCKUP_TEMPLATE_IDS = MOCKUP_TEMPLATES.map((t) => t.id) as [string, ...string[]];

/** Normalized corners used until the user types their own in custom mode. */
export const MOCKUP_DEFAULT_CUSTOM_CORNERS: MockupQuad = [
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.9 },
  { x: 0.1, y: 0.9 },
];
