import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  STEM_CHANNELS,
  STEM_COUNTS,
  STEM_MODELS,
  STEM_MODES,
  STEM_SAMPLE_RATE,
  separateStems,
} from "@snapotter/ai";
import { probeMedia, resolveEncoder, runFfmpeg } from "@snapotter/media-engine";
import { getBundleForTool, TOOL_BUNDLE_MAP } from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config.js";
import { registerAiJobHandler } from "../../jobs/ai-handlers.js";
import { enqueueToolJob, insertToolJobAlias } from "../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../../jobs/types.js";
import { formatZodErrors } from "../../lib/errors.js";
import { isFeatureInstalled } from "../../lib/feature-status.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { validateStagedMedia } from "../../lib/staged-media-validation.js";
import {
  STEM_OUTPUT_FORMATS,
  stemEncodeArgs,
  stemFilename,
  stemOutputRate,
  zipStems,
} from "../../lib/stem-output.js";
import {
  discardUnenqueuedUploads,
  hasPersistedJobRow,
  settleUnenqueuedAlias,
} from "../../lib/upload-cleanup.js";
import { receiveUpload } from "../../lib/upload-stream.js";
import { getAuthUser } from "../../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "../async-response.js";

const settingsSchema = z.object({
  mode: z.enum(STEM_MODES).default("two-stem"),
  model: z.enum(STEM_MODELS).default("htdemucs"),
  outputFormat: z.enum(STEM_OUTPUT_FORMATS).default("mp3"),
});

const FFMPEG_TIMEOUT_MS = 10 * 60_000;

// -- AI job handler (runs inside the BullMQ worker) --
registerAiJobHandler("stem-separation", async (input, data, ctx) => {
  const settings = settingsSchema.parse(data.settings);

  ctx.report(3, "Preparing audio");

  const audioDir = join(ctx.scratchDir, "audio");
  await mkdir(audioDir, { recursive: true });
  const audioPath = join(audioDir, data.filename);
  await writeFile(audioPath, input);

  // The probe is best effort: it sizes the deadline and gives the rate to write
  // the stems at. The decode below is what fails on a file ffmpeg cannot read.
  const probed = await probeMedia(audioPath, { signal: ctx.signal }).catch(() => null);
  const sourceRate = probed?.streams.find((stream) => stream.type === "audio")?.sampleRate;
  const outputRate = stemOutputRate(sourceRate, STEM_SAMPLE_RATE);

  // Demucs only ever sees raw 44.1 kHz stereo float32 that ffmpeg wrote, so any
  // container or sample rate the upload has is ffmpeg's problem, and the stems
  // go back out through ffmpeg too, resampled to the source's own rate. The raw files sit outside audioDir so an
  // upload can't be named over one of them.
  const rawDir = join(ctx.scratchDir, "raw");
  await mkdir(rawDir, { recursive: true });
  const mixPath = join(rawDir, "mix.f32le");
  await runFfmpeg(
    [
      "-i",
      audioPath,
      "-vn",
      "-ac",
      String(STEM_CHANNELS),
      "-ar",
      String(STEM_SAMPLE_RATE),
      "-f",
      "f32le",
      mixPath,
    ],
    { timeoutMs: FFMPEG_TIMEOUT_MS, signal: ctx.signal },
  );

  ctx.report(8, "Separating stems");

  const stemsDir = join(rawDir, "stems");
  const separation = await separateStems(
    mixPath,
    stemsDir,
    {
      mode: settings.mode,
      model: settings.model,
      durationS: probed?.durationS ?? null,
      signal: ctx.signal,
      toolId: "stem-separation",
    },
    // The sidecar reports 0 to 95; leave the top of the bar for encoding.
    (percent, stage) => ctx.report(Math.min(85, 8 + Math.round(percent * 0.8)), stage),
  );

  const base = data.filename.replace(/\.[^.]+$/, "");
  const encodedDir = join(ctx.scratchDir, "encoded");
  await mkdir(encodedDir, { recursive: true });
  const mp3Encoder = settings.outputFormat === "mp3" ? resolveEncoder("mp3") : "";

  const entries: Array<{ name: string; path: string }> = [];
  for (const stem of separation.stems) {
    ctx.report(86 + Math.round((entries.length / separation.stems.length) * 10), "Encoding stems");
    const name = stemFilename(base, stem.name, settings.outputFormat);
    const outPath = join(encodedDir, name);
    await runFfmpeg(
      stemEncodeArgs({
        format: settings.outputFormat,
        rawPath: stem.path,
        outPath,
        sampleRate: STEM_SAMPLE_RATE,
        channels: STEM_CHANNELS,
        outputSampleRate: outputRate,
        mp3Encoder,
      }),
      { timeoutMs: FFMPEG_TIMEOUT_MS, signal: ctx.signal },
    );
    entries.push({ name, path: outPath });
  }

  ctx.report(97, "Creating archive");
  const buffer = await zipStems(entries, STEM_COUNTS[settings.mode]);

  return {
    buffer,
    filename: `${base}_stems.zip`,
    contentType: "application/zip",
    resultPayload: {
      model: settings.model,
      mode: settings.mode,
      format: settings.outputFormat,
      stems: separation.stems.map((stem) => stem.name),
    },
  };
});

export function registerStemSeparation(app: FastifyInstance) {
  app.post(
    "/api/v1/tools/audio/stem-separation",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const toolId = "stem-separation";
      const userId = getAuthUser(request)?.id ?? null;
      const jobId = randomUUID();
      let filename = "audio";
      let settingsRaw: string | null = null;
      let clientJobId: string | null = null;
      let clientJobIdRaw: string | null = null;
      let fileId: string | null = null;
      let saveModeRaw: string | null = null;
      let inputKey: string | null = null;
      let durationS: number | null = null;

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

        // Local only: a remote worker that has the bundle can't run this tool.
        if (!isFeatureInstalled(TOOL_BUNDLE_MAP[toolId], { includeRemote: false })) {
          const bundle = getBundleForTool(toolId);
          return reply.status(409).send({
            error: "Feature not installed",
            code: "FEATURE_NOT_INSTALLED",
            feature: TOOL_BUNDLE_MAP[toolId],
            featureName: bundle?.name ?? toolId,
            estimatedSize: bundle?.estimatedSize ?? "unknown",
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
          onPrepared: (prepared) => {
            durationS = prepared.durationS ?? null;
          },
        });
        if (rejection) return reply.status(rejection.status).send(rejection.body);

        // Memory grows with the track, and MAX_AUDIO_DURATION_S defaults to
        // unlimited, so this tool has a cap of its own.
        const cap = env.STEM_MAX_DURATION_S;
        if (cap > 0 && durationS !== null && durationS > cap) {
          return reply.status(400).send({
            error: `Track is ${Math.round(durationS)}s, over the ${cap}s limit for stem separation (STEM_MAX_DURATION_S)`,
          });
        }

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
