import { describe, expect, it, vi } from "vitest";

/**
 * #6261: Zod 3's z.number().positive() lets Infinity through, and a client can
 * send it as an overflowing JSON literal ({"targetSizeKb":1e999}). compress-video
 * then planned a bitrate from it and the job failed with a 500. Every
 * target-size field has to refuse a non-finite value at the schema, so the
 * route answers 400 before anything is queued.
 */

type RouteConfig = {
  toolId: string;
  settingsSchema: { safeParse: (value: unknown) => { success: boolean } };
};

const registered: RouteConfig[] = [];

vi.mock("../../../apps/api/src/routes/tool-factory.js", () => ({
  createToolRoute: vi.fn((_app: unknown, config: RouteConfig) => {
    registered.push(config);
  }),
}));

const { registerCompressVideo } = await import(
  "../../../apps/api/src/routes/tools/compress-video.js"
);
const { registerConvertAudio } = await import(
  "../../../apps/api/src/routes/tools/convert-audio.js"
);
const { registerCompress } = await import("../../../apps/api/src/routes/tools/compress.js");
const { registerCompressPdf } = await import("../../../apps/api/src/routes/tools/compress-pdf.js");

for (const register of [
  registerCompressVideo,
  registerConvertAudio,
  registerCompress,
  registerCompressPdf,
]) {
  register({} as never);
}

function schemaFor(toolId: string): RouteConfig["settingsSchema"] {
  const config = registered.find((r) => r.toolId === toolId);
  if (!config) throw new Error(`${toolId} did not register`);
  return config.settingsSchema;
}

// Each case is a settings object the schema accepts with a finite target, so a
// rejection of the Infinity variant can only come from the non-finite value.
const CASES: Array<{ toolId: string; field: string; base: Record<string, unknown> }> = [
  { toolId: "compress-video", field: "targetSizeKb", base: { mode: "targetSize" } },
  { toolId: "convert-audio", field: "targetSizeKb", base: { format: "mp3", mode: "targetSize" } },
  { toolId: "compress", field: "targetSizeKb", base: { mode: "targetSize" } },
  { toolId: "compress", field: "minSizeKb", base: { mode: "targetSize", targetSizeKb: 500 } },
  { toolId: "compress-pdf", field: "targetSizeKb", base: { mode: "targetSize" } },
];

describe("target-size settings refuse non-finite numbers (#6261)", () => {
  it("reads Infinity from an overflowing JSON literal, the way a client can send it", () => {
    expect(JSON.parse('{"targetSizeKb":1e999}').targetSizeKb).toBe(Number.POSITIVE_INFINITY);
  });

  for (const { toolId, field, base } of CASES) {
    it(`${toolId} accepts a finite ${field}`, () => {
      expect(schemaFor(toolId).safeParse({ ...base, [field]: 200 }).success).toBe(true);
    });

    it(`${toolId} rejects an infinite ${field}`, () => {
      expect(
        schemaFor(toolId).safeParse({ ...base, [field]: Number.POSITIVE_INFINITY }).success,
      ).toBe(false);
    });
  }
});
