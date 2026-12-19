import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  getToolConfig,
  type LegacyToolProcessResult,
} from "../../../apps/api/src/routes/tool-factory.js";
import { registerDocumentScanner } from "../../../apps/api/src/routes/tools/document-scanner.js";

type Schema = {
  safeParse: (value: unknown) => {
    success: boolean;
    data?: { mode: string; maxDimension: number; corners?: unknown };
    error?: { issues: { path: (string | number)[]; message: string }[] };
  };
};

let schema: Schema;
let config: NonNullable<ReturnType<typeof getToolConfig>>;

beforeAll(() => {
  registerDocumentScanner({ post: vi.fn() } as unknown as FastifyInstance);
  const registered = getToolConfig("document-scanner");
  if (!registered) throw new Error("document-scanner was not registered");
  config = registered;
  schema = registered.settingsSchema as unknown as Schema;
});

async function page(width = 200, height = 300): Promise<Buffer> {
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#f7f5ef"/>
    <rect x="20" y="30" width="${width - 40}" height="10" fill="#333333"/>
    <rect x="20" y="70" width="${width - 60}" height="10" fill="#333333"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function payload(result: LegacyToolProcessResult) {
  return result.resultPayload as {
    width: number;
    height: number;
    detected: boolean;
    corners: { x: number; y: number }[];
  };
}

describe("document-scanner route", () => {
  it("defaults to colour, automatic detection, and a bounded output size", () => {
    const parsed = schema.safeParse({});
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ mode: "color", maxDimension: 2400 });
    expect(parsed.data?.corners).toBeUndefined();
  });

  it("accepts exactly four corners and the three modes", () => {
    const corners = [
      { x: 25, y: 25 },
      { x: 75, y: 25 },
      { x: 75, y: 75 },
      { x: 25, y: 75 },
    ];
    for (const mode of ["color", "grayscale", "black-white"]) {
      expect(schema.safeParse({ mode, corners }).success).toBe(true);
    }
  });

  it.each([
    [{ corners: [{ x: 0, y: 0 }] }, "three corners"],
    [{ corners: [...Array(4)].map((_, i) => ({ x: i * 30, y: 120 })) }, "out of range"],
    [{ mode: "sepia" }, "unknown mode"],
    [{ maxDimension: 10 }, "tiny output"],
  ])("refuses %j (%s)", (settings, _label) => {
    expect(schema.safeParse(settings).success).toBe(false);
  });

  it("refuses four identical corners when it runs", async () => {
    const corners = [...Array(4)].map(() => ({ x: 50, y: 50 }));
    await expect(
      config.process(await page(), schema.safeParse({ corners }).data as never, "page.png"),
    ).rejects.toThrow(/different points/i);
  });

  it("scans with manual corners and reports the rectangle", async () => {
    const result = await config.process(
      await page(),
      schema.safeParse({
        corners: [
          { x: 25, y: 25 },
          { x: 75, y: 25 },
          { x: 75, y: 75 },
          { x: 25, y: 75 },
        ],
      }).data as never,
      "page.png",
    );
    const meta = await sharp(result.buffer).metadata();
    const resultPayload = payload(result);
    expect(result.contentType).toBe("image/png");
    expect(resultPayload.detected).toBe(false);
    expect(resultPayload.width).toBe(101);
    expect(resultPayload.height).toBe(151);
    expect(meta.width).toBe(101);
    expect(meta.height).toBe(151);
  });

  it("falls back to the full frame when the page has no visible edge", async () => {
    const result = await config.process(
      await page(),
      schema.safeParse({}).data as never,
      "page.png",
    );
    const resultPayload = payload(result);
    expect(resultPayload.detected).toBe(false);
    expect(resultPayload.width).toBe(200);
    expect(resultPayload.height).toBe(300);
    expect(resultPayload.corners).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]);
  });

  it("encodes black-and-white as an image", async () => {
    const result = await config.process(
      await page(),
      schema.safeParse({ mode: "black-white", maxDimension: 400 }).data as never,
      "page.png",
    );
    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(200);
  });
});
