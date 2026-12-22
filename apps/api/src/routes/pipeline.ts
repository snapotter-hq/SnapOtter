/**
 * Pipeline execution, save, read, update, and delete routes.
 *
 * POST   /api/v1/pipeline/execute  -- Execute a pipeline (array of tool steps)
 * POST   /api/v1/pipeline/save     -- Save a pipeline definition
 * GET    /api/v1/pipeline/list     -- List saved pipelines
 * GET    /api/v1/pipeline/:id      -- Read one saved pipeline
 * PUT    /api/v1/pipeline/:id      -- Update one saved pipeline
 * DELETE /api/v1/pipeline/:id      -- Delete a saved pipeline
 * POST   /api/v1/pipeline/batch    -- Batch pipeline execution (ZIP output)
 */

import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { extname } from "node:path";
import {
  FEATURE_BUNDLES,
  hasServerErrorStatus,
  isSafeMessageError,
  isToolInputError,
  MODALITY_POOL,
  pipelineStepMismatch,
  TOOLS,
  toolInputErrorCode,
} from "@snapotter/shared";
import type { FlowJob } from "bullmq";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { claimBatchAlias } from "../jobs/batch-alias.js";
import { clearBatchCanceled, recordChildOutcome } from "../jobs/batch-progress.js";
import {
  flowParentStored,
  getFlowProducer,
  injectTraceContext,
  waitForJob,
} from "../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  type Pool,
  parseClientJobIdField,
  queueName,
  type ToolJobData,
  type ToolJobResult,
} from "../jobs/types.js";
import { analyticsDistinctId } from "../lib/analytics-distinct-id.js";
import { autoOrient } from "../lib/auto-orient.js";
import { type BatchFileNotes, compactFileNotes } from "../lib/batch-file-notes.js";
import { clientDisconnectSignal } from "../lib/client-disconnect-signal.js";
import { getSecurityHeaders } from "../lib/csp.js";
import {
  type BatchFault,
  preFailureFaultFields,
  reportEngineUnavailable,
  sharedServerFault,
} from "../lib/engine-unavailable.js";
import { markQueueEventsJobFailure, markUpstreamError, reportError } from "../lib/error-report.js";
import {
  formatZodErrors,
  friendlyError,
  sharedFailureReason,
  stripInternalPaths,
} from "../lib/errors.js";
import { featureGateErrorFields, getFirstMissingBundleForTool } from "../lib/feature-status.js";
import { validateImageBuffer } from "../lib/file-validation.js";
import {
  asDecoderOutOfMemory,
  cliDecodeFailureDetails,
  DecoderOutOfMemoryError,
  decodeToSharpCompat,
  isDecoderUnavailable,
  needsCliDecode,
  noteDecoderFallback,
} from "../lib/format-decoders.js";
import { decodeHeic } from "../lib/heic-converter.js";
import {
  findBatchConcurrencyBreach,
  findJobConcurrencyBreach,
  JOB_CONCURRENCY_ERROR,
} from "../lib/job-concurrency.js";
import { formatLimit, multipartFailure } from "../lib/multipart-parts.js";
import { nonFiniteSettingsDetails } from "../lib/non-finite.js";
import {
  deleteObject,
  getObjectStream,
  normalizeOperationalWriteError,
  putObject,
} from "../lib/object-storage.js";
import { ocrIngressStatus, resolveOcrIngressSettings } from "../lib/ocr-capability.js";
import { prepareOcrIngressImage } from "../lib/ocr-image-input.js";
import {
  findOcrEncodedInputViolation,
  ocrUploadErrorMessage,
  ocrUploadErrorStatus,
  resolveOcrEncodedInputLimit,
  resolveOcrUploadLimits,
} from "../lib/ocr-limits.js";
import {
  assertOcrPdfPageSelection,
  configuredUploadLimit,
  ocrPdfPagesSetting,
  type SpooledMultipartFile,
  spoolMultipartFile,
  storeValidatedOcrPdf,
} from "../lib/ocr-pdf-ingress.js";
import { isUniqueViolation } from "../lib/pg-errors.js";
import { resolveToolPool } from "../lib/pool.js";
import { safeIsRemoteAiConfigured, safeRefreshRemoteAiCapabilities } from "../lib/remote-ai.js";
import { withRouteScratch } from "../lib/route-scratch.js";
import { settledFailureResponse } from "../lib/settled-failure.js";
import { isStorableJson, toStorableJson } from "../lib/storable-json.js";
import {
  decompressSvgz,
  isSvgClientError,
  sanitizeSvg,
  svgClientErrorFields,
} from "../lib/svg-sanitize.js";
import { InputValidationError } from "../modality/contract.js";
import {
  engineUnavailable,
  rasterizeSvgInput,
  replaceExtWithPng,
} from "../modality/image-input.js";
import { inputHandlerForInput } from "../modality/input-handler.js";
import { hasEffectivePermission, hasEffectiveToolAccess } from "../permissions.js";
import { type AuthUser, requireAuth } from "../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "./async-response.js";
import {
  clearTerminalReplayKey,
  failBatchJob,
  updateJobProgress,
  updateSingleFileProgress,
} from "./progress.js";
import { getRegisteredToolIds, getToolConfig, orientOutputFormat } from "./tool-factory.js";

/**
 * Gate the saved-pipeline routes on the pipeline permissions.
 *
 * Either grant is enough: `pipelines:all` is the broader one, so a holder of it
 * is never locked out for lacking `pipelines:own`. Same rule as
 * `requireApiKeyManagement` in routes/api-keys.ts and `requireFileAccess` in
 * routes/user-files.ts.
 *
 * Only the stored-pipeline routes (save, list, delete) are gated. /execute and
 * /batch persist nothing and are ad-hoc chains of tools, so they stay governed
 * by `tools:use` and the per-tool access gate.
 *
 * See SEC-20260726-C01.
 */
async function requirePipelineAccess(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  const user = requireAuth(request, reply);
  if (!user) return null;

  if (
    !(await hasEffectivePermission(user, "pipelines:own")) &&
    !(await hasEffectivePermission(user, "pipelines:all"))
  ) {
    reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }

  return user;
}

/** Schema for a single pipeline step. */
export const pipelineStepSchema = z.object({
  toolId: z.string(),
  settings: z.record(z.unknown()).default({}),
});

/** Schema for a full pipeline definition. */
const stepsSchema =
  env.MAX_PIPELINE_STEPS > 0
    ? z
        .array(pipelineStepSchema)
        .min(1, "Pipeline must have at least one step")
        .max(env.MAX_PIPELINE_STEPS, "Pipeline exceeds maximum steps")
    : z.array(pipelineStepSchema).min(1, "Pipeline must have at least one step");

export const pipelineDefinitionSchema = z.object({
  steps: stepsSchema,
});

/** Schema for saving a pipeline. */
export const savePipelineSchema = z.object({
  name: z.string().min(1, "Pipeline name is required").max(100),
  description: z.string().max(500).optional(),
  steps: stepsSchema,
});

/** Resolve a pipeline step's toolId (routing resize with contentAware to content-aware-resize). */
export function resolvePipelineStepToolId(step: {
  toolId: string;
  settings?: Record<string, unknown>;
}): string {
  return step.toolId === "resize" && step.settings?.contentAware
    ? "content-aware-resize"
    : step.toolId;
}

function resolvePipelineSteps(
  steps: Array<{ toolId: string; settings?: Record<string, unknown> }>,
): Array<{ toolId: string; resolvedToolId: string }> {
  return steps.map((step) => ({
    toolId: step.toolId,
    resolvedToolId: resolvePipelineStepToolId(step),
  }));
}

/**
 * Reject a step that can't read what the previous step produces, before any
 * step runs. Without this an image-to-audio chain ran the image step and then
 * failed with a misleading duration error (#4343). Steps whose tool has no
 * shared metadata are not judged here; the rule itself is pipelineStepMismatch.
 */
export function pipelineStepModalityError(
  steps: Array<{ toolId: string; resolvedToolId: string }>,
  index: number,
): string | null {
  if (index === 0) return null;
  const prev = TOOLS.find((t) => t.id === steps[index - 1].resolvedToolId);
  const tool = TOOLS.find((t) => t.id === steps[index].resolvedToolId);
  if (!prev || !tool) return null;
  const mismatch = pipelineStepMismatch(prev, tool);
  if (!mismatch) return null;
  return `Step ${index + 1} (${steps[index].toolId}): expects ${mismatch.expects} input, but step ${index} (${steps[index - 1].toolId}) outputs ${mismatch.receives}`;
}

// ── Helpers ────────────────────────────────────────────────────

interface ParsedStep {
  toolId: string;
  resolvedToolId: string;
  parsedSettings: unknown;
  pool: Pool;
}

function pipelineStepCount(raw: string | null): number {
  try {
    return (JSON.parse(raw ?? "{}") as { steps?: unknown[] }).steps?.length ?? 0;
  } catch {
    return 0;
  }
}

function firstPipelineToolId(raw: string | null): string | undefined {
  try {
    return (JSON.parse(raw ?? "{}") as { steps?: Array<{ toolId?: string }> }).steps?.[0]?.toolId;
  } catch {
    return undefined;
  }
}

/**
 * The first step's output format for autoOrient, read from the raw pipeline
 * field because orientation runs before the pipeline is validated (#5133).
 */
function firstStepOutputFormat(raw: string | null, filename: string) {
  let step: { toolId?: unknown; settings?: unknown } | undefined;
  try {
    step = (JSON.parse(raw ?? "{}") as { steps?: Array<typeof step> }).steps?.[0];
  } catch {
    return undefined;
  }
  if (typeof step?.toolId !== "string") return undefined;
  const settings =
    step.settings && typeof step.settings === "object"
      ? (step.settings as Record<string, unknown>)
      : undefined;
  return orientOutputFormat(
    resolvePipelineStepToolId({ toolId: step.toolId, settings }),
    () => step?.settings ?? {},
    filename,
  );
}

/**
 * Tools whose settings carry passwords. They are blocked from ALL pipeline
 * paths so secrets never persist in step rows (the single-tool route redacts
 * via dbSettings).
 */
const PASSWORD_TOOLS = new Set(["protect-pdf", "unlock-pdf", "unlock-office"]);

export interface PipelineStepValidationError {
  status: 400 | 403;
  body: Record<string, unknown>;
}

/**
 * Validate saved steps against the registry, the caller's per-tool access and
 * the chain modality rule. Shared by save and update so an edited definition
 * can't hold anything the runner would reject later, and by scheduled
 * pipelines, which re-check the schedule owner's access before every run.
 */
