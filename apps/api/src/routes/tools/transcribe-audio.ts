import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { transcribeAudio } from "@snapotter/ai";
import { runFfmpeg } from "@snapotter/media-engine";
import {
  DEFAULT_WHISPER_MODEL,
  getBundleForTool,
  TOOL_BUNDLE_MAP,
  WHISPER_MODEL_SIZES,
} from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { registerAiJobHandler } from "../../jobs/ai-handlers.js";
import { enqueueToolJob, insertToolJobAlias } from "../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../../jobs/types.js";
import { NO_SPEECH_DETECTED_WARNING } from "../../lib/empty-result-warnings.js";
import { formatZodErrors } from "../../lib/errors.js";
import { featureGateErrorFields, isToolInstalled } from "../../lib/feature-status.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { validateStagedMedia } from "../../lib/staged-media-validation.js";
import { type TranscriptSegment, toSrt, toVtt } from "../../lib/subtitle-format.js";
import {
  discardUnenqueuedUploads,
  hasPersistedJobRow,
  settleUnenqueuedAlias,
} from "../../lib/upload-cleanup.js";
import { receiveUpload } from "../../lib/upload-stream.js";
import { getAuthUser } from "../../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "../async-response.js";

const settingsSchema = z.object({
  language: z
    .enum(["auto", "en", "de", "fr", "es", "zh", "ja", "ko", "id", "th", "vi"])
    .default("auto"),
  model: z.enum(WHISPER_MODEL_SIZES).default(DEFAULT_WHISPER_MODEL),
  outputFormat: z.enum(["txt", "srt", "vtt"]).default("txt"),
});

const OUTPUT_CONTENT_TYPES: Record<string, string> = {
  txt: "text/plain",
  srt: "application/x-subrip",
  vtt: "text/vtt",
};

// -- AI job handler (runs inside the BullMQ worker) --
registerAiJobHandler("transcribe-audio", async (input, data, ctx) => {
  const settings = settingsSchema.parse(data.settings);

  ctx.report(5, "Preparing audio");

  const audioDir = join(ctx.scratchDir, "audio");
  await mkdir(audioDir, { recursive: true });
  const audioPath = join(audioDir, data.filename);
  await writeFile(audioPath, input);

  // faster-whisper decodes with PyAV, which rejects files the ffmpeg CLI plays
  // fine (a zero-length Vorbis packet, #4980), so whisper only ever sees a
  // 16 kHz mono WAV that ffmpeg wrote. It sits outside audioDir so an upload
  // named audio-16k.wav can't be its own output.
  const wavPath = join(ctx.scratchDir, "audio-16k.wav");
  await runFfmpeg(
    ["-i", audioPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wavPath],
    { timeoutMs: 10 * 60_000, signal: ctx.signal },
  );

  ctx.report(10, "Transcribing audio");

  const result = await transcribeAudio(
    wavPath,
    {
      language: settings.language,
      model: settings.model,
      signal: ctx.signal,
      toolId: "transcribe-audio",
    },
    (percent, stage) => ctx.report(percent, stage),
  );

  // Adapt bridge segments to the api-side TranscriptSegment shape (identical structure).
  const segments: TranscriptSegment[] = result.segments.map((seg) => ({
    startS: seg.startS,
    endS: seg.endS,
    text: seg.text,
  }));

  const base = data.filename.replace(/\.[^.]+$/, "");
  const ext = settings.outputFormat;
  const outName = `${base}.${ext}`;

  let content: string;
  if (ext === "srt") {
    content = toSrt(segments);
  } else if (ext === "vtt") {
    content = toVtt(segments);
  } else {
    content = result.text;
  }

  return {
    buffer: Buffer.from(content, "utf-8"),
    filename: outName,
    contentType: OUTPUT_CONTENT_TYPES[ext],
    resultPayload: {
      language: result.language,
      segments: segments.length,
      ...(result.text.trim() === "" && { warning: NO_SPEECH_DETECTED_WARNING }),
    },
  };
});

