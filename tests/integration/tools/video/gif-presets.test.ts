import { ffmpegAvailable } from "@snapotter/media-engine";
import { TOOLS, toolSection } from "@snapotter/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

/**
 * Issue #4467: the four container-to-GIF presets delegated to video-to-gif
 * with a settings schema of z.object({}), so Zod stripped fps, width and
 * durationS and every output used the base defaults (480 px, 12 fps, 5 s).
 */

interface PresetCase {
  id: string;
  fixture: string;
  mime: string;
  ext: string;
}

const PRESETS: PresetCase[] = [
  { id: "mp4-to-gif", fixture: fixtures.video.tiny("mp4"), mime: "video/mp4", ext: ".mp4" },
  { id: "mov-to-gif", fixture: fixtures.video.tiny("mov"), mime: "video/quicktime", ext: ".mov" },
  {
    id: "mkv-to-gif",
    fixture: fixtures.video.subs.mkv,
    mime: "video/x-matroska",
    ext: ".mkv",
  },
  { id: "avi-to-gif", fixture: fixtures.video.tiny("avi"), mime: "video/x-msvideo", ext: ".avi" },
];

const FPS = 4;
const WIDTH = 96;
const DURATION_S = 0.5;
const EXPECTED_FRAMES = Math.round(FPS * DURATION_S);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

function presetUrl(preset: PresetCase): string {
  const tool = TOOLS.find((t) => t.id === preset.id);
  if (!tool) throw new Error(`${preset.id} is missing from TOOLS`);
  return `/api/v1/tools/${toolSection(tool)}/${preset.id}`;
}

async function postPreset(preset: PresetCase, settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    {
      name: "file",
      filename: `input${preset.ext}`,
      contentType: preset.mime,
      content: readFixture(preset.fixture),
    },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: presetUrl(preset),
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function pollJob(jobId: string) {
  const { db, schema } = await import("../../../../apps/api/src/db/index.js");
  const { eq } = await import("drizzle-orm");
  let row: { status: string; outputRefs: unknown } | undefined;
  for (let i = 0; i < 120; i++) {
    [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    if (row && ["completed", "failed", "canceled"].includes(row.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return row;
}

describe.skipIf(!ffmpegAvailable())("container-to-GIF presets (requires ffmpeg)", () => {
  it.each(PRESETS.map((p) => [p.id, p] as const))(
    "%s honors fps, width and durationS",
    async (_id, preset) => {
      const res = await postPreset(preset, {
        fps: FPS,
        width: WIDTH,
        durationS: DURATION_S,
      });
      expect(res.statusCode, res.body.slice(0, 500)).toBe(202);
      const { jobId } = JSON.parse(res.body);
      const row = await pollJob(jobId);
      expect(row?.status, JSON.stringify(row)).toBe("completed");

      const outputRefs = (row?.outputRefs ?? []) as string[];
      const outName = outputRefs[0]?.split("/").pop();
      if (!outName) throw new Error(`${preset.id} completed without an output`);
      const dl = await testApp.app.inject({
        method: "GET",
        url: `/api/v1/download/${jobId}/${encodeURIComponent(outName)}`,
      });
      expect(dl.statusCode).toBe(200);

      const meta = await sharp(dl.rawPayload, { animated: true }).metadata();
      expect(meta.format).toBe("gif");
      expect(meta.width).toBe(WIDTH);
      expect(meta.pages).toBe(EXPECTED_FRAMES);
      const totalDelay = (meta.delay ?? []).reduce((sum, ms) => sum + ms, 0);
      expect(totalDelay).toBeGreaterThanOrEqual(450);
      expect(totalDelay).toBeLessThanOrEqual(550);
    },
    90_000,
  );

  it.each(PRESETS.map((p) => [p.id, p] as const))(
    "%s rejects fps, width and durationS the processor refuses",
    async (_id, preset) => {
      for (const settings of [{ fps: 0 }, { width: 32 }, { durationS: 0 }]) {
        const res = await postPreset(preset, settings);
        expect(
          res.statusCode,
          `${preset.id} accepted ${JSON.stringify(settings)}: ${res.body.slice(0, 300)}`,
        ).toBe(400);
        expect(JSON.parse(res.body).error).toBe("Invalid settings");
      }
    },
  );
});
