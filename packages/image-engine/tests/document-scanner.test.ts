import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { detectDocumentCorners, scanDocument } from "../src/operations/document-scanner.js";
import type { Point } from "../src/types.js";

const PAGE_WIDTH = 360;
const PAGE_HEIGHT = 520;
const SCENE_WIDTH = 800;
const SCENE_HEIGHT = 600;

// A page photographed at an angle: the right edge is taller than the left.
const PERSPECTIVE_QUAD: [Point, Point, Point, Point] = [
  { x: 246, y: 58 },
  { x: 558, y: 98 },
  { x: 604, y: 542 },
  { x: 208, y: 502 },
];

// A page lying flat under a tilted phone: a parallelogram, so the scan's
// aspect ratio can be checked against the page's own.
const SKEWED_QUAD: [Point, Point, Point, Point] = [
  { x: 250, y: 60 },
  { x: 550, y: 100 },
  { x: 590, y: 540 },
  { x: 290, y: 500 },
];

type Matrix3 = [number, number, number, number, number, number, number, number, number];

/** Unit square -> quad homography, from Heckbert's derivation. */
function squareToQuad(quad: [Point, Point, Point, Point]): Matrix3 {
  const [p0, p1, p2, p3] = quad;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    return [p1.x - p0.x, p2.x - p1.x, p0.x, p1.y - p0.y, p2.y - p1.y, p0.y, 0, 0, 1];
  }
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
    1,
  ];
}

function invert3x3(m: Matrix3): Matrix3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("singular homography");
  const inv = 1 / det;
  return [
    A * inv,
    -(b * i - c * h) * inv,
    (b * f - c * e) * inv,
    B * inv,
    (a * i - c * g) * inv,
    -(a * f - c * d) * inv,
    C * inv,
    -(a * h - b * g) * inv,
    (a * e - b * d) * inv,
  ];
}

interface Raster {
  data: Buffer;
  width: number;
  height: number;
}

function sampleBilinear(source: Raster, x: number, y: number, out: Buffer, offset: number): void {
  const x0 = Math.min(Math.max(Math.floor(x), 0), source.width - 1);
  const y0 = Math.min(Math.max(Math.floor(y), 0), source.height - 1);
  const x1 = Math.min(x0 + 1, source.width - 1);
  const y1 = Math.min(y0 + 1, source.height - 1);
  const fx = x - x0;
  const fy = y - y0;
  for (let channel = 0; channel < 3; channel++) {
    const tl = source.data[(y0 * source.width + x0) * 3 + channel];
    const tr = source.data[(y0 * source.width + x1) * 3 + channel];
    const bl = source.data[(y1 * source.width + x0) * 3 + channel];
    const br = source.data[(y1 * source.width + x1) * 3 + channel];
    out[offset + channel] =
      tl * (1 - fx) * (1 - fy) + tr * fx * (1 - fy) + bl * (1 - fx) * fy + br * fx * fy;
  }
}