export async function validateSavedPipelineSteps(
  user: AuthUser,
  steps: Array<{ toolId: string; settings: Record<string, unknown> }>,
): Promise<PipelineStepValidationError | null> {
  const resolvedSteps = resolvePipelineSteps(steps);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const resolvedToolId = resolvedSteps[i].resolvedToolId;
    const toolConfig = getToolConfig(resolvedToolId);
    if (!toolConfig) {
      return {
        status: 400,
        body: { error: `Step ${i + 1} (${step.toolId}): Tool not found or not available` },
      };
    }
    if (!(await hasEffectiveToolAccess(user, resolvedToolId))) {
      return {
        status: 403,
        body: {
          error: `Step ${i + 1} (${step.toolId}): You don't have permission to use this tool`,
        },
      };
    }
    if (PASSWORD_TOOLS.has(step.toolId)) {
      return {
        status: 400,
        body: {
          error: `Step ${i + 1} (${step.toolId}): This tool cannot be used in pipelines because it requires a password`,
        },
      };
    }
    const modalityError = pipelineStepModalityError(resolvedSteps, i);
    if (modalityError) {
      return { status: 400, body: { error: modalityError } };
    }
    // Same schema the tool route and /execute use, so a saved step can't fail
    // at run time on settings.
    const nonFinite = nonFiniteSettingsDetails(step.settings);
    if (nonFinite) {
      return {
        status: 400,
        body: { error: `Step ${i + 1} (${step.toolId}): Invalid settings`, details: nonFinite },
      };
    }
    const settingsResult = toolConfig.settingsSchema.safeParse(step.settings);
    if (!settingsResult.success) {
      return {
        status: 400,
        body: {
          error: `Step ${i + 1} (${step.toolId}): Invalid settings`,
          details: settingsResult.error.issues.map(
            (iss: { path: (string | number)[]; message: string }) => ({
              path: iss.path.join("."),
              message: iss.message,
            }),
          ),
        },
      };
    }
  }
  return null;
}

/** Recursively inject OTel trace context into every node of a FlowJob tree. */
function injectTraceContextIntoFlow(node: FlowJob): void {
  injectTraceContext(node.data as ToolJobData);
  if (node.children) {
    for (const child of node.children) {
      injectTraceContextIntoFlow(child);
    }
  }
}

/**
 * Build a FlowJob tree for a single-file pipeline.
 *
 * BullMQ children run BEFORE parents, so the sequential chain nests
 * with step 0 deepest:
 *
 *   finalize (parent)
 *     step N-1
 *       step N-2
 *         ...
 *           step 0 (deepest leaf, runs first)
 */
function buildPipelineFlowTree(opts: {
  jobId: string;
  userId: string | null;
  username?: string;
  requestIp?: string;
  requestId?: string;
  parsedSteps: ParsedStep[];
  uploadKey: string;
  filename: string;
  pipelinePool: Pool;
  clientJobId?: string;
  parentId?: string;
  totalFiles?: number;
  analyticsDistinctId?: string;
}): { tree: FlowJob; stepJobIds: string[] } {
  const {
    jobId,
    userId,
    username,
    requestIp,
    requestId,
    parsedSteps,
    uploadKey,
    filename,
    pipelinePool,
    clientJobId,
    parentId,
    totalFiles,
    analyticsDistinctId,
  } = opts;
  const totalSteps = parsedSteps.length;
  const stepJobIds = parsedSteps.map((_: unknown, i: number) => `${jobId}-s${i}`);

  // Build bottom-up: step 0 is the deepest leaf
  // Steps swallow failures via return markers, so a retry would never
  // run; attempts: 1 makes that explicit. A step can still hard-fail
  // outside its own handler (stall eviction after an OOM kill); without
  // ignoreDependencyOnFailure that wedges its parent in waiting-children
  // forever and no terminal frame ever reaches the client. With it, the
  // parent step runs, sees the predecessor has no output, and propagates a
  // clean failure up to the finalize (#766).
  // Steps carry parentId (#771): pipeline-batch steps key their cooperative
  // cancel check on the batch parent; single-run steps key it on
  // clientJobId instead.
  let currentNode: FlowJob = {
    name: parsedSteps[0].resolvedToolId,
    queueName: queueName(parsedSteps[0].pool),
    data: {
      kind: "pipeline-step",
      jobId: stepJobIds[0],
      toolId: parsedSteps[0].resolvedToolId,
      userId,
      pool: parsedSteps[0].pool,
      stepIndex: 0,
      totalSteps,
      prevJobId: undefined,
      clientJobId,
      parentId,
      inputRefs: [uploadKey],
      filename,
      settings: parsedSteps[0].parsedSettings,
      analyticsDistinctId,
    } satisfies ToolJobData,
    opts: { jobId: stepJobIds[0], attempts: 1, ignoreDependencyOnFailure: true },
  };

  for (let i = 1; i < totalSteps; i++) {
    currentNode = {
      name: parsedSteps[i].resolvedToolId,
      queueName: queueName(parsedSteps[i].pool),
      data: {
        kind: "pipeline-step",
        jobId: stepJobIds[i],
        toolId: parsedSteps[i].resolvedToolId,
        userId,
        pool: parsedSteps[i].pool,
        stepIndex: i,
        totalSteps,
        prevJobId: stepJobIds[i - 1],
        clientJobId,
        parentId,
        inputRefs: [],
        filename,
        settings: parsedSteps[i].parsedSettings,
        analyticsDistinctId,
      } satisfies ToolJobData,
      opts: { jobId: stepJobIds[i], attempts: 1, ignoreDependencyOnFailure: true },
      children: [currentNode],
    };
  }

  // Finalize parent: runs on the pipeline's modality pool (lightweight DB reads
  // + one object copy; steps already run on their own per-step pools; system
  // pool is reserved for crons + batch manifest assembly)
  const tree: FlowJob = {
    name: "pipeline-finalize",
    queueName: queueName(pipelinePool),
    data: {
      kind: "pipeline-finalize",
      jobId,
      toolId: "pipeline",
      userId,
      username,
      requestIp,
      requestId,
      pool: pipelinePool,
      totalSteps,
      clientJobId,
      parentId,
      totalFiles,
      inputRefs: [],
      filename,
      settings: {},
      analyticsDistinctId,
    } satisfies ToolJobData,
    // In a batch, this finalize is itself a child of batch-finalize and must
    // not wedge the batch if it hard-fails.
    opts: { jobId, attempts: 1, ...(parentId ? { ignoreDependencyOnFailure: true } : {}) },
    children: [currentNode],
  };

  return { tree, stepJobIds };
}

