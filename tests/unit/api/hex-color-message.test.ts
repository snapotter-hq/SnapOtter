/**
 * A bad hex colour answered 400 with `details: "borderColor: Invalid"`, Zod's
 * default regex message, so an API caller had to read the docs to learn the
 * shape (#2286). Every six-digit colour setting now shares one schema whose
 * message names that shape. The four routes below cover the image, video and
 * audio modalities plus the fields that also accept "transparent".
 */

import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ZodIssue } from "zod";
import { formatZodErrors } from "../../../apps/api/src/lib/errors.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerBeautify } from "../../../apps/api/src/routes/tools/beautify.js";
import { registerBorder } from "../../../apps/api/src/routes/tools/border.js";
import { registerRoundedCrop } from "../../../apps/api/src/routes/tools/rounded-crop.js";
import { registerWatermarkVideo } from "../../../apps/api/src/routes/tools/watermark-video.js";
import { registerWaveformImage } from "../../../apps/api/src/routes/tools/waveform-image.js";

const MESSAGE = "Use a six-digit hex color like #000000";
const TRANSPARENT_MESSAGE = `${MESSAGE} or transparent`;

interface Parsed {
  success: boolean;
  data?: Record<string, unknown>;
  error?: { issues: ZodIssue[] };
}

type SettingsSchema = { safeParse: (value: unknown) => Parsed };

const fakeApp = { post: vi.fn() } as unknown as FastifyInstance;

beforeAll(() => {
  registerBeautify(fakeApp);
  registerBorder(fakeApp);
  registerRoundedCrop(fakeApp);
  registerWatermarkVideo(fakeApp);
  registerWaveformImage(fakeApp);
});

function schemaFor(toolId: string): SettingsSchema {
  const config = getToolConfig(toolId);
  if (!config) throw new Error(`${toolId} was not registered`);
  return config.settingsSchema as unknown as SettingsSchema;
}

function rejection(
  toolId: string,
  settings: Record<string, unknown>,
  field: string,
): { message: string; details: string } {
  const result = schemaFor(toolId).safeParse(settings);
  expect(result.success).toBe(false);
  const issues = result.error?.issues ?? [];
  expect(issues.map((issue) => issue.path)).toEqual([[field]]);
  return { message: issues[0]?.message ?? "", details: formatZodErrors(issues) };
}

describe("hex colour settings name the shape (#2286)", () => {
  it("answers border's borderColor with the message, not the bare Invalid", () => {
    const { details } = rejection("border", { borderColor: "#fff" }, "borderColor");
    expect(details).toBe(`borderColor: ${MESSAGE}`);
  });

  it.each([
    ["border", "paddingColor"],
    ["border", "shadowColor"],
  ])("%s names %s as a hex colour", (toolId, field) => {
    expect(rejection(toolId, { [field]: "#fff" }, field).message).toBe(MESSAGE);
  });

  it.each([
    ["border", "borderColor", {}],
    ["rounded-crop", "borderColor", {}],
    ["watermark-video", "color", { text: "x" }],
    ["waveform-image", "color", {}],
  ])("%s rejects a short hex on %s with the shared message", (toolId, field, base) => {
    expect(rejection(toolId, { ...base, [field]: "#fff" }, field).message).toBe(MESSAGE);
  });

  it.each([
    "#fff",
    "ffffff",
    "#ff00",
    "#12345",
    "#1234567",
    "#1z2y3x",
    "rgb(0, 0, 0)",
    " #ffffff",
    "#ffffff ",
    "transparent",
  ])("border rejects %j and keeps the shape exact", (value) => {
    expect(rejection("border", { borderColor: value }, "borderColor").message).toBe(MESSAGE);
  });

  it.each(["#ffffff", "#000000", "#FFAA00", "#1a2B3c"])("border still accepts %s", (value) => {
    const result = schemaFor("border").safeParse({ borderColor: value });
    expect(result.success).toBe(true);
    expect(result.data?.borderColor).toBe(value);
  });

  it.each(["#ffffff", "#000000", "#FFAA00", "#1a2B3c"])(
    "watermark-video still accepts %s",
    (value) => {
      const result = schemaFor("watermark-video").safeParse({ text: "x", color: value });
      expect(result.success).toBe(true);
      expect(result.data?.color).toBe(value);
    },
  );

  it.each(["#ffffff", "#000000", "#FFAA00", "#1a2B3c"])(
    "waveform-image still accepts %s",
    (value) => {
      const result = schemaFor("waveform-image").safeParse({ color: value });
      expect(result.success).toBe(true);
      expect(result.data?.color).toBe(value);
    },
  );

  it("rounded-crop's background still takes transparent as well as a hex", () => {
    for (const value of ["transparent", "#FFFFFF", "#000000", "#1a2B3c"]) {
      expect(schemaFor("rounded-crop").safeParse({ background: value }).success).toBe(true);
    }
    expect(rejection("rounded-crop", { background: "Transparent" }, "background").message).toBe(
      TRANSPARENT_MESSAGE,
    );
    expect(rejection("rounded-crop", { background: "#fff" }, "background").message).toBe(
      TRANSPARENT_MESSAGE,
    );
  });

  it("beautify names the shape on its three colour settings", () => {
    expect(rejection("beautify", { backgroundColor: "#fff" }, "backgroundColor").message).toBe(
      MESSAGE,
    );
    expect(rejection("beautify", { shadowColor: "#fff" }, "shadowColor").message).toBe(MESSAGE);

    const gradient = schemaFor("beautify").safeParse({
      gradientStops: [
        { color: "#fff", position: 0 },
        { color: "#000000", position: 100 },
      ],
    });
    expect(gradient.success).toBe(false);
    expect(gradient.error?.issues.map((issue) => issue.path)).toEqual([
      ["gradientStops", 0, "color"],
    ]);
    expect(gradient.error?.issues[0]?.message).toBe(MESSAGE);
  });

  it("beautify still accepts six-digit colours", () => {
    const result = schemaFor("beautify").safeParse({
      backgroundColor: "#1a2B3c",
      shadowColor: "#FFAA00",
    });
    expect(result.success).toBe(true);
    expect(result.data?.backgroundColor).toBe("#1a2B3c");
  });
});