async function rawRgb(buffer: Buffer): Promise<Raster> {
  const { data, info } = await sharp(buffer)
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function buildPage(): Promise<Raster> {
  const lines: string[] = [];
  for (let i = 0; i < 10; i++) {
    const y = 70 + i * 42;
    const width = i % 3 === 2 ? 190 : 280;
    lines.push(`<rect x="40" y="${y}" width="${width}" height="12" fill="#333333"/>`);
  }
  const svg = `<svg width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#f7f5ef"/>
    ${lines.join("")}
  </svg>`;
  const { data, info } = await sharp(Buffer.from(svg))
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Render the page into a quadrilateral over a dark desk, the way a phone would see it. */
async function buildScene(quad: [Point, Point, Point, Point]): Promise<Buffer> {
  const page = await buildPage();
  const scene = Buffer.alloc(SCENE_WIDTH * SCENE_HEIGHT * 3);
  for (let i = 0; i < scene.length; i += 3) {
    scene[i] = 38;
    scene[i + 1] = 42;
    scene[i + 2] = 48;
  }
  const inverse = invert3x3(squareToQuad(quad));
  const pixel = Buffer.alloc(3);
  for (let y = 0; y < SCENE_HEIGHT; y++) {
    for (let x = 0; x < SCENE_WIDTH; x++) {
      const u = inverse[0] * x + inverse[1] * y + inverse[2];
      const v = inverse[3] * x + inverse[4] * y + inverse[5];
      const w = inverse[6] * x + inverse[7] * y + inverse[8];
      const su = u / w;
      const sv = v / w;
      if (su < 0 || su > 1 || sv < 0 || sv > 1) continue;
      sampleBilinear(page, su * (page.width - 1), sv * (page.height - 1), pixel, 0);
      const offset = (y * SCENE_WIDTH + x) * 3;
      scene[offset] = pixel[0];
      scene[offset + 1] = pixel[1];
      scene[offset + 2] = pixel[2];
    }
  }
  return sharp(scene, { raw: { width: SCENE_WIDTH, height: SCENE_HEIGHT, channels: 3 } })
    .png()
    .toBuffer();
}

function patchMean(image: Raster, x: number, y: number, size: number): number {
  let sum = 0;
  let count = 0;
  for (let py = y; py < y + size; py++) {
    for (let px = x; px < x + size; px++) {
      const offset = (py * image.width + px) * 3;
      sum += (image.data[offset] + image.data[offset + 1] + image.data[offset + 2]) / 3;
      count++;
    }
  }
  return sum / count;
}

/** Mean absolute channel difference between the scan and the page at the same size. */
async function pageDifference(scan: Raster): Promise<number> {
  const page = await buildPage();
  const reference = await rawRgb(
    await sharp(page.data, { raw: { width: page.width, height: page.height, channels: 3 } })
      .resize(scan.width, scan.height, { fit: "fill" })
      .png()
      .toBuffer(),
  );
  let sum = 0;
  for (let i = 0; i < reference.data.length; i++) {
    sum += Math.abs(reference.data[i] - scan.data[i]);
  }
  return sum / reference.data.length;
}

describe("document scanner", () => {
  it("finds the page quadrilateral in a perspective phone shot", async () => {
    const scene = await buildScene(PERSPECTIVE_QUAD);
    const detection = await detectDocumentCorners(scene);
    expect(detection.detected).toBe(true);
    for (let i = 0; i < 4; i++) {
      expect(detection.corners[i].x).toBeCloseTo(PERSPECTIVE_QUAD[i].x / SCENE_WIDTH, 1);
      expect(detection.corners[i].y).toBeCloseTo(PERSPECTIVE_QUAD[i].y / SCENE_HEIGHT, 1);
    }
  });

  it("corrects a skewed page into an upright rectangle with the page aspect", async () => {
    const scene = await buildScene(SKEWED_QUAD);
    const scan = await scanDocument(scene, { maxDimension: 800 });
    expect(scan.detected).toBe(true);
    expect(scan.width).toBeLessThan(scan.height);
    expect(scan.width / scan.height).toBeCloseTo(PAGE_WIDTH / PAGE_HEIGHT, 1);

    const image = await rawRgb(await scan.image.png().toBuffer());
    // Every corner is page, not desk: the background wedges are gone.
    for (const [x, y] of [
      [0, 0],
      [image.width - 12, 0],
      [0, image.height - 12],
      [image.width - 12, image.height - 12],
    ]) {
      expect(patchMean(image, x, y, 12)).toBeGreaterThan(200);
    }
    expect(await pageDifference(image)).toBeLessThan(22);
  });

  it("rectifies a page photographed from one side", async () => {
    const scene = await buildScene(PERSPECTIVE_QUAD);
    const scan = await scanDocument(scene, { maxDimension: 800 });
    expect(scan.detected).toBe(true);
    expect(scan.width).toBeLessThan(scan.height);
    const image = await rawRgb(await scan.image.png().toBuffer());
    // The scene homography stretched the page; the scan must undo it, so the
    // page rendered at the scan's own size is the oracle.
    expect(await pageDifference(image)).toBeLessThan(22);
    expect(patchMean(image, 0, 0, 12)).toBeGreaterThan(190);
    expect(patchMean(image, image.width - 12, image.height - 12, 12)).toBeGreaterThan(190);
  });

  it("uses manual corners when the page edge cannot be detected", async () => {
    const page = await buildPage();
    // A flat page with no desk around it has no background region to segment.
    const flat = await sharp(page.data, {
      raw: { width: page.width, height: page.height, channels: 3 },
    })
      .png()
      .toBuffer();
    const detection = await detectDocumentCorners(flat);
    expect(detection.detected).toBe(false);

    const scan = await scanDocument(flat, {
      maxDimension: 400,
      corners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    });
    expect(scan.detected).toBe(false);
    expect(scan.width / scan.height).toBeCloseTo(PAGE_WIDTH / PAGE_HEIGHT, 1);
  });

  it("writes grayscale and black-and-white modes", async () => {
    const scene = await buildScene(SKEWED_QUAD);
    const gray = await scanDocument(scene, { mode: "grayscale", maxDimension: 400 });
    const grayImage = await rawRgb(await gray.image.png().toBuffer());
    for (let i = 0; i < grayImage.data.length; i += 3) {
      expect(grayImage.data[i]).toBe(grayImage.data[i + 1]);
      expect(grayImage.data[i + 1]).toBe(grayImage.data[i + 2]);
    }

    const bw = await scanDocument(scene, { mode: "black-white", maxDimension: 400 });
    const bwImage = await rawRgb(await bw.image.png().toBuffer());
    const values = new Set<number>();
    for (let i = 0; i < bwImage.data.length; i += 3) values.add(bwImage.data[i]);
    expect([...values].every((value) => value === 0 || value === 255)).toBe(true);
  });

  it("refuses a scan over the configured output pixel budget", async () => {
    const page = await buildPage();
    const flat = await sharp(page.data, {
      raw: { width: page.width, height: page.height, channels: 3 },
    })
      .png()
      .toBuffer();
    await expect(scanDocument(flat, { maxPixels: 1000 })).rejects.toThrow(/pixel output limit/);
  });

  it("refuses corners too close to enclose a page", async () => {
    const page = await buildPage();
    const flat = await sharp(page.data, {
      raw: { width: page.width, height: page.height, channels: 3 },
    })
      .png()
      .toBuffer();
    await expect(
      scanDocument(flat, {
        corners: [
          { x: 0.5, y: 0.5 },
          { x: 0.501, y: 0.5 },
          { x: 0.501, y: 0.501 },
          { x: 0.5, y: 0.501 },
        ],
      }),
    ).rejects.toThrow(/too close/i);
  });
});