export async function registerPipelineRoutes(app: FastifyInstance): Promise<void> {
  /**
   * POST /api/v1/pipeline/execute
   *
   * Accepts multipart with:
   *   - A file part (the file to process)
   *   - A "pipeline" field containing JSON: { steps: [{ toolId, settings }, ...] }
   *
   * Enqueues a BullMQ FlowProducer tree (nested children for sequential
   * execution) and blocks until the finalize job completes.
   */
  app.post(
    "/api/v1/pipeline/execute",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const authUser = requireAuth(request, reply);
      if (!authUser) return reply;

      return withRouteScratch("pipeline", async (scratchDir) => {
        const ingressSignal = clientDisconnectSignal(reply);
        let uncommittedUploadKey: string | undefined;
        try {
          let file: SpooledMultipartFile | null = null;
          let filename = "file";
          let pipelineRaw: string | null = null;
          let clientJobId: string | null = null;
          let clientJobIdRaw: string | null = null;

          // Parse multipart
          try {
            // The pipeline definition may follow the file. Until the first step is
            // known, stream with OCR's hard ceiling so a file-first request cannot
            // bypass it by making us spool unbounded bytes. Large non-OCR callers
            // can put the pipeline field first and retain the operator's limit.
            const parts = request.parts();
            for await (const part of parts) {
              if (part.type === "file") {
                if (file) throw new InputValidationError("Only one pipeline input is allowed");
                const knownFirstToolId = firstPipelineToolId(pipelineRaw);
                const ingressLimits =
                  knownFirstToolId === undefined ||
                  knownFirstToolId === "ocr" ||
                  knownFirstToolId === "ocr-pdf"
                    ? resolveOcrUploadLimits(env.MAX_UPLOAD_SIZE_MB)
                    : undefined;
                file = await spoolMultipartFile(part, scratchDir, 0, {
                  maxBytes: Math.min(
                    configuredUploadLimit(env.MAX_UPLOAD_SIZE_MB) ?? Number.MAX_SAFE_INTEGER,
                    ingressLimits?.fileBytes ?? Number.MAX_SAFE_INTEGER,
                  ),
                  signal: ingressSignal,
                });
                filename = file.filename;
              } else if (part.fieldname === "pipeline") {
                pipelineRaw = part.value as string;
              } else if (part.fieldname === "clientJobId") {
                clientJobIdRaw = part.value as string;
              }
            }
          } catch (err) {
            const statusCode = ocrUploadErrorStatus(err);
            if (statusCode === 413) {
              const failure = multipartFailure(err);
              return reply.status(failure.status).send(failure.body);
            }
            return reply.status(statusCode).send({
              error: ocrUploadErrorMessage(statusCode),
              details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
            });
          }

          const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
          if (clientJobIdField === null) {
            return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
          }
          clientJobId = clientJobIdField ?? null;

          if (!file || file.size === 0) {
            return reply.status(400).send({ error: "No file provided" });
          }
          let processBuffer: Buffer | null = null;

          // The first pipeline step determines the input modality, so non-image
          // inputs (audio/video/document) get validated by the right handler instead
          // of always being forced through image validation/decoding.
          let firstToolId: string | undefined;
          firstToolId = firstPipelineToolId(pipelineRaw);
          if (firstToolId === "ocr" || firstToolId === "ocr-pdf") {
            const violation = findOcrEncodedInputViolation([file.size], env.MAX_UPLOAD_SIZE_MB);
            if (violation) {
              return reply.status(413).send({
                error: `OCR pipeline input exceeds the ${formatLimit(violation.limitBytes)} ${violation.scope} safety limit`,
              });
            }
          }
          const inputModality = TOOLS.find((t) => t.id === firstToolId)?.modality ?? "image";
          if (firstToolId !== "ocr-pdf") {
            try {
              processBuffer = await readFile(file.path).catch((err: unknown) => {
                throw asDecoderOutOfMemory(err);
              });
            } finally {
              await rm(file.path, { force: true }).catch(() => {});
            }
            if (inputModality === "image" && firstToolId === "ocr") {
              try {
                const prepared = await prepareOcrIngressImage(processBuffer, filename, scratchDir, {
                  maxPixels: env.MAX_OCR_INPUT_PIXELS,
                });
                processBuffer = prepared.buffer;
                filename = prepared.filename;
              } catch (err) {
                if (err instanceof InputValidationError) {
                  reportEngineUnavailable(err, firstToolId ?? "pipeline", request.log);
                  const body: Record<string, string> = { error: err.message };
                  if (err.details) body.details = err.details;
                  if (err.code) body.code = err.code;
                  return reply.status(err.statusCode).send(body);
                }
                throw err;
              }
            } else if (inputModality === "image") {
              // Validate the initial image
              let validation: Awaited<ReturnType<typeof validateImageBuffer>>;
              try {
                validation = await validateImageBuffer(processBuffer, filename);
              } catch (rawErr) {
                const err = asDecoderOutOfMemory(rawErr);
                if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                  const unavailable = engineUnavailable(err);
                  reportEngineUnavailable(unavailable, firstToolId ?? "pipeline", request.log);
                  const body: Record<string, string> = { error: unavailable.message };
                  if (unavailable.details) body.details = unavailable.details;
                  if (unavailable.code) body.code = unavailable.code;
                  return reply.status(unavailable.statusCode).send(body);
                }
                throw rawErr;
              }
              if (!validation.valid) {
                return reply.status(400).send({
                  error: `Invalid image: ${validation.reason}`,
                });
              }

              // Decode HEIC/HEIF input via system heif-dec
              if (validation.format === "heif") {
                try {
                  processBuffer = await decodeHeic(processBuffer);
                  const ext = filename.match(/\.[^.]+$/)?.[0];
                  if (ext) filename = `${filename.slice(0, -ext.length)}.png`;
                } catch (rawErr) {
                  const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
                  if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
                  return reply.status(422).send({
                    error: "Failed to decode HEIC file. Ensure libheif-examples is installed.",
                    details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
                  });
                }
              }

              // Decode CLI-decoded formats (RAW, TGA, PSD, EXR, HDR)
              let fallbackFormat: string | undefined;
              if (needsCliDecode(validation.format)) {
                try {
                  const fileExt = extname(filename).toLowerCase().replace(/^\./, "") || undefined;
                  processBuffer = await decodeToSharpCompat(
                    processBuffer,
                    validation.format,
                    fileExt,
                  );
                  const ext = filename.match(/\.[^.]+$/)?.[0];
                  if (ext) filename = `${filename.slice(0, -ext.length)}.png`;
                } catch (rawDecodeErr) {
                  const decodeErr = normalizeOperationalWriteError(
                    asDecoderOutOfMemory(rawDecodeErr),
                  );
                  if (
                    decodeErr instanceof DecoderOutOfMemoryError ||
                    (hasServerErrorStatus(decodeErr) && !isDecoderUnavailable(decodeErr))
                  ) {
                    throw decodeErr;
                  }
                  try {
                    const meta = await sharp(processBuffer).metadata();
                    fallbackFormat = meta.format;
                    if (fallbackFormat !== "svg") {
                      await sharp(processBuffer).resize(1).raw().toBuffer();
                    }
                    noteDecoderFallback(decodeErr, validation.format, request.log);
                  } catch (rawProbeErr) {
                    const probeErr = asDecoderOutOfMemory(rawProbeErr);
                    if (probeErr instanceof DecoderOutOfMemoryError) throw probeErr;
                    if (isDecoderUnavailable(decodeErr) || hasServerErrorStatus(decodeErr)) {
                      throw decodeErr;
                    }
                    request.log.warn({ err: decodeErr, toolId: "pipeline" }, "Decode failed");
                    return reply.status(422).send({
                      error: `Failed to decode ${validation.format} file`,
                      details: cliDecodeFailureDetails(decodeErr, rawProbeErr),
                    });
                  }
                }
              }

              // Sanitize SVG input and normalize EXIF orientation
              if (validation.format === "svg" || fallbackFormat === "svg") {
                try {
                  processBuffer = decompressSvgz(processBuffer);
                  processBuffer = sanitizeSvg(processBuffer);
                } catch (err) {
                  if (isSvgClientError(err)) {
                    return reply.status(400).send({
                      error: err instanceof Error ? err.message : "Invalid SVG",
                      ...svgClientErrorFields(err),
                    });
                  }
                  const oom = asDecoderOutOfMemory(err);
                  if (oom instanceof DecoderOutOfMemoryError) {
                    const unavailable = engineUnavailable(oom);
                    reportEngineUnavailable(unavailable, firstToolId ?? "pipeline", request.log);
                    const body: Record<string, string> = { error: unavailable.message };
                    if (unavailable.details) body.details = unavailable.details;
                    if (unavailable.code) body.code = unavailable.code;
                    return reply.status(unavailable.statusCode).send(body);
                  }
                  throw err;
                }
                try {
                  const firstConfig = getToolConfig(firstToolId ?? "");
                  // Later steps would hand the kept SVG to sharp in-process, so
                  // only a single-step pipeline may skip the deadline render.
                  if (!(firstConfig?.keepSvgVector && pipelineStepCount(pipelineRaw) === 1)) {
                    processBuffer = await rasterizeSvgInput(processBuffer, {
                      density: firstConfig?.svgDensity,
                      signal: ingressSignal,
                    });
                    filename = replaceExtWithPng(filename);
                  }
                } catch (err) {
                  if (!(err instanceof InputValidationError)) throw err;
                  reportEngineUnavailable(err, firstToolId ?? "pipeline", request.log);
                  const body: Record<string, string> = { error: err.message };
                  if (err.details) body.details = err.details;
                  if (err.code) body.code = err.code;
                  return reply.status(err.statusCode).send(body);
                }
              } else {
                try {
                  processBuffer = await autoOrient(processBuffer, request.log, {
                    outputFormat: firstStepOutputFormat(pipelineRaw, filename),
                  });
                } catch (rawErr) {
                  if (isToolInputError(rawErr)) {
                    const code = toolInputErrorCode(rawErr);
                    return reply.status(400).send({ error: rawErr.message, ...(code && { code }) });
                  }
                  const err = asDecoderOutOfMemory(rawErr);
                  if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                    const unavailable = engineUnavailable(err);
                    reportEngineUnavailable(unavailable, firstToolId ?? "pipeline", request.log);
                    const body: Record<string, string> = { error: unavailable.message };
                    if (unavailable.details) body.details = unavailable.details;
                    if (unavailable.code) body.code = unavailable.code;
                    return reply.status(unavailable.statusCode).send(body);
                  }
                  throw rawErr;
                }
              }
            } else {
              // Non-image input: validate/decode via the tool's modality handler.
              try {
                const firstConfig = getToolConfig(firstToolId ?? "");
                const prepared = await inputHandlerForInput(
                  inputModality,
                  firstConfig?.inputKinds,
                ).prepare(processBuffer, filename, {
                  scratchDir,
                  lenient: firstConfig?.skipStructuralValidation,
                  log: request.log,
                });
                processBuffer = prepared.buffer;
                filename = prepared.filename;
              } catch (err) {
                if (err instanceof InputValidationError) {
                  reportEngineUnavailable(err, firstToolId ?? "pipeline", request.log);
                  // Step 1 rejects its input before the pipeline is enqueued, so
                  // name the step and tool here the way route-level step errors
                  // and later-step failures do (#4344).
                  const stepLabel = firstToolId ? `Step 1 (${firstToolId})` : "Step 1";
                  const body: Record<string, string> = {
                    error: `${stepLabel}: ${err.message}`,
                  };
                  if (err.details) body.details = err.details;
                  if (err.code) body.code = err.code;
                  return reply.status(err.statusCode).send(body);
                }
                throw err;
              }
            }
          }

          // Parse and validate the pipeline definition
          if (!pipelineRaw) {
            return reply.status(400).send({ error: "No pipeline definition provided" });
          }

          let pipeline: z.infer<typeof pipelineDefinitionSchema>;
          try {
            const parsed = JSON.parse(pipelineRaw);
            const result = pipelineDefinitionSchema.safeParse(parsed);
            if (!result.success) {
              return reply.status(400).send({
                error: "Invalid pipeline definition",
                details: formatZodErrors(result.error.issues),
              });
            }
            pipeline = result.data;
          } catch {
            return reply.status(400).send({ error: "Pipeline must be valid JSON" });
          }

          // Validate all tool IDs and settings; collect parsed steps
          const parsedSteps: ParsedStep[] = [];
          const resolvedSteps = resolvePipelineSteps(pipeline.steps);

          for (let i = 0; i < pipeline.steps.length; i++) {
            const step = pipeline.steps[i];

            const resolvedToolId = resolvedSteps[i].resolvedToolId;

            const toolConfig = getToolConfig(resolvedToolId);
            if (!toolConfig) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): Tool not found or not available`,
              });
            }
            if (!(await hasEffectiveToolAccess(authUser, resolvedToolId))) {
              return reply.status(403).send({
                error: `Step ${i + 1} (${step.toolId}): You don't have permission to use this tool`,
              });
            }

            if (PASSWORD_TOOLS.has(step.toolId)) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): This tool cannot be used in pipelines because it requires a password`,
              });
            }

            const modalityError = pipelineStepModalityError(resolvedSteps, i);
            if (modalityError) {
              return reply.status(400).send({ error: modalityError });
            }

            const nonFinite = nonFiniteSettingsDetails(step.settings);
            if (nonFinite) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): Invalid settings`,
                details: nonFinite,
              });
            }

            const settingsResult = toolConfig.settingsSchema.safeParse(step.settings);
            if (!settingsResult.success) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): Invalid settings`,
                details: settingsResult.error.issues.map(
                  (iss: { path: (string | number)[]; message: string }) => ({
                    path: iss.path.join("."),
                    message: iss.message,
                  }),
                ),
              });
            }

            // Settings are validated above, before any feature state is read, so
            // an unavailable feature never masks malformed step input. The OCR
            // check reads the remote worker's runtime, so the probe comes first.
            if (safeIsRemoteAiConfigured()) {
              await safeRefreshRemoteAiCapabilities();
            }
            const ocrResolution = resolveOcrIngressSettings(resolvedToolId, settingsResult.data, {
              requestedSettings: step.settings,
            });
            if (!ocrResolution.ok) {
              const bundle = FEATURE_BUNDLES.ocr;
              return reply.status(ocrIngressStatus(ocrResolution.code)).send({
                error: `Step ${i + 1} (${step.toolId}): Feature "${bundle?.name}" is ${
                  ocrResolution.code === "FEATURE_INCOMPATIBLE" ? "incompatible" : "not installed"
                }`,
                code: ocrResolution.code,
                feature: "ocr",
                featureName: bundle?.name ?? resolvedToolId,
                requestedQuality: ocrResolution.requestedQuality,
                compatibilityReason: ocrResolution.reason,
                ...(ocrResolution.guidance && { guidance: ocrResolution.guidance }),
              });
            }

            const missingBundleId = getFirstMissingBundleForTool(resolvedToolId);
            if (missingBundleId) {
              const bundle = FEATURE_BUNDLES[missingBundleId];
              return reply.status(409).send({
                error: `Step ${i + 1} (${step.toolId}): Feature "${bundle?.name}" is not installed`,
                code: "FEATURE_NOT_INSTALLED",
                feature: missingBundleId,
                featureName: bundle?.name ?? resolvedToolId,
                ...featureGateErrorFields(missingBundleId),
              });
            }

            if (env.MAX_PIPELINE_STEP_PIXELS > 0) {
              const s = ocrResolution.settings as Record<string, unknown>;
              const w = Number(s.width) || 0;
              const h = Number(s.height) || 0;
              if (w > 0 && h > 0 && w * h > env.MAX_PIPELINE_STEP_PIXELS) {
                return reply.status(400).send({
                  error: `Step ${i + 1} (${step.toolId}): Output dimensions ${w}x${h} exceed per-step pixel limit`,
                });
              }
            }

            parsedSteps.push({
              toolId: step.toolId,
              resolvedToolId,
              parsedSettings: ocrResolution.settings,
              pool: resolveToolPool(resolvedToolId),
            });
          }

          // ── Enqueue as a BullMQ flow ────────────────────────────────

          const jobId = randomUUID();
          const userId = authUser.id;

          const breach = await findJobConcurrencyBreach(userId);
          if (breach) {
            return reply.status(429).send({ error: JOB_CONCURRENCY_ERROR, ...breach });
          }

          const originalSize = firstToolId === "ocr-pdf" ? file.size : processBuffer?.length;
          if (originalSize === undefined) throw new Error("Pipeline input size is unavailable");

          // Upload decoded file to object storage
          const uploadKey = `uploads/${jobId}/${filename}`;
          if (firstToolId === "ocr-pdf") {
            try {
              await assertOcrPdfPageSelection(
                file.path,
                ocrPdfPagesSetting(parsedSteps[0]?.parsedSettings),
                {
                  maxPages: env.MAX_OCR_PDF_PAGES,
                  signal: ingressSignal,
                  log: request.log,
                },
              );
              await storeValidatedOcrPdf(file, uploadKey, {
                maxBytes: resolveOcrEncodedInputLimit(env.MAX_UPLOAD_SIZE_MB),
                signal: ingressSignal,
                log: request.log,
              });
              uncommittedUploadKey = uploadKey;
            } catch (err) {
              if (err instanceof InputValidationError) {
                reportEngineUnavailable(err, firstToolId ?? "pipeline", request.log);
                const body: Record<string, string> = { error: err.message };
                if (err.details) body.details = err.details;
                if (err.code) body.code = err.code;
                return reply.status(err.statusCode).send(body);
              }
              if (isToolInputError(err)) {
                const code = toolInputErrorCode(err);
                return reply.status(400).send({ error: err.message, ...(code && { code }) });
              }
              if (ocrUploadErrorStatus(err) === 413) {
                const failure = multipartFailure(err);
                return reply.status(failure.status).send(failure.body);
              }
              throw err;
            } finally {
              await rm(file.path, { force: true }).catch(() => {});
            }
          } else {
            if (!processBuffer) throw new Error("Pipeline input buffer is unavailable");
            await putObject(uploadKey, processBuffer);
            uncommittedUploadKey = uploadKey;
          }

          // Derive the pipeline's pool from the first step's modality so the
          // finalize job and parent row land on the correct queue.
          const firstModality =
            TOOLS.find((t) => t.id === parsedSteps[0].resolvedToolId)?.modality ?? "image";
          const pipelinePool: Pool = MODALITY_POOL[firstModality];

          if (clientJobId) {
            // Pre-insert the client-facing alias row with the flow pointer
            // and owner (#771). The progress persist layer would otherwise
            // create it lazily with neither, leaving requestCancel unable to
            // resolve the alias to the flow and the cancel route unable to
            // authorize the run's own starter. Insert-first also closes the
            // window where a cancel lands before the flow rows exist: the
            // pointer is durable from the first moment the id is known. On a
            // reused id the pointer follows the newest flow, so a cancel
            // resolves the live run instead of the finished one, but ONLY
            // for the row's own user (setWhere): re-pointing a row someone
            // else owns would transfer it and strip their cancel
            // authorization. A foreign or pre-#771 ownerless row is left
            // alone, the old lazy-create semantics, with no 409 so the
            // response cannot become an id-existence oracle.
            const isRepoint = sql`${schema.jobs.settings}->>'pipelineFlowId' is distinct from ${jobId}`;
            const aliasRes = await db
              .insert(schema.jobs)
              .values({
                id: clientJobId,
                userId,
                pool: pipelinePool,
                type: "single",
                status: "queued",
                inputRefs: [],
                settings: { pipelineFlowId: jobId },
              })
              .onConflictDoUpdate({
                target: schema.jobs.id,
                // Only alias rows are re-pointable (#887): a colliding
                // batch alias, older batch parent or tool artifact the same
                // user owns must keep its own cancel metadata (a batch's
                // clientJobId names its alias row, so that collision is
                // reachable).
                // Reset terminal columns when the flow pointer changes (#2650,
                // mirroring upsertToolJobAlias in #886) so a reused channel
                // accepts nonterminal progress, cancel, and finalize writes.
                set: {
                  settings: { pipelineFlowId: jobId },
                  pool: pipelinePool,
                  createdAt: sql`CASE WHEN ${isRepoint} THEN now() ELSE ${schema.jobs.createdAt} END`,
                  status: sql`CASE WHEN ${isRepoint} THEN 'queued' ELSE ${schema.jobs.status} END`,
                  completedAt: sql`CASE WHEN ${isRepoint} THEN NULL ELSE ${schema.jobs.completedAt} END`,
                  error: sql`CASE WHEN ${isRepoint} THEN NULL ELSE ${schema.jobs.error} END`,
                  progress: sql`CASE WHEN ${isRepoint} THEN NULL ELSE ${schema.jobs.progress} END`,
                },
                setWhere: and(eq(schema.jobs.type, "single"), eq(schema.jobs.userId, userId)),
              });
            if (((aliasRes as { rowCount?: number | null })?.rowCount ?? 0) === 0) {
              // The claim was skipped (foreign owner or non-alias
              // collision). Fall back to the server flow id so this run
              // never publishes or persists on a channel it does not own
              // (#895); its starter cannot cancel through clientJobId, so
              // log the refusal instead of leaving a silent 404 later.
              request.log.warn(
                { clientJobId, pipelineFlowId: jobId },
                "pipeline alias claim skipped; progress and cancel fell back to the flow id",
              );
              clientJobId = null;
            }
          }

          if (clientJobId) {
            await clearBatchCanceled(clientJobId).catch((err) => {
              request.log.warn(
                { err, clientJobId, pipelineFlowId: jobId },
                "failed to clear batch cancel flag for pipeline alias",
              );
            });
            await clearTerminalReplayKey(clientJobId).catch((err) => {
              request.log.warn(
                { err, clientJobId, pipelineFlowId: jobId },
                "failed to clear terminal replay key for pipeline alias",
              );
            });
            // Report initial progress. Awaited: this write settles the
            // client-facing row the SSE replays, which is the evidence a
            // degraded client's fresh connection relies on (#766). Dropped
            // fire-and-forget, a failed write would fabricate "the server
            // never confirmed the job" for a flow that is queued and fine.
            await updateSingleFileProgress({
              jobId: clientJobId,
              phase: "processing",
              percent: 0,
              stage: "Preparing pipeline...",
            });
          }

          // Build the nested FlowJob tree
          const { tree, stepJobIds } = buildPipelineFlowTree({
            jobId,
            userId,
            username: authUser.username,
            requestIp: request.ip,
            requestId: request.id,
            parsedSteps,
            uploadKey,
            filename,
            pipelinePool,
            clientJobId: clientJobId ?? jobId,
            analyticsDistinctId: analyticsDistinctId(request),
          });

          // Insert all durable rows before adding the flow. enqueueToolJob
          // inserts row-then-add; for flows we insert ALL rows first, then
          // one flow.add.
          for (let i = 0; i < parsedSteps.length; i++) {
            await db.insert(schema.jobs).values({
              id: stepJobIds[i],
              userId,
              toolId: parsedSteps[i].resolvedToolId,
              pool: parsedSteps[i].pool,
              type: "pipeline-step",
              status: "queued",
              inputRefs: i === 0 ? [uploadKey] : [],
              settings: toStorableJson(parsedSteps[i].parsedSettings as Record<string, unknown>),
            });
          }

          await db.insert(schema.jobs).values({
            id: jobId,
            userId,
            toolId: "pipeline",
            pool: pipelinePool,
            type: "pipeline",
            status: "queued",
            inputRefs: [uploadKey],
            // Cancel metadata (#771): requestCancel keys the cooperative
            // flag by clientJobId (the id the steps carry) and publishes
            // stepCount step ids for the active abort.
            settings: { stepCount: parsedSteps.length, clientJobId: clientJobId ?? jobId },
          });

          // Inject OTel trace context into every node of the flow tree
          injectTraceContextIntoFlow(tree);

          // Add the flow to BullMQ. add() can reject after Redis stored the
          // flow (a connection lost mid-reply); deleting the upload then
          // would starve the queued steps of their input (#4715), so ask
          // Redis first, the way the batch route does (#4714).
          try {
            await getFlowProducer().add(tree);
          } catch (err) {
            const stored = await flowParentStored(pipelinePool, jobId);
            if (stored !== true) {
              if (stored === null) {
                // Can't tell. Leave the upload to the storage TTL sweep,
                // which keeps it while a job that owns it is in flight.
                request.log.warn(
                  { err, jobId },
                  "pipeline enqueue failed and Redis could not confirm whether the flow was stored; leaving the upload to the TTL sweep",
                );
                uncommittedUploadKey = undefined;
              }
              throw markUpstreamError(err);
            }
            request.log.warn(
              { err, jobId },
              "pipeline enqueue reported a failure but Redis stored the flow; continuing",
            );
          }
          uncommittedUploadKey = undefined;

          // Wait for the finalize job (pipelines block to completion). When the
          // finalize settled the row with a status-bearing fault (a 503 storage
          // failure during output copy), answer from the row like tool-factory
          // does (#3479); any other rejection (Redis down, a crashed finalize)
          // reaches the error handler, which masks it, logs it and reports it
          // (#2179).
          let result: ToolJobResult | null;
          try {
            result = await waitForJob(pipelinePool, jobId, 10 * 60_000);
          } catch (err) {
            const failure = await db
              .select({ error: schema.jobs.error })
              .from(schema.jobs)
              .where(eq(schema.jobs.id, jobId))
              .then((rows) => rows[0]?.error ?? null)
              .catch((readErr) => {
                request.log.warn({ err: readErr, jobId }, "failed pipeline job row read failed");
                void reportError(markUpstreamError(readErr), {
                  source: "http",
                  route: request.routeOptions?.url,
                  method: request.method,
                  toolId: "pipeline",
                  jobId,
                });
                return null;
              });
            if (typeof failure?.httpStatus === "number" && failure.httpStatus >= 500) {
              request.log.error(
                { err, toolId: "pipeline", jobId, code: failure.code },
                "pipeline finalize failed on a server fault",
              );
              const body: Record<string, unknown> = { error: failure.message };
              if (failure.details !== undefined) body.details = failure.details;
              if (failure.code) body.code = failure.code;
              return reply.status(failure.httpStatus).send(body);
            }
            throw markQueueEventsJobFailure(err);
          }

          if (!result) {
            // The flow keeps running and the finalize's terminal single
            // frame carries the full result; the client rides the SSE to
            // it instead of being told the run failed (#766).
            return reply.status(202).send(buildAsyncAcceptedPayload(clientJobId ?? jobId));
          }

          // Check for step failure reported by the finalize handler. A
          // canceled run keeps the same 422 shape plus the structural
          // marker the web client settles on (#771), mirroring batch.ts.
          if (result.resultPayload?.error) {
            // A step that failed on a server fault the worker recorded a
            // status for (an engine that broke between upload and the worker)
            // answers with that status, code and hint, as the single-file
            // tool route does (#1742). Anything else stays the client's 422
            // (#2179).
            const { httpStatus, code, details } = result.resultPayload as {
              httpStatus?: number;
              code?: string;
              details?: string;
            };
            const serverFault =
              typeof httpStatus === "number" && httpStatus >= 500 && httpStatus < 600;
            if (serverFault) {
              request.log.error(
                { toolId: "pipeline", jobId, code },
                "pipeline step failed on a server fault",
              );
            }
            return reply.status(serverFault ? httpStatus : 422).send({
              error: result.resultPayload.error as string,
              ...(serverFault && code ? { code } : {}),
              ...(serverFault && details ? { details } : {}),
              completedSteps: result.resultPayload.steps,
              ...(result.resultPayload.canceled === true ? { canceled: true } : {}),
            });
          }

          return reply.send({
            jobId,
            downloadUrl: `/api/v1/download/${jobId}/${encodeURIComponent(result.filename)}`,
            previewUrl: result.previewRef
              ? `/api/v1/download/${jobId}/${result.previewRef.split("/").pop()}`
              : undefined,
            originalSize,
            processedSize: result.processedSize,
            stepsCompleted: result.resultPayload?.stepsCompleted ?? parsedSteps.length,
            steps: result.resultPayload?.steps ?? [],
          });
        } finally {
          if (uncommittedUploadKey) {
            const key = uncommittedUploadKey;
            await deleteObject(key).catch((cleanupErr) => {
              request.log.warn({ err: cleanupErr, key }, "pipeline ingress cleanup failed");
            });
          }
        }
      });
    },
  );

  /**
   * POST /api/v1/pipeline/save
   *
   * Save a named pipeline definition for later reuse.
   */
  app.post(
    "/api/v1/pipeline/save",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = await requirePipelineAccess(request, reply);
      if (!user) return reply;

      const body = request.body as unknown;
      const result = savePipelineSchema.safeParse(body);

      if (!result.success) {
        return reply.status(400).send({
          error: "Invalid pipeline definition",
          details: result.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const { name, description, steps } = result.data;

      if (!isStorableJson({ name, description, steps })) {
        return reply.status(400).send({
          error: "A pipeline can't contain NUL characters or unpaired surrogates",
          code: "VALIDATION_ERROR",
        });
      }

      // Validate every step against the registry, tool access, and settings.
      const stepError = await validateSavedPipelineSteps(user, steps);
      if (stepError) return reply.status(stepError.status).send(stepError.body);

      const id = randomUUID();

      await db.insert(schema.pipelines).values({
        id,
        userId: user.id,
        name,
        description: description ?? null,
        steps,
      });

      return reply.status(201).send({
        id,
        name,
        description: description ?? null,
        steps,
        createdAt: new Date().toISOString(),
      });
    },
  );

  /**
   * GET /api/v1/pipeline/list
   *
   * List all saved pipelines.
   */
  // Reads rely on the global RATE_LIMIT_PER_MIN limiter. A route limit here
  // would replace it and ignore the operator setting (#5418).
  app.get("/api/v1/pipeline/list", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requirePipelineAccess(request, reply);
    if (!user) return reply;

    // Admins see all pipelines; regular users see their own + legacy (no owner)
    const allRows = await db.select().from(schema.pipelines);
    const rows = (await hasEffectivePermission(user, "pipelines:all"))
      ? allRows
      : allRows.filter((row) => !row.userId || row.userId === user.id);

    const pipelines = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      steps: row.steps,
      createdAt: row.createdAt.toISOString(),
    }));

    return reply.send({ pipelines });
  });

  /**
   * GET /api/v1/pipeline/:id
   *
   * Read one saved pipeline definition by its ID.
   */
  app.get(
    "/api/v1/pipeline/:id",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requirePipelineAccess(request, reply);
      if (!user) return reply;

      const { id } = request.params;

      const [existing] = await db
        .select()
        .from(schema.pipelines)
        .where(eq(schema.pipelines.id, id));

      if (!existing) {
        return reply.status(404).send({ error: "Pipeline not found" });
      }

      // Same visibility as /list: the owner, an admin, or a legacy pipeline
      // without an owner.
      if (
        existing.userId &&
        existing.userId !== user.id &&
        !(await hasEffectivePermission(user, "pipelines:all"))
      ) {
        return reply.status(403).send({ error: "Not authorized to view this pipeline" });
      }

      return reply.send({
        id: existing.id,
        name: existing.name,
        description: existing.description,
        steps: existing.steps,
        createdAt: existing.createdAt.toISOString(),
      });
    },
  );

  /**
   * PUT /api/v1/pipeline/:id
   *
   * Replace a saved pipeline's name, description and steps. Uses the same
   * schema and step validation as save, so an edited definition is never
   * looser than a freshly saved one.
   */
  app.put(
    "/api/v1/pipeline/:id",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requirePipelineAccess(request, reply);
      if (!user) return reply;

      const { id } = request.params;

      const [existing] = await db
        .select()
        .from(schema.pipelines)
        .where(eq(schema.pipelines.id, id));

      if (!existing) {
        return reply.status(404).send({ error: "Pipeline not found" });
      }

      if (
        existing.userId &&
        existing.userId !== user.id &&
        !(await hasEffectivePermission(user, "pipelines:all"))
      ) {
        return reply.status(403).send({ error: "Not authorized to update this pipeline" });
      }

      const result = savePipelineSchema.safeParse(request.body as unknown);

      if (!result.success) {
        return reply.status(400).send({
          error: "Invalid pipeline definition",
          details: result.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const { name, description, steps } = result.data;

      if (!isStorableJson({ name, description, steps })) {
        return reply.status(400).send({
          error: "A pipeline can't contain NUL characters or unpaired surrogates",
          code: "VALIDATION_ERROR",
        });
      }

      const stepError = await validateSavedPipelineSteps(user, steps);
      if (stepError) return reply.status(stepError.status).send(stepError.body);

      await db
        .update(schema.pipelines)
        .set({ name, description: description ?? null, steps })
        .where(eq(schema.pipelines.id, id));

      return reply.send({
        id,
        name,
        description: description ?? null,
        steps,
        createdAt: existing.createdAt.toISOString(),
      });
    },
  );

  /**
   * DELETE /api/v1/pipeline/:id
   *
   * Delete a saved pipeline by its ID.
   */
  app.delete(
    "/api/v1/pipeline/:id",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requirePipelineAccess(request, reply);
      if (!user) return reply;

      const { id } = request.params;

      const [existing] = await db
        .select()
        .from(schema.pipelines)
        .where(eq(schema.pipelines.id, id));

      if (!existing) {
        return reply.status(404).send({ error: "Pipeline not found" });
      }

      // Only the owner (or admin) can delete; legacy pipelines (no owner) can be deleted by anyone
      if (
        existing.userId &&
        existing.userId !== user.id &&
        !(await hasEffectivePermission(user, "pipelines:all"))
      ) {
        return reply.status(403).send({ error: "Not authorized to delete this pipeline" });
      }

      await db.delete(schema.pipelines).where(eq(schema.pipelines.id, id));

      return reply.send({ ok: true });
    },
  );

  /**
   * GET /api/v1/pipeline/tools
   *
   * Returns the IDs of tools that can be used as pipeline steps plus the
   * shared metadata for the ones that have it. Only tools registered via
   * createToolRoute() support pipeline execution; `toolIds` stays the full
   * list so existing clients keep working.
   */
  app.get("/api/v1/pipeline/tools", async (_request: FastifyRequest, reply: FastifyReply) => {
    const toolIds = getRegisteredToolIds();
    const registered = new Set(toolIds);
    const tools = TOOLS.filter((tool) => registered.has(tool.id)).map((tool) => ({
      id: tool.id,
      name: tool.name,
      modality: tool.modality,
      acceptedInputs: tool.acceptedInputs,
    }));
    return reply.send({ toolIds, tools });
  });

  /**
   * POST /api/v1/pipeline/batch
   *
   * Accepts multipart with multiple files + a "pipeline" JSON field.
   * Each file is processed through the full pipeline via a per-file
   * FlowProducer chain. All chains are children of a single
   * batch-finalize parent. Returns a ZIP containing all results.
   */
  app.post(
    "/api/v1/pipeline/batch",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const authUser = requireAuth(request, reply);
      if (!authUser) return reply;

      return withRouteScratch("pipeline-batch", async (scratchDir) => {
        const ingressSignal = clientDisconnectSignal(reply);
        const uncommittedOcrKeys = new Set<string>();
        let stagedBatch: {
          parentId: string;
          totalFiles: number;
          childIds: string[];
          preFailures: Array<{ filename: string; error: string }>;
        } | null = null;
        try {
          // ── Parse multipart ──────────────────────────────────────────────
          const files: SpooledMultipartFile[] = [];
          let pipelineRaw: string | null = null;
          let clientJobId: string | null = null;
          let clientJobIdRaw: string | null = null;
          let filePartIndex = 0;
          let totalStagedBytes = 0;

          try {
            // The pipeline field is allowed after its files. Until its first step
            // is known, provisionally enforce OCR's per-file and aggregate caps so
            // a pipeline-last request cannot consume unbounded scratch storage.
            // Large non-OCR callers can put the pipeline field first.
            const parts = request.parts();
            for await (const part of parts) {
              if (part.type === "file") {
                const knownFirstToolId = firstPipelineToolId(pipelineRaw);
                const knownOcrLimits =
                  knownFirstToolId === undefined ||
                  knownFirstToolId === "ocr" ||
                  knownFirstToolId === "ocr-pdf"
                    ? resolveOcrUploadLimits(env.MAX_UPLOAD_SIZE_MB)
                    : undefined;
                const configuredMaxBytes = configuredUploadLimit(env.MAX_UPLOAD_SIZE_MB);
                const fileMaxBytes =
                  configuredMaxBytes !== undefined && knownOcrLimits !== undefined
                    ? Math.min(configuredMaxBytes, knownOcrLimits.fileBytes)
                    : (configuredMaxBytes ?? knownOcrLimits?.fileBytes);
                const remainingAggregate =
                  knownOcrLimits !== undefined
                    ? Math.max(0, knownOcrLimits.aggregateBytes - totalStagedBytes)
                    : undefined;
                const partMaxBytes =
                  fileMaxBytes !== undefined && remainingAggregate !== undefined
                    ? Math.min(fileMaxBytes, remainingAggregate)
                    : (fileMaxBytes ?? remainingAggregate);
                let file: SpooledMultipartFile;
                try {
                  file = await spoolMultipartFile(part, scratchDir, filePartIndex, {
                    maxBytes: partMaxBytes,
                    signal: ingressSignal,
                  });
                } catch (spoolErr) {
                  if (
                    knownOcrLimits !== undefined &&
                    remainingAggregate !== undefined &&
                    (fileMaxBytes === undefined || remainingAggregate < fileMaxBytes) &&
                    (spoolErr as { statusCode?: unknown })?.statusCode === 413 &&
                    (spoolErr as { limitBytes?: unknown })?.limitBytes === remainingAggregate
                  ) {
                    throw new InputValidationError(
                      `OCR pipeline input exceeds the ${formatLimit(knownOcrLimits.aggregateBytes)} aggregate safety limit`,
                      413,
                    );
                  }
                  throw spoolErr;
                }
                totalStagedBytes += file.size;
                if (
                  knownOcrLimits !== undefined &&
                  totalStagedBytes > knownOcrLimits.aggregateBytes
                ) {
                  throw new InputValidationError(
                    `OCR pipeline input exceeds the ${formatLimit(knownOcrLimits.aggregateBytes)} aggregate safety limit`,
                    413,
                  );
                }
                // Empty parts keep their slot: the client maps results back
                // onto its own file list by index, so dropping one here
                // would label a converted file with a different file's name
                // (issue #2684, mirroring #645). They fail in place in the
                // loop below.
                files.push(file);
                filePartIndex++;
              } else if (part.fieldname === "pipeline") {
                pipelineRaw = part.value as string;
              } else if (part.fieldname === "clientJobId") {
                clientJobIdRaw = part.value as string;
              }
            }
          } catch (err) {
            if (err instanceof InputValidationError) {
              return reply.status(err.statusCode).send({ error: err.message });
            }
            const statusCode = ocrUploadErrorStatus(err);
            if (statusCode === 413) {
              const failure = multipartFailure(err);
              return reply.status(failure.status).send(failure.body);
            }
            return reply.status(statusCode).send({
              error: ocrUploadErrorMessage(statusCode),
              details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
            });
          }

          const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
          if (clientJobIdField === null) {
            return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
          }
          clientJobId = clientJobIdField ?? null;

          if (files.length === 0) {
            return reply.status(400).send({ error: "No files provided" });
          }

          // Enforce batch size limit
          if (env.MAX_BATCH_SIZE > 0 && files.length > env.MAX_BATCH_SIZE) {
            return reply.status(400).send({
              error: `Too many files. Maximum batch size is ${env.MAX_BATCH_SIZE}`,
            });
          }

          // ── Parse and validate pipeline definition ───────────────────────
          if (!pipelineRaw) {
            return reply.status(400).send({ error: "No pipeline definition provided" });
          }

          let pipeline: z.infer<typeof pipelineDefinitionSchema>;
          try {
            const parsed = JSON.parse(pipelineRaw);
            const result = pipelineDefinitionSchema.safeParse(parsed);
            if (!result.success) {
              return reply.status(400).send({
                error: "Invalid pipeline definition",
                details: formatZodErrors(result.error.issues),
              });
            }
            pipeline = result.data;
          } catch {
            return reply.status(400).send({ error: "Pipeline must be valid JSON" });
          }

          // Validate all tool IDs and settings
          const parsedSteps: ParsedStep[] = [];
          const resolvedSteps = resolvePipelineSteps(pipeline.steps);

          for (let i = 0; i < pipeline.steps.length; i++) {
            const step = pipeline.steps[i];

            const resolvedToolId = resolvedSteps[i].resolvedToolId;

            const toolConfig = getToolConfig(resolvedToolId);
            if (!toolConfig) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): Tool not found or not available`,
              });
            }
            if (!(await hasEffectiveToolAccess(authUser, resolvedToolId))) {
              return reply.status(403).send({
                error: `Step ${i + 1} (${step.toolId}): You don't have permission to use this tool`,
              });
            }

            if (PASSWORD_TOOLS.has(step.toolId)) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): This tool cannot be used in pipelines because it requires a password`,
              });
            }

            const modalityError = pipelineStepModalityError(resolvedSteps, i);
            if (modalityError) {
              return reply.status(400).send({ error: modalityError });
            }

            const nonFinite = nonFiniteSettingsDetails(step.settings);
            if (nonFinite) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): Invalid settings`,
                details: nonFinite,
              });
            }

            const settingsResult = toolConfig.settingsSchema.safeParse(step.settings);
            if (!settingsResult.success) {
              return reply.status(400).send({
                error: `Step ${i + 1} (${step.toolId}): Invalid settings`,
                details: settingsResult.error.issues.map(
                  (iss: { path: (string | number)[]; message: string }) => ({
                    path: iss.path.join("."),
                    message: iss.message,
                  }),
                ),
              });
            }

            // Keep the validation order identical to single-file pipelines.
            if (safeIsRemoteAiConfigured()) {
              await safeRefreshRemoteAiCapabilities();
            }
            const ocrResolution = resolveOcrIngressSettings(resolvedToolId, settingsResult.data, {
              requestedSettings: step.settings,
            });
            if (!ocrResolution.ok) {
              const bundle = FEATURE_BUNDLES.ocr;
              return reply.status(ocrIngressStatus(ocrResolution.code)).send({
                error: `Step ${i + 1} (${step.toolId}): Feature "${bundle?.name}" is ${
                  ocrResolution.code === "FEATURE_INCOMPATIBLE" ? "incompatible" : "not installed"
                }`,
                code: ocrResolution.code,
                feature: "ocr",
                featureName: bundle?.name ?? resolvedToolId,
                requestedQuality: ocrResolution.requestedQuality,
                compatibilityReason: ocrResolution.reason,
                ...(ocrResolution.guidance && { guidance: ocrResolution.guidance }),
              });
            }

            const missingBundleId = getFirstMissingBundleForTool(resolvedToolId);
            if (missingBundleId) {
              const bundle = FEATURE_BUNDLES[missingBundleId];
              return reply.status(409).send({
                error: `Step ${i + 1} (${step.toolId}): Feature "${bundle?.name}" is not installed`,
                code: "FEATURE_NOT_INSTALLED",
                feature: missingBundleId,
                featureName: bundle?.name ?? resolvedToolId,
                ...featureGateErrorFields(missingBundleId),
              });
            }

            if (env.MAX_PIPELINE_STEP_PIXELS > 0) {
              const s = ocrResolution.settings as Record<string, unknown>;
              const w = Number(s.width) || 0;
              const h = Number(s.height) || 0;
              if (w > 0 && h > 0 && w * h > env.MAX_PIPELINE_STEP_PIXELS) {
                return reply.status(400).send({
                  error: `Step ${i + 1} (${step.toolId}): Output dimensions ${w}x${h} exceed per-step pixel limit`,
                });
              }
            }

            parsedSteps.push({
              toolId: step.toolId,
              resolvedToolId,
              parsedSettings: ocrResolution.settings,
              pool: resolveToolPool(resolvedToolId),
            });
          }

          if (
            parsedSteps[0]?.resolvedToolId === "ocr" ||
            parsedSteps[0]?.resolvedToolId === "ocr-pdf"
          ) {
            const violation = findOcrEncodedInputViolation(
              files.map((file) => file.size),
              env.MAX_UPLOAD_SIZE_MB,
            );
            if (violation) {
              return reply.status(413).send({
                error: `OCR pipeline input exceeds the ${formatLimit(violation.limitBytes)} ${violation.scope} safety limit`,
              });
            }
          }

          // ── Prepare files and build flow ─────────────────────────────────
          // Server-generated for the same reason as the tool batch route: the
          // parent id names the ZIP and per-file outputs the public download
          // route serves by id alone. A clientJobId only gets an alias row.
          const parentId = randomUUID();
          const progressJobId = clientJobId ?? parentId;
          const userId = authUser.id;

          const breach = await findBatchConcurrencyBreach(userId, clientJobId);
          if (breach) {
            return reply.status(429).send({ error: JOB_CONCURRENCY_ERROR, ...breach });
          }

          // Insert batch-finalize row BEFORE updateJobProgress to avoid
          // a duplicate-key race with the progress persist layer.
          await db.insert(schema.jobs).values({
            id: parentId,
            userId,
            toolId: "pipeline-batch",
            pool: "system",
            type: "batch",
            status: "queued",
            inputRefs: [],
            // stepCount from the first write (#771): a cancel landing while
            // files are still validating resolves through this row.
            settings: { flowChildCount: 0, stepCount: parsedSteps.length },
          });
          if (clientJobId) {
            // The owner resending the same batch (a browser retrying a POST
            // whose response it gave up on) attaches to the run already
            // going: a 409 would fail a batch that finishes fine, while 202
            // sends the client to the SSE and its durable result (#4139,
            // as the tool batch route does for #2015). Another user's id
            // stays a conflict (#1689).
            const claim = await claimBatchAlias({
              clientJobId,
              batchJobId: parentId,
              userId,
              toolId: "pipeline-batch",
            });
            if (claim !== "claimed") {
              await db.delete(schema.jobs).where(eq(schema.jobs.id, parentId));
              if (claim === "attach") {
                return reply.status(202).send(buildAsyncAcceptedPayload(clientJobId));
              }
              return reply.status(409).send({ error: "Job ID already in use", code: "CONFLICT" });
            }
          }
          const preFailures: Array<{
            originalIndex: number;
            filename: string;
            error: string;
            statusCode?: number;
            code?: string;
            details?: string;
          }> = [];
          stagedBatch = { parentId, totalFiles: files.length, childIds: [], preFailures };

          // Emit initial batch progress
          updateJobProgress({
            jobId: parentId,
            status: "processing",
            totalFiles: files.length,
            completedFiles: 0,
            failedFiles: 0,
            errors: [],
          });

          // Validate, decode, and upload each file; build per-file pipeline chains
          const perFileChildren: FlowJob[] = [];
          // Flow index -> original upload index, consumed by batch-finalize so
          // fileResults keeps index alignment across pre-failures.
          const fileIndexMap: number[] = [];
          let flowChildIndex = 0;

          // The first step's modality drives input validation for every file, so
          // audio, video, and document pipelines are not rejected by the image
          // validator.
          const batchModality =
            TOOLS.find((t) => t.id === parsedSteps[0]?.resolvedToolId)?.modality ?? "image";
          const batchPipelinePool: Pool = MODALITY_POOL[batchModality];
          const pathBackedOcrPdf = parsedSteps[0]?.resolvedToolId === "ocr-pdf";
          for (let fi = 0; fi < files.length; fi++) {
            const file = files[fi];
            let processFilename = file.filename;
            const perFileJobId = `${parentId}-f${flowChildIndex}`;
            let uploadKey = `uploads/${perFileJobId}-s0/${processFilename}`;
            let perFileTree: FlowJob | undefined;

            // Reported against the slot it arrived in, so every later result
            // stays paired with the file it came from.
            if (file.size === 0) {
              preFailures.push({
                originalIndex: fi,
                filename: file.filename,
                error: "File is empty",
              });
              await rm(file.path, { force: true }).catch(() => {});
              continue;
            }

            // Insert step + finalize rows before writing the object so a child
            // or step id collision never overwrites or deletes an existing
            // job's upload (#1724).
            const insertFileRows = async (finalUploadKey: string, finalFilename: string) => {
              const built = buildPipelineFlowTree({
                jobId: perFileJobId,
                userId,
                parsedSteps,
                uploadKey: finalUploadKey,
                filename: finalFilename,
                pipelinePool: batchPipelinePool,
                parentId,
                totalFiles: files.length,
                analyticsDistinctId: analyticsDistinctId(request),
              });
              perFileTree = built.tree;

              for (let si = 0; si < parsedSteps.length; si++) {
                await db.insert(schema.jobs).values({
                  id: built.stepJobIds[si],
                  userId,
                  toolId: parsedSteps[si].resolvedToolId,
                  pool: parsedSteps[si].pool,
                  type: "pipeline-step",
                  status: "queued",
                  inputRefs: si === 0 ? [finalUploadKey] : [],
                  settings: toStorableJson(
                    parsedSteps[si].parsedSettings as Record<string, unknown>,
                  ),
                });
                stagedBatch?.childIds.push(built.stepJobIds[si]);
              }

              await db.insert(schema.jobs).values({
                id: perFileJobId,
                userId,
                toolId: "pipeline",
                pool: batchPipelinePool,
                type: "pipeline-finalize",
                status: "queued",
                inputRefs: [finalUploadKey],
                settings: {},
              });
              stagedBatch?.childIds.push(perFileJobId);
            };

            if (pathBackedOcrPdf) {
              try {
                await assertOcrPdfPageSelection(
                  file.path,
                  ocrPdfPagesSetting(parsedSteps[0]?.parsedSettings),
                  {
                    maxPages: env.MAX_OCR_PDF_PAGES,
                    signal: ingressSignal,
                    log: request.log,
                  },
                );
                await storeValidatedOcrPdf(file, uploadKey, {
                  maxBytes: resolveOcrEncodedInputLimit(env.MAX_UPLOAD_SIZE_MB),
                  signal: ingressSignal,
                  log: request.log,
                  beforeStore: async () => {
                    await insertFileRows(uploadKey, processFilename);
                  },
                });
                uncommittedOcrKeys.add(uploadKey);
              } catch (err) {
                if (err instanceof InputValidationError) {
                  reportEngineUnavailable(
                    err,
                    parsedSteps[0]?.resolvedToolId ?? "pipeline",
                    request.log,
                  );
                  preFailures.push({
                    originalIndex: fi,
                    filename: file.filename,
                    error: err.message,
                    ...preFailureFaultFields(err),
                  });
                  continue;
                }
                if (isToolInputError(err)) {
                  const code = toolInputErrorCode(err);
                  preFailures.push({
                    originalIndex: fi,
                    filename: file.filename,
                    error: err.message,
                    statusCode: 400,
                    ...(code && { code }),
                  });
                  continue;
                }
                throw err;
              } finally {
                await rm(file.path, { force: true }).catch(() => {});
              }
            } else {
              let processBuffer: Buffer;
              try {
                processBuffer = await readFile(file.path).catch((err: unknown) => {
                  throw asDecoderOutOfMemory(err);
                });
              } finally {
                await rm(file.path, { force: true }).catch(() => {});
              }
              if (batchModality === "image" && parsedSteps[0]?.resolvedToolId === "ocr") {
                try {
                  const prepared = await prepareOcrIngressImage(
                    processBuffer,
                    processFilename,
                    scratchDir,
                    { maxPixels: env.MAX_OCR_INPUT_PIXELS },
                  );
                  processBuffer = prepared.buffer;
                  processFilename = prepared.filename;
                } catch (err) {
                  if (err instanceof InputValidationError) {
                    reportEngineUnavailable(
                      err,
                      parsedSteps[0]?.resolvedToolId ?? "pipeline",
                      request.log,
                    );
                    preFailures.push({
                      originalIndex: fi,
                      filename: file.filename,
                      error: err.message,
                      ...preFailureFaultFields(err),
                    });
                    continue;
                  }
                  throw err;
                }
              } else if (batchModality === "image") {
                let fileValidation: Awaited<ReturnType<typeof validateImageBuffer>>;
                try {
                  fileValidation = await validateImageBuffer(processBuffer, processFilename);
                } catch (rawErr) {
                  const err = asDecoderOutOfMemory(rawErr);
                  if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                    const unavailable = engineUnavailable(err);
                    reportEngineUnavailable(
                      unavailable,
                      parsedSteps[0]?.resolvedToolId ?? "pipeline",
                      request.log,
                    );
                    preFailures.push({
                      originalIndex: fi,
                      filename: file.filename,
                      error: unavailable.message,
                      ...preFailureFaultFields(unavailable),
                    });
                    continue;
                  }
                  throw rawErr;
                }
                if (!fileValidation.valid) {
                  preFailures.push({
                    originalIndex: fi,
                    filename: file.filename,
                    error: `Invalid image: ${fileValidation.reason}`,
                  });
                  continue;
                }

                if (fileValidation.format === "heif") {
                  try {
                    processBuffer = await decodeHeic(processBuffer);
                    const ext = processFilename.match(/\.[^.]+$/)?.[0];
                    if (ext) processFilename = `${processFilename.slice(0, -ext.length)}.png`;
                  } catch (rawErr) {
                    const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
                    if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                      const unavailable = engineUnavailable(err);
                      reportEngineUnavailable(
                        unavailable,
                        parsedSteps[0]?.resolvedToolId ?? "pipeline",
                        request.log,
                      );
                      preFailures.push({
                        originalIndex: fi,
                        filename: file.filename,
                        error: unavailable.message,
                        ...preFailureFaultFields(unavailable),
                      });
                      continue;
                    }
                    preFailures.push({
                      originalIndex: fi,
                      filename: file.filename,
                      error: "Failed to decode HEIC file",
                    });
                    continue;
                  }
                }

                let fallbackFormat: string | undefined;
                if (needsCliDecode(fileValidation.format)) {
                  try {
                    const fileExt =
                      extname(processFilename).toLowerCase().replace(/^\./, "") || undefined;
                    processBuffer = await decodeToSharpCompat(
                      processBuffer,
                      fileValidation.format,
                      fileExt,
                    );
                    const ext = processFilename.match(/\.[^.]+$/)?.[0];
                    if (ext) processFilename = `${processFilename.slice(0, -ext.length)}.png`;
                  } catch (rawDecodeErr) {
                    const decodeErr = normalizeOperationalWriteError(
                      asDecoderOutOfMemory(rawDecodeErr),
                    );
                    if (
                      decodeErr instanceof DecoderOutOfMemoryError ||
                      (hasServerErrorStatus(decodeErr) && !isDecoderUnavailable(decodeErr))
                    ) {
                      const unavailable = engineUnavailable(decodeErr);
                      reportEngineUnavailable(
                        unavailable,
                        parsedSteps[0]?.resolvedToolId ?? "pipeline",
                        request.log,
                      );
                      preFailures.push({
                        originalIndex: fi,
                        filename: file.filename,
                        error: unavailable.message,
                        ...preFailureFaultFields(unavailable),
                      });
                      continue;
                    }
                    try {
                      const meta = await sharp(processBuffer).metadata();
                      fallbackFormat = meta.format;
                      if (fallbackFormat !== "svg") {
                        await sharp(processBuffer).resize(1).raw().toBuffer();
                      }
                      noteDecoderFallback(decodeErr, fileValidation.format, request.log);
                    } catch (rawProbeErr) {
                      const probeErr = asDecoderOutOfMemory(rawProbeErr);
                      if (probeErr instanceof DecoderOutOfMemoryError) {
                        const unavailable = engineUnavailable(probeErr);
                        reportEngineUnavailable(
                          unavailable,
                          parsedSteps[0]?.resolvedToolId ?? "pipeline",
                          request.log,
                        );
                        preFailures.push({
                          originalIndex: fi,
                          filename: file.filename,
                          error: unavailable.message,
                          ...preFailureFaultFields(unavailable),
                        });
                        continue;
                      }
                      if (isDecoderUnavailable(decodeErr) || hasServerErrorStatus(decodeErr)) {
                        const unavailable = engineUnavailable(decodeErr);
                        reportEngineUnavailable(
                          unavailable,
                          parsedSteps[0]?.resolvedToolId ?? "pipeline",
                          request.log,
                        );
                        preFailures.push({
                          originalIndex: fi,
                          filename: file.filename,
                          error: unavailable.message,
                          ...preFailureFaultFields(unavailable),
                        });
                        continue;
                      }
                      // Fall through: tool might handle it
                    }
                  }
                }

                if (fileValidation.format === "svg" || fallbackFormat === "svg") {
                  try {
                    processBuffer = decompressSvgz(processBuffer);
                    processBuffer = sanitizeSvg(processBuffer);
                  } catch (err) {
                    if (isSvgClientError(err)) {
                      preFailures.push({
                        originalIndex: fi,
                        filename: file.filename,
                        error: err instanceof Error ? err.message : "Invalid SVG",
                        ...svgClientErrorFields(err),
                      });
                      continue;
                    }
                    const oom = asDecoderOutOfMemory(err);
                    if (oom instanceof DecoderOutOfMemoryError) {
                      const unavailable = engineUnavailable(oom);
                      reportEngineUnavailable(
                        unavailable,
                        parsedSteps[0]?.resolvedToolId ?? "pipeline",
                        request.log,
                      );
                      preFailures.push({
                        originalIndex: fi,
                        filename: file.filename,
                        error: unavailable.message,
                        ...preFailureFaultFields(unavailable),
                      });
                      continue;
                    }
                    throw err;
                  }
                  const firstStepToolId = parsedSteps[0]?.resolvedToolId;
                  try {
                    const firstConfig = getToolConfig(firstStepToolId ?? "");
                    if (!(firstConfig?.keepSvgVector && parsedSteps.length === 1)) {
                      processBuffer = await rasterizeSvgInput(processBuffer, {
                        density: firstConfig?.svgDensity,
                        signal: ingressSignal,
                      });
                      processFilename = replaceExtWithPng(processFilename);
                    }
                  } catch (err) {
                    if (!(err instanceof InputValidationError)) throw err;
                    reportEngineUnavailable(err, firstStepToolId ?? "pipeline", request.log);
                    preFailures.push({
                      originalIndex: fi,
                      filename: file.filename,
                      error: err.message,
                      ...preFailureFaultFields(err),
                    });
                    continue;
                  }
                } else {
                  try {
                    processBuffer = await autoOrient(processBuffer, request.log, {
                      outputFormat: orientOutputFormat(
                        parsedSteps[0]?.resolvedToolId,
                        () => pipeline.steps[0]?.settings ?? {},
                        processFilename,
                      ),
                    });
                  } catch (rawErr) {
                    if (isToolInputError(rawErr)) {
                      const code = toolInputErrorCode(rawErr);
                      preFailures.push({
                        originalIndex: fi,
                        filename: file.filename,
                        error: rawErr.message,
                        statusCode: 400,
                        ...(code && { code }),
                      });
                      continue;
                    }
                    const err = asDecoderOutOfMemory(rawErr);
                    if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                      const unavailable = engineUnavailable(err);
                      reportEngineUnavailable(
                        unavailable,
                        parsedSteps[0]?.resolvedToolId ?? "pipeline",
                        request.log,
                      );
                      preFailures.push({
                        originalIndex: fi,
                        filename: file.filename,
                        error: unavailable.message,
                        ...preFailureFaultFields(unavailable),
                      });
                      continue;
                    }
                    throw rawErr;
                  }
                }
              } else {
                try {
                  const firstConfig = getToolConfig(parsedSteps[0]?.resolvedToolId ?? "");
                  const prepared = await inputHandlerForInput(
                    batchModality,
                    firstConfig?.inputKinds,
                  ).prepare(processBuffer, processFilename, {
                    scratchDir,
                    lenient: firstConfig?.skipStructuralValidation,
                    log: request.log,
                  });
                  processBuffer = prepared.buffer;
                  processFilename = prepared.filename;
                } catch (err) {
                  if (err instanceof InputValidationError) {
                    reportEngineUnavailable(
                      err,
                      parsedSteps[0]?.resolvedToolId ?? "pipeline",
                      request.log,
                    );
                    preFailures.push({
                      originalIndex: fi,
                      filename: file.filename,
                      error: err.message,
                      ...preFailureFaultFields(err),
                    });
                    continue;
                  }
                  throw err;
                }
              }

              uploadKey = `uploads/${perFileJobId}-s0/${processFilename}`;
              await insertFileRows(uploadKey, processFilename);
              uncommittedOcrKeys.add(uploadKey);
              await putObject(uploadKey, processBuffer);
            }

            if (!perFileTree) throw new Error("Pipeline flow tree was not built");
            perFileChildren.push(perFileTree);
            fileIndexMap.push(fi);
            flowChildIndex++;
          }

          // Record pre-failures in batch progress
          for (const pf of preFailures) {
            await recordChildOutcome(parentId, files.length, pf.filename, pf.error);
          }

          if (perFileChildren.length === 0) {
            // All files failed validation. There is no flow to run, so no
            // finalize will ever publish a terminal frame; publish it here
            // (awaited and guarded, like the finalize's own writes) so a
            // client that lost this response settles from SSE (#750). When
            // they all failed on the same missing engine, that is the
            // batch's failure: its status, code, and hint lead (#1432).
            const shared = sharedServerFault(preFailures);
            const errors = preFailures.map((f) => ({
              filename: f.filename,
              error: f.error,
              ...(f.code && { code: f.code }),
            }));
            await failBatchJob({
              jobId: parentId,
              totalFiles: files.length,
              completedFiles: files.length,
              failedFiles: files.length,
              // A blank-name entry is the run's own error to an SSE client
              // (the worker finalize's #1161 convention), so one that lost
              // this reply still sees the fault and its hint.
              errors: shared
                ? [
                    ...errors,
                    {
                      filename: "",
                      error: shared.details ? `${shared.error}: ${shared.details}` : shared.error,
                    },
                  ]
                : errors,
              message: shared?.error ?? "All files failed processing",
              ...(shared && { code: shared.code }),
              ...(shared?.details && { details: shared.details }),
            })
              .then((applied) => {
                if (!applied) {
                  request.log.warn(
                    { jobId: parentId },
                    "all-prefail pipeline batch progress row was missing or already terminal; no terminal frame announced",
                  );
                }
              })
              .catch((err) => {
                request.log.error({ err, jobId: parentId }, "all-prefail terminal write failed");
              });
            return reply.status(shared?.statusCode ?? 422).send({
              error: shared?.error ?? "All files failed processing",
              ...(shared && { code: shared.code }),
              ...(shared?.details && { details: shared.details }),
              errors,
            });
          }

          // Build batch-finalize parent
          const batchTree: FlowJob = {
            name: "batch-finalize",
            queueName: queueName("system"),
            data: {
              kind: "batch-finalize",
              jobId: parentId,
              toolId: "pipeline-batch",
              userId,
              username: authUser.username,
              requestIp: request.ip,
              requestId: request.id,
              pool: "system" as Pool,
              totalFiles: files.length,
              inputRefs: [],
              filename: "",
              settings: {
                flowChildCount: perFileChildren.length,
                fileIndexMap,
                // Every file's fault, for the finalize's all-failed verdict and
                // its per-upload fileErrors (#1627, #5737).
                preFailureFaults: preFailures.map(
                  ({ originalIndex, filename, error, statusCode, code, details }): BatchFault => ({
                    originalIndex,
                    filename,
                    error,
                    ...(statusCode !== undefined && { statusCode }),
                    ...(code && { code }),
                    ...(details && { details }),
                  }),
                ),
              },
              analyticsDistinctId: analyticsDistinctId(request),
            } satisfies ToolJobData,
            opts: { jobId: parentId, attempts: 1 },
            children: perFileChildren,
          };

          // Update the parent row with the final flow child count
          await db
            .update(schema.jobs)
            .set({
              settings: {
                flowChildCount: perFileChildren.length,
                fileIndexMap,
                stepCount: parsedSteps.length,
              },
            })
            .where(eq(schema.jobs.id, parentId));

          // Inject OTel trace context into every node of the batch flow tree
          injectTraceContextIntoFlow(batchTree);

          // Same lost-reply check as the single-file path above (#4715).
          try {
            await getFlowProducer().add(batchTree);
          } catch (err) {
            const stored = await flowParentStored("system", parentId);
            if (stored !== true) {
              if (stored === null) {
                // Can't tell. Leave the rows to job reconciliation, which
                // settles them within a minute if BullMQ has no such job, and
                // the uploads to the storage TTL sweep, which keeps them while
                // a job that owns them is in flight.
                request.log.warn(
                  { err, jobId: parentId },
                  "pipeline batch enqueue failed and Redis could not confirm whether the flow was stored; leaving cleanup to reconciliation",
                );
                uncommittedOcrKeys.clear();
                stagedBatch = null;
              }
              throw markUpstreamError(err);
            }
            request.log.warn(
              { err, jobId: parentId },
              "pipeline batch enqueue reported a failure but Redis stored the flow; continuing",
            );
          }
          uncommittedOcrKeys.clear();
          stagedBatch = null;

          // ── Wait for completion and stream the stored ZIP ────────────────
          let batchResult: ToolJobResult | null;
          try {
            batchResult = await waitForJob("system", parentId, 30 * 60_000);
          } catch (err) {
            // As in batch.ts: a failed finalize settles the parent row with
            // its reason, which the sync client must see instead of the
            // masked rejection (#2180).
            const failure = await settledFailureResponse(parentId, request.log, "pipeline-batch");
            if (!failure) throw markQueueEventsJobFailure(err);
            return reply.status(failure.status).send(failure.body);
          }

          if (!batchResult) {
            // The flow keeps running; the finalize persists the ZIP and
            // publishes the terminal frame carrying its download URL, and
            // the pipeline hook speaks the async contract since #766.
            return reply.status(202).send(buildAsyncAcceptedPayload(progressJobId));
          }

          const payload = batchResult.resultPayload as
            | {
                manifest?: Array<{
                  index: number;
                  filename: string;
                  outputRef?: string;
                  error?: string;
                  code?: string;
                }>;
                canceled?: boolean;
                fault?: { statusCode: number; code: string; error: string; details?: string };
                zip?: {
                  key: string;
                  filename: string;
                  size: number;
                  fileResults: Record<string, string>;
                  fileNotes?: Record<string, unknown>;
                };
              }
            | undefined;

          const zip = payload?.zip;
          if (!zip) {
            // Every file failed (or a full cancel kept anything from
            // finishing); the finalize already published the terminal frame.
            // Mirror it on the HTTP contract: a canceled batch is not a
            // processing failure, and the structural marker is what the web
            // client settles on instead of string-matching (#771, mirroring
            // batch.ts).
            const manifestFailures = (payload?.manifest ?? []).filter((m) => !m.outputRef);
            const errors = [
              ...preFailures.map((f) => ({
                filename: f.filename,
                error: f.error,
                ...(f.code && { code: f.code }),
              })),
              ...manifestFailures.map((f) => ({
                filename: f.filename,
                error: f.error ?? "Failed",
                ...(f.code && { code: f.code }),
              })),
            ];
            // As in batch.ts: one engine fault behind every file answers with
            // its status, code and hint, and one shared reason names the
            // failure instead of the generic summary (#1627).
            const fault = payload?.canceled ? undefined : payload?.fault;
            if (fault) {
              return reply.status(fault.statusCode).send({
                error: fault.error,
                code: fault.code,
                ...(fault.details && { details: fault.details }),
                errors,
              });
            }
            return reply.status(422).send({
              error: payload?.canceled
                ? "Batch canceled"
                : (sharedFailureReason(errors) ?? "All files failed processing"),
              errors,
              ...(payload?.canceled ? { canceled: true } : {}),
            });
          }

          // ── Stream the ZIP the finalize persisted ────────────────────────
          reply.hijack();
          reply.raw.writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${zip.filename}"`,
            "Content-Length": String(zip.size),
            "X-Job-Id": progressJobId,
            "X-File-Results": encodeURIComponent(JSON.stringify(zip.fileResults)),
            // Per-file notes from each file's steps (a missed compress target,
            // a Deep Enhance that didn't run), keyed like X-File-Results (#1374).
            "X-File-Notes": encodeURIComponent(
              JSON.stringify(
                compactFileNotes(
                  (zip.fileNotes ?? {}) as Record<string, BatchFileNotes>,
                  zip.fileResults,
                ),
              ),
            ),
            ...getSecurityHeaders(),
          });

          // The 200 headers are already out, so nothing here can change the
          // status. Destroy the socket rather than end() it: a clean end
          // would hand the client a short body it may mistake for success.
          try {
            const stream = await getObjectStream(zip.key);
            stream.on("error", (err: Error) => {
              request.log.error({ err, jobId: parentId }, "Pipeline batch ZIP stream error");
              reply.raw.destroy(err);
            });
            // pipe() only unpipes when the destination dies; the source stays
            // open and leaks its descriptor on every mid-download disconnect.
            const closeSource = () => {
              stream.destroy();
            };
            reply.raw.on("close", closeSource);
            reply.raw.on("error", closeSource);
            stream.pipe(reply.raw);
            // A client that gave up while the pipeline batch was still
            // finalizing closed the response before this branch ran. Its
            // 'close' fired with no listener, and pipe() to an
            // already-destroyed response leaves the source open until garbage
            // collection, which Node 25 treats as fatal. Destroy it here so
            // the descriptor is released now.
            if (reply.raw.destroyed) closeSource();
          } catch (err) {
            request.log.error({ err, jobId: parentId }, "Failed to open stored pipeline batch ZIP");
            reply.raw.destroy(err instanceof Error ? err : new Error(String(err)));
          }
        } catch (err) {
          const conflict = isUniqueViolation(err);
          if (stagedBatch) {
            const { parentId, totalFiles, childIds, preFailures } = stagedBatch;
            const statusCode =
              typeof (err as { statusCode?: unknown })?.statusCode === "number"
                ? (err as { statusCode: number }).statusCode
                : 500;
            const safe = isSafeMessageError(err) && err.statusCode !== undefined;
            const message = conflict
              ? "Job ID already in use"
              : statusCode >= 500 && !safe
                ? "Internal server error"
                : friendlyError(err instanceof Error ? err.message : String(err));
            try {
              if (childIds.length > 0) {
                await db.delete(schema.jobs).where(inArray(schema.jobs.id, childIds));
              }
              const applied = await failBatchJob({
                jobId: parentId,
                totalFiles,
                completedFiles: totalFiles,
                failedFiles: totalFiles,
                errors: [
                  ...preFailures.map(({ filename, error }) => ({ filename, error })),
                  { filename: "", error: message },
                ],
                message,
                ...(conflict ? { code: "CONFLICT" } : safe && err.code ? { code: err.code } : {}),
              });
              if (!applied) {
                request.log.warn(
                  { jobId: parentId },
                  "faulted pipeline batch progress row was missing or already terminal; no terminal frame announced",
                );
              }
              if (conflict) {
                return reply.status(409).send({ error: message, code: "CONFLICT" });
              }
            } catch (settleErr) {
              request.log.error(
                { err: settleErr, jobId: parentId },
                "failed to settle a pipeline batch whose ingress died",
              );
            }
          }
          throw err;
        } finally {
          await Promise.all(
            [...uncommittedOcrKeys].map((key) =>
              deleteObject(key).catch((cleanupErr) => {
                request.log.warn({ err: cleanupErr, key }, "pipeline batch ingress cleanup failed");
              }),
            ),
          );
        }
      });
    },
  );

  app.log.info("Pipeline routes registered");
}
