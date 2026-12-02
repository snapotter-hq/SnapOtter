import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A video with no audio stream is a bad input, not a server fault: the job
// fails with a 400 the way video-loudnorm does, and it never reaches ffmpeg or Whisper.

const mocks = vi.hoisted(() => ({
  transcribeAudio: vi.fn(),
  probeMedia: vi.fn(),
  runFfmpeg: vi.fn(),
}));

vi.mock("@snapotter/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/ai")>()),
  transcribeAudio: mocks.transcribeAudio,
}));

vi.mock("@snapotter/media-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/media-engine")>()),
  probeMedia: mocks.probeMedia,
  runFfmpeg: mocks.runFfmpeg,
}));

import { runAiToolJob } from "../../../apps/api/src/jobs/ai-handlers.js";
import type { ToolJobData } from "../../../apps/api/src/jobs/types.js";
import { failureStatus, validationErrorFields } from "../../../apps/api/src/jobs/worker-shared.js";
import { NO_AUDIO_TRACK_MESSAGE } from "../../../apps/api/src/modality/media-input.js";
import "../../../apps/api/src/routes/tools/auto-subtitles.js";

let scratchDir: string;

beforeEach(async () => {
  vi.clearAllMocks();
  scratchDir = await mkdtemp(join(tmpdir(), "auto-subtitles-no-audio-"));
  mocks.probeMedia.mockResolvedValue({ streams: [{ type: "video" }] });
});

afterEach(async () => {
  await rm(scratchDir, { recursive: true, force: true });
});

const job: ToolJobData = {
  jobId: "auto-subtitles-job",
  toolId: "auto-subtitles",
  userId: null,
  pool: "ai",
  inputRefs: ["uploads/auto-subtitles-job/silent.mp4"],
  filename: "silent.mp4",
  settings: { format: "srt" },
  kind: "ai-tool",
};

describe("auto-subtitles with a video that has no audio track", () => {
  it("fails as an input validation error with a 400 and NO_AUDIO_TRACK", async () => {
    const err = await runAiToolJob(job, Buffer.from("x"), {
      scratchDir,
      signal: new AbortController().signal,
      report: vi.fn(),
    }).then(
      () => undefined,
      (e: unknown) => e,
    );

    expect(err).toMatchObject({ name: "InputValidationError", message: NO_AUDIO_TRACK_MESSAGE });
    expect(failureStatus(err)).toEqual({ httpStatus: 400 });
    expect(validationErrorFields(err)).toMatchObject({ code: "NO_AUDIO_TRACK" });
    expect(mocks.runFfmpeg).not.toHaveBeenCalled();
    expect(mocks.transcribeAudio).not.toHaveBeenCalled();
  });
});