export function registerTranscribeAudio(app: FastifyInstance) {
  app.post(
    "/api/v1/tools/audio/transcribe-audio",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const toolId = "transcribe-audio";
      const userId = getAuthUser(request)?.id ?? null;
      const jobId = randomUUID();
      let filename = "audio";
      let settingsRaw: string | null = null;
      let clientJobId: string | null = null;
      let clientJobIdRaw: string | null = null;
      let fileId: string | null = null;
      let saveModeRaw: string | null = null;
      let inputKey: string | null = null;

      try {
        const parts = request.parts();
        for await (const part of parts) {
          if (part.type === "file") {
            const upload = await receiveUpload(part, jobId);
            inputKey = upload.key;
            filename = upload.filename;
          } else if (part.fieldname === "settings") {
            settingsRaw = part.value as string;
          } else if (part.fieldname === "clientJobId") {
            clientJobIdRaw = part.value as string;
          } else if (part.fieldname === "fileId") {
            fileId = part.value as string;
          } else if (part.fieldname === "saveMode") {
            saveModeRaw = part.value as string;
          }
        }
      } catch (err) {
        await discardUnenqueuedUploads(jobId, request.log);
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }

      let enqueued = false;
      let aliasStamped = false;
      try {
        const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
        if (clientJobIdField === null) {
          return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
        }
        clientJobId = clientJobIdField ?? null;

        // Stamp the client-facing alias before any pre-enqueue work (#892): a
        // cancel landing between parse and enqueueToolJob needs a durable pointer
        // to resolve. Insert-only; enqueueToolJob re-points it at enqueue (#886).
        if (clientJobId && clientJobId !== jobId) {
          aliasStamped =
            (await insertToolJobAlias({ jobId, clientJobId, userId, pool: "ai" })) !== false;
        }

        const saveMode = parseSaveModeField(saveModeRaw);
        if (saveMode === null) {
          return reply.status(400).send({ error: INVALID_SAVE_MODE_ERROR });
        }

        if (!inputKey) {
          return reply.status(400).send({ error: "No audio file provided" });
        }

        let settings: z.infer<typeof settingsSchema>;
        try {
          const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
          const result = settingsSchema.safeParse(parsed);
          if (!result.success) {
            return reply.status(400).send({
              error: "Invalid settings",
              details: formatZodErrors(result.error.issues),
            });
          }
          settings = result.data;
        } catch {
          return reply.status(400).send({ error: "Settings must be valid JSON" });
        }

        if (!isToolInstalled(toolId)) {
          const bundle = getBundleForTool(toolId);
          return reply.status(409).send({
            error: "Feature not installed",
            code: "FEATURE_NOT_INSTALLED",
            feature: TOOL_BUNDLE_MAP[toolId],
            featureName: bundle?.name ?? toolId,
            estimatedSize: bundle?.estimatedSize ?? "unknown",
            ...featureGateErrorFields(TOOL_BUNDLE_MAP[toolId]),
          });
        }

        // The media ingress check needs ffprobe. It stays after the gate so a
        // missing engine cannot turn a valid request into 503 ahead of the 409.
        const rejection = await validateStagedMedia({
          key: inputKey,
          filename,
          kind: "audio",
          toolId,
          jobId,
          log: request.log,
        });
        if (rejection) return reply.status(rejection.status).send(rejection.body);

        enqueued = true;
        const jobData: ToolJobData = {
          jobId,
          toolId,
          userId,
          pool: "ai",
          inputRefs: [inputKey],
          filename,
          settings,
          clientJobId: clientJobId ?? undefined,
          fileId: fileId ?? undefined,
          saveMode,
          kind: "ai-tool",
        };
        try {
          await enqueueToolJob(jobData);
          clientJobId = jobData.clientJobId ?? null;
        } catch (err) {
          if (!(await hasPersistedJobRow(jobId, request.log))) enqueued = false;
          throw err;
        }

        return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
      } finally {
        if (!enqueued) {
          await discardUnenqueuedUploads(jobId, request.log);
          if (aliasStamped) {
            await settleUnenqueuedAlias(jobId, clientJobId, request.log);
          }
        }
      }
    },
  );
}
