import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

let testApp: TestApp;
let adminToken: string;
let waveform: Buffer;
let blank: Buffer;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);

  const bars = Array.from({ length: 120 }, (_, index) => {
    const amplitude = 0.1 + (index / 119) * 0.8;
    const half = Math.round((amplitude * 100) / 2);
    return `<rect x="${index}" y="${100 - half}" width="1" height="${half * 2}" fill="#000"/>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100"><rect width="100%" height="100%" fill="#fff"/>${bars}</svg>`;
  waveform = await sharp(Buffer.from(svg)).png().toBuffer();
  blank = await sharp({
    create: { width: 80, height: 40, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(content: Buffer, settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: "waveform.png", contentType: "image/png", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/audio/waveform-to-audio",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe("waveform-to-audio", () => {
  it("turns a waveform image into a WAV of the requested duration", async () => {
    const res = await runTool(waveform, { duration: 1, carrier: "tone", frequency: 300 });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);
    const wav = dl.rawPayload;
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt16LE(34)).toBe(16); // 16-bit
    expect(wav.readUInt32LE(40)).toBe(44_100 * 2); // one second of mono i16
    expect(wav.length).toBe(44 + 44_100 * 2);
    expect(
      Math.max(...Array.from({ length: 44_100 }, (_, i) => Math.abs(wav.readInt16LE(44 + i * 2)))),
    ).toBeGreaterThan(0);
  }, 60_000);

  it("writes stereo when asked", async () => {
    const res = await runTool(waveform, { duration: 0.5, channelMode: "stereo" });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.readUInt16LE(22)).toBe(2);
  }, 60_000);

  it("rejects an image with no waveform", async () => {
    const res = await runTool(blank, {});
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("No waveform found");
  });

  it("rejects settings outside the allowed range", async () => {
    const res = await runTool(waveform, { duration: 0.1 });
    expect(res.statusCode).toBe(400);
  });
});
