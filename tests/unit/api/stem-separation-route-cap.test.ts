/**
 * Stem separation holds the whole track in memory several times over, and
 * MAX_AUDIO_DURATION_S defaults to unlimited, so the route has a cap of its own.
 */
import type { MediaInfo } from "@snapotter/media-engine";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";

const mocks = vi.hoisted(() => ({
  cancelSingleJobGuarded: vi.fn(),
  deletePrefix: vi.fn(),
  enqueueToolJob: vi.fn(),
  getObjectBuffer: vi.fn(),
  insertToolJobAlias: vi.fn(),
  isStorageServiceFault: vi.fn(() => false),
  isToolInstalled: vi.fn(() => true),
  probeMedia: vi.fn(),
  receiveUpload: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock("@snapotter/media-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/media-engine")>()),
  probeMedia: mocks.probeMedia,
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: vi.fn(() => ({ from: () => ({ where: () => Promise.resolve([]) }) })),
  },
  schema: { jobs: { id: {}, status: {}, error: {} } },
}));

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  enqueueToolJob: mocks.enqueueToolJob,
  insertToolJobAlias: mocks.insertToolJobAlias,
}));

vi.mock("../../../apps/api/src/routes/progress.js", () => ({
  cancelSingleJobGuarded: mocks.cancelSingleJobGuarded,
}));

vi.mock("../../../apps/api/src/lib/feature-status.js", () => ({
  isFeatureInstalled: mocks.isToolInstalled,
}));

vi.mock("../../../apps/api/src/lib/upload-stream.js", () => ({
  receiveUpload: mocks.receiveUpload,
}));

vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>()),
  deletePrefix: mocks.deletePrefix,
  getObjectBuffer: mocks.getObjectBuffer,
  isStorageServiceFault: mocks.isStorageServiceFault,
}));

vi.mock("../../../apps/api/src/plugins/auth.js", () => ({
  getAuthUser: vi.fn(() => ({ id: "user-1", username: "test", role: "admin" })),
}));

vi.mock("../../../apps/api/src/lib/error-report.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/error-report.js")>()),
  reportError: mocks.reportError,
}));

import { registerStemSeparation } from "../../../apps/api/src/routes/tools/stem-separation.js";

type RouteHandler = (request: unknown, reply: unknown) => Promise<unknown>;
const handlers: Record<string, RouteHandler> = {};
const fakeApp = {
  post: vi.fn((path: string, handler: RouteHandler) => {
    handlers[path] = handler;
  }),
} as unknown as Parameters<typeof registerStemSeparation>[0];

const STEMS = "/api/v1/tools/audio/stem-separation";

const mutableEnv = env as unknown as { STEM_MAX_DURATION_S: number };
const originalCap = mutableEnv.STEM_MAX_DURATION_S;

function audioInfo(durationS: number | null): MediaInfo {
  return {
    container: "mp3",
    durationS,
    bitrateKbps: 320,
    streams: [{ type: "audio", codec: "mp3", sampleRate: 44_100, channels: 2 }],
  };
}

function makeReply() {
  return {
    statusCode: 200,
    payload: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send(payload: unknown) {
      this.payload = payload;
      return this;
    },
  };
}

async function post(filename: string) {
  const reply = makeReply();
  const parts = [
    { type: "file", fieldname: "file", filename, file: {} },
    { type: "field", fieldname: "settings", value: "{}" },
  ];
  await handlers[STEMS]?.(
    {
      headers: {},
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
      parts: async function* () {
        for (const p of parts) yield p;
      },
    },
    reply,
  );
  return reply;
}

beforeAll(() => registerStemSeparation(fakeApp));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isToolInstalled.mockReturnValue(true);
  mocks.isStorageServiceFault.mockReturnValue(false);
  mocks.deletePrefix.mockResolvedValue(undefined);
  mocks.enqueueToolJob.mockResolvedValue({});
  mocks.insertToolJobAlias.mockResolvedValue(true);
  mocks.getObjectBuffer.mockResolvedValue(Buffer.from("staged upload bytes"));
  mocks.receiveUpload.mockImplementation((part: { filename: string }, jobId: string) =>
    Promise.resolve({
      key: `uploads/${jobId}/${part.filename}`,
      filename: part.filename,
      size: 19,
    }),
  );
});

afterEach(() => {
  mutableEnv.STEM_MAX_DURATION_S = originalCap;
});

describe("stem separation duration cap", () => {
  it("defaults to a non-zero cap, so long tracks are bounded without operator setup", () => {
    expect(originalCap).toBeGreaterThan(0);
  });

  it("rejects a track longer than STEM_MAX_DURATION_S before enqueue", async () => {
    mutableEnv.STEM_MAX_DURATION_S = 600;
    mocks.probeMedia.mockResolvedValue(audioInfo(3600));

    const reply = await post("mix.mp3");

    expect(reply.statusCode).toBe(400);
    expect((reply.payload as { error: string }).error).toMatch(/3600s.*600s.*STEM_MAX_DURATION_S/);
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
    expect(mocks.deletePrefix).toHaveBeenCalled();
  });

  it("accepts a track within the cap", async () => {
    mutableEnv.STEM_MAX_DURATION_S = 600;
    mocks.probeMedia.mockResolvedValue(audioInfo(240));

    const reply = await post("song.mp3");

    expect(reply.statusCode).toBe(202);
    expect(mocks.enqueueToolJob).toHaveBeenCalledTimes(1);
  });

  it("treats 0 as unlimited", async () => {
    mutableEnv.STEM_MAX_DURATION_S = 0;
    mocks.probeMedia.mockResolvedValue(audioInfo(36_000));

    const reply = await post("long.mp3");

    expect(reply.statusCode).toBe(202);
  });
});
