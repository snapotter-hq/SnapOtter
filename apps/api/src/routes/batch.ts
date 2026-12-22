/**
 * Batch processing route.
 *
 * POST /api/v1/tools/:section/:toolId/batch
 *
 * Accepts multipart with multiple files + settings JSON.
 * Each file is enqueued as a batch-child BullMQ job; a batch-finalize
 * parent assembles the manifest once all children complete.
 * Returns a ZIP file containing all processed images.
 */

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { extname } from "node:path";
import {
  FEATURE_BUNDLES,
  hasServerErrorStatus,
  isSafeMessageError,
  isToolInputError,
  TOOLS,
  toolInputErrorCode,
  toolSection,
} from "@snapotter/shared";
import type { FlowJob } from "bullmq";
import { eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { claimBatchAlias } from "../jobs/batch-alias.js";
import { recordChildOutcome } from "../jobs/batch-progress.js";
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
import { type BatchFileError, compactFileErrors } from "../lib/batch-file-errors.js";
import { type BatchFileNotes, compactFileNotes } from "../lib/batch-file-notes.js";
import { clientDisconnectSignal } from "../lib/client-disconnect-signal.js";
import { getSecurityHeaders } from "../lib/csp.js";
import {
  type BatchFault,
  preFailureFaultFields,
  reportEngineUnavailable,
  sharedServerFault,
} from "../lib/engine-unavailable.js";
import { markQueueEventsJobFailure, markUpstreamError } from "../lib/error-report.js";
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
  DecoderOutOfMemoryError,
  decodeToSharpCompat,
  isDecoderUnavailable,
  needsCliDecode,
  noteDecoderFallback,
} from "../lib/format-decoders.js";
import { decodeHeic } from "../lib/heic-converter.js";
import { findBatchConcurrencyBreach, JOB_CONCURRENCY_ERROR } from "../lib/job-concurrency.js";
import { formatLimit, multipartFailure } from "../lib/multipart-parts.js";
import { findNonFiniteNumber } from "../lib/non-finite.js";
import {
  deleteObject,
  getObjectStream,
  normalizeOperationalWriteError,
  putObject,
  workspaceHeadroomBytes,
} from "../lib/object-storage.js";
import { ocrIngressStatus, resolveOcrIngressSettings } from "../lib/ocr-capability.js";
import { prepareOcrIngressImage } from "../lib/ocr-image-input.js";
import {
  ocrUploadErrorMessage,
  ocrUploadErrorStatus,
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
import { resolveCanonicalToolId, resolveToolPool } from "../lib/pool.js";
import { rateLimitMax } from "../lib/rate-limit-max.js";
import { safeIsRemoteAiConfigured, safeRefreshRemoteAiCapabilities } from "../lib/remote-ai.js";
import { withRouteScratch } from "../lib/route-scratch.js";
import { settledFailureResponse } from "../lib/settled-failure.js";
import { toStorableJson } from "../lib/storable-json.js";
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
import { requireToolAccess } from "../permissions.js";
import { buildAsyncAcceptedPayload } from "./async-response.js";
import { failBatchJob, updateJobProgress } from "./progress.js";
import { getToolConfig, orientOutputFormat } from "./tool-factory.js";

const formatMb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** Recursively inject OTel trace context into every node of a FlowJob tree. */
function injectTraceContextIntoFlow(node: FlowJob): void {
  injectTraceContext(node.data as ToolJobData);
  if (node.children) {
    for (const child of node.children) {
      injectTraceContextIntoFlow(child);
    }
  }
}

// fs.readFile refuses a single read over 2 GiB (ERR_FS_FILE_TOO_LARGE), and
// MAX_UPLOAD_SIZE_MB=0 lets a video that large through (Sentry NODE-AV). A
// bigger spooled file is read as a stream instead, the way the single-file
// route's getObjectBuffer reads it, since Buffer itself has no 2 GiB cap.
const READ_FILE_MAX_BYTES = 2 ** 31 - 1;

async function readSpooledFile(file: SpooledMultipartFile): Promise<Buffer> {
  if (file.size <= READ_FILE_MAX_BYTES) return readFile(file.path);
  const chunks: Buffer[] = [];
  for await (const chunk of createReadStream(file.path)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export async function registerBatchRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/v1/tools/:section/:toolId/batch",
    {
      config: {
        rateLimit: { max: rateLimitMax(env.BATCH_RATE_LIMIT_PER_MIN), timeWindow: "1 minute" },
      },
    },
    async (
      request: FastifyRequest<{ Params: { section: string; toolId: string } }>,
      reply: FastifyReply,
    ) => {
      const { section, toolId } = request.params;
      const canonicalId = resolveCanonicalToolId(toolId);
      const tool = TOOLS.find((t) => t.id === canonicalId);
      if (!tool || toolSection(tool) !== section) {
        return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
      }
      const authUser = await requireToolAccess(request, reply, toolId);
      if (!authUser) return reply;

      // Batch processing (especially with AI) can take tens of minutes.
      // Disable the Node.js HTTP socket timeout so the connection is not
      // dropped while images are still being processed.
      request.raw.socket?.setTimeout?.(0);

      // Look up the tool config from the registry
      const toolConfig = getToolConfig(toolId);
      if (!toolConfig) {
        return reply.status(404).send({ error: `Tool "${toolId}" not found` });
      }

      // Refuse an upload the workspace cannot hold before buffering it. The
      // whole body is buffered below, so without this a batch that could
      // never fit was accepted in full and then failed at its first store,
      // and every request after it failed the same way until the TTL sweep
      // freed the space (#1161). Passing the size lets expired results be
      // swept before the refusal (#5926). Absent Content-Length (chunked
      // upload) leaves it to the per-write check.
      const contentLength = Number(request.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > 0) {
        const headroom = await workspaceHeadroomBytes(contentLength);
        if (headroom !== null && contentLength > headroom) {
          return reply.status(503).send({
            error: "This batch does not fit in the remaining workspace storage",
            code: "workspace-cap",
            details:
              `The upload is ${formatMb(contentLength)} but only ${formatMb(headroom)} of the ` +
              `${env.MAX_WORKSPACE_SIZE_GB} GB workspace (MAX_WORKSPACE_SIZE_GB) is free. Send fewer ` +
              "files at a time, or raise the limit; " +
              (env.FILE_MAX_AGE_HOURS > 0
                ? `stored results expire after ${env.FILE_MAX_AGE_HOURS} hours (FILE_MAX_AGE_HOURS)`
                : "stored results never expire while FILE_MAX_AGE_HOURS is 0"),
          });
        }
      }

      return withRouteScratch("batch", async (scratchDir) => {
        const ingressSignal = clientDisconnectSignal(reply);
        // Every key stored for this batch until the flow is enqueued. An
        // ingress failure after some files were stored (the workspace cap
        // tripping on a later file) must not leave them behind: they are
        // unreachable, and until the TTL sweep they kept the workspace full
        // so every following request failed the same way (#1161).
        const uncommittedKeys = new Set<string>();
        // The rows this request inserted, until the flow owns them. Set once
        // the parent row exists, cleared once the flow is enqueued; an
        // ingress failure in between settles them (see the catch below).
        let stagedBatch: {
          parentId: string;
          totalFiles: number;
          childIds: string[];
          preFailures: Array<{ filename: string; error: string }>;
        } | null = null;
        try {
          // Parse multipart: spool all files to scratch and collect the settings field
          const files: SpooledMultipartFile[] = [];
          let settingsRaw: string | null = null;
          let settingsSentAsFile = false;
          let clientJobId: string | null = null;
          let clientJobIdRaw: string | null = null;
          const ocrUploadLimits =
            toolId === "ocr" || toolId === "ocr-pdf"
              ? resolveOcrUploadLimits(env.MAX_UPLOAD_SIZE_MB)
              : undefined;
          const fileMaxBytes =
            ocrUploadLimits?.fileBytes ?? configuredUploadLimit(env.MAX_UPLOAD_SIZE_MB);
          let totalEncodedBytes = 0;
          let filePartIndex = 0;

          try {
            const parts = request.parts(
              ocrUploadLimits === undefined
                ? undefined
                : { limits: { fileSize: ocrUploadLimits.fileBytes } },
            );
            for await (const part of parts) {
              if (part.type === "file") {
                // A file part named "settings" is the settings JSON sent the
                // wrong way. Skip it instead of spooling it as a batch input,
                // then report the field-specific error after the loop.
                if (part.fieldname === "settings") {
                  settingsSentAsFile = true;
                  continue;
                }
                const remainingAggregate =
                  ocrUploadLimits !== undefined
                    ? Math.max(0, ocrUploadLimits.aggregateBytes - totalEncodedBytes)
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
                    ocrUploadLimits !== undefined &&
                    remainingAggregate !== undefined &&
                    (fileMaxBytes === undefined || remainingAggregate < fileMaxBytes) &&
                    (spoolErr as { statusCode?: unknown })?.statusCode === 413 &&
                    (spoolErr as { limitBytes?: unknown })?.limitBytes === remainingAggregate
                  ) {
                    throw new InputValidationError(
                      `OCR batch input exceeds the ${formatLimit(ocrUploadLimits.aggregateBytes)} aggregate safety limit`,
                      413,
                    );
                  }
                  throw spoolErr;
                }
                totalEncodedBytes += file.size;
                if (
                  ocrUploadLimits !== undefined &&
                  totalEncodedBytes > ocrUploadLimits.aggregateBytes
                ) {
                  throw new InputValidationError(
                    `OCR batch input exceeds the ${formatLimit(ocrUploadLimits.aggregateBytes)} aggregate safety limit`,
                    413,
                  );
                }
                // Empty parts keep their slot: the client maps results back
                // onto its own file list by index, so dropping one here
                // would label a converted file with a different file's name
                // (issue #645). They fail in place in the loop below.
                files.push(file);
                filePartIndex++;
              } else if (part.fieldname === "settings") {
                settingsRaw = part.value as string;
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

          if (settingsSentAsFile) {
            return reply.status(400).send({
              error: "The settings field must be a form value, not a file upload",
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

          // Parse and validate settings
          let parsed: unknown;
          try {
            parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
          } catch {
            return reply.status(400).send({ error: "Settings must be valid JSON" });
          }
          const nonFinitePath = findNonFiniteNumber(parsed);
          if (nonFinitePath !== null) {
            return reply.status(400).send({
              error: "Invalid settings",
              details: `${nonFinitePath}: Number must be finite`,
            });
          }

          let settingsList: unknown[] = [];
          let requestedSettingsList: unknown[] = [];

          if (Array.isArray(parsed)) {
            if (parsed.length !== files.length) {
              return reply
                .status(400)
                .send({ error: "Array of settings must match number of files" });
            }
            for (const p of parsed) {
              const result = toolConfig.settingsSchema.safeParse(p);
              if (!result.success) {
                return reply.status(400).send({
                  error: "Invalid settings in array",
                  details: formatZodErrors(result.error.issues),
                });
              }
              requestedSettingsList.push(p);
              settingsList.push(result.data);
            }
          } else {
            const result = toolConfig.settingsSchema.safeParse(parsed);
            if (!result.success) {
              return reply.status(400).send({
                error: "Invalid settings",
                details: formatZodErrors(result.error.issues),
              });
            }
            requestedSettingsList = files.map(() => parsed);
            settingsList = files.map(() => result.data);
          }

          // Settings errors take precedence over feature availability. This keeps
          // unavailable installations from masking invalid client input. The OCR
          // check reads the remote worker's runtime, so the probe comes first.
          if (safeIsRemoteAiConfigured()) {
            await safeRefreshRemoteAiCapabilities();
          }
          const resolvedSettingsList: unknown[] = [];
          for (let i = 0; i < settingsList.length; i++) {
            const ocrResolution = resolveOcrIngressSettings(toolId, settingsList[i], {
              requestedSettings: requestedSettingsList[i],
            });
            if (!ocrResolution.ok) {
              const bundle = FEATURE_BUNDLES.ocr;
              return reply.status(ocrIngressStatus(ocrResolution.code)).send({
                error:
                  ocrResolution.code === "FEATURE_INCOMPATIBLE"
                    ? "Feature incompatible"
                    : "Feature not installed",
                code: ocrResolution.code,
                feature: "ocr",
                featureName: bundle?.name ?? toolId,
                estimatedSize: bundle?.estimatedSize ?? "unknown",
                requestedQuality: ocrResolution.requestedQuality,
                compatibilityReason: ocrResolution.reason,
                ...(ocrResolution.guidance && { guidance: ocrResolution.guidance }),
              });
            }
            resolvedSettingsList.push(ocrResolution.settings);
          }

          const missingBundleId = getFirstMissingBundleForTool(toolId);
          if (missingBundleId) {
            const bundle = FEATURE_BUNDLES[missingBundleId];
            return reply.status(409).send({
              error: "Feature not installed",
              code: "FEATURE_NOT_INSTALLED",
              feature: missingBundleId,
              featureName: bundle?.name ?? toolId,
              estimatedSize: bundle?.estimatedSize ?? "unknown",
              ...featureGateErrorFields(missingBundleId),
            });
          }

          // ── Create job ID and initial progress ────────────────────────
          // The parent id names the ZIP and every child output, which the
          // public download route serves by id alone, so it is always ours.
          // A clientJobId only gets an alias row that SSE and cancel follow.
          const parentId = randomUUID();
          const progressJobId = clientJobId ?? parentId;
          const userId = authUser.id;
          const pool: Pool = resolveToolPool(toolId);

          const breach = await findBatchConcurrencyBreach(userId, clientJobId);
          if (breach) {
            return reply.status(429).send({ error: JOB_CONCURRENCY_ERROR, ...breach });
          }

          // Insert the parent row BEFORE updateJobProgress, because the
          // progress persist layer does a check-then-insert that races
          // with our explicit insert below.
          await db.insert(schema.jobs).values({
            id: parentId,
            userId,
            toolId,
            pool: "system",
            type: "batch",
            status: "queued",
            inputRefs: [],
            settings: { flowChildCount: 0 },
          });
          if (clientJobId) {
            // The owner resending the same batch (a browser retrying a POST
            // whose response it gave up on) attaches to the batch already
            // running. The XHR reports whichever answer arrives, so a 409
            // here would fail a batch that finishes fine; 202 sends the
            // client to the SSE, whose terminal frame carries the durable
            // result (#2015). Another user's id stays a conflict (#1687).
            const claim = await claimBatchAlias({
              clientJobId,
              batchJobId: parentId,
              userId,
              toolId,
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

          updateJobProgress({
            jobId: parentId,
            status: "processing",
            totalFiles: files.length,
            completedFiles: 0,
            failedFiles: 0,
            errors: [],
          });

          // ── Validate, decode, and upload each file ────────────────────
          const flowChildren: FlowJob[] = [];
          // Flow index -> original upload index, consumed by batch-finalize so
          // fileResults keeps #645's index alignment across pre-failures.
          const fileIndexMap: number[] = [];
          let flowChildIndex = 0;

          // Resolve the tool's modality so non-image files (audio/video/document)
          // validate through their own handler instead of the image validator.
          const modality = tool.modality;
          for (let i = 0; i < files.length; i++) {
            const file = files[i];
            let processFilename = file.filename;
            const childId = `${parentId}-f${flowChildIndex}`;
            let key = `uploads/${childId}/${processFilename}`;

            // Reported against the slot it arrived in, so every later result
            // stays paired with the file it came from.
            if (file.size === 0) {
              preFailures.push({
                originalIndex: i,
                filename: file.filename,
                error: "File is empty",
              });
              await rm(file.path, { force: true }).catch(() => {});
              continue;
            }

            // Insert the child row before writing the object so a child-id
            // collision never overwrites or deletes an existing job's upload (#1724).
            const insertChildRow = async (inputKey: string) => {
              await db.insert(schema.jobs).values({
                id: childId,
                userId,
                toolId,
                pool,
                type: "batch-child",
                status: "queued",
                inputRefs: [inputKey],
                settings: toStorableJson(resolvedSettingsList[i] as Record<string, unknown>),
              });
              stagedBatch?.childIds.push(childId);
            };

            if (toolId === "ocr-pdf") {
              try {
                await assertOcrPdfPageSelection(
                  file.path,
                  ocrPdfPagesSetting(resolvedSettingsList[i]),
                  {
                    maxPages: env.MAX_OCR_PDF_PAGES,
                    signal: ingressSignal,
                    log: request.log,
                  },
                );
                await storeValidatedOcrPdf(file, key, {
                  maxBytes: ocrUploadLimits?.fileBytes ?? file.size,
                  signal: ingressSignal,
                  log: request.log,
                  beforeStore: async () => {
                    await insertChildRow(key);
                  },
                });
                uncommittedKeys.add(key);
              } catch (err) {
                if (err instanceof InputValidationError) {
                  reportEngineUnavailable(err, toolId, request.log);
                  preFailures.push({
                    originalIndex: i,
                    filename: file.filename,
                    error: err.message,
                    ...preFailureFaultFields(err),
                  });
                  continue;
                }
                if (isToolInputError(err)) {
                  const code = toolInputErrorCode(err);
                  preFailures.push({
                    originalIndex: i,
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
                processBuffer = await readSpooledFile(file).catch((err: unknown) => {
                  throw asDecoderOutOfMemory(err);
                });
              } finally {
                await rm(file.path, { force: true }).catch(() => {});
              }
              if (modality === "image" && toolId === "ocr") {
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
                    reportEngineUnavailable(err, toolId, request.log);
                    preFailures.push({
                      originalIndex: i,
                      filename: file.filename,
                      error: err.message,
                      ...preFailureFaultFields(err),
                    });
                    continue;
                  }
                  throw err;
                }
              } else if (modality === "image") {
                let validation: Awaited<ReturnType<typeof validateImageBuffer>>;
                try {
                  validation = await validateImageBuffer(processBuffer, processFilename);
                } catch (rawErr) {
                  const err = asDecoderOutOfMemory(rawErr);
                  if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                    const unavailable = engineUnavailable(err);
                    reportEngineUnavailable(unavailable, toolId, request.log);
                    preFailures.push({
                      originalIndex: i,
                      filename: file.filename,
                      error: unavailable.message,
                      ...preFailureFaultFields(unavailable),
                    });
                    continue;
                  }
                  throw rawErr;
                }
                if (!validation.valid) {
                  preFailures.push({
                    originalIndex: i,
                    filename: file.filename,
                    error: `Invalid image: ${validation.reason}`,
                  });
                  continue;
                }

                // Decode chain (skip for metadata tools that handle all formats natively)
                const skipPreprocess = toolId === "edit-metadata" || toolId === "strip-metadata";

                if (!skipPreprocess && validation.format === "heif") {
                  try {
                    processBuffer = await decodeHeic(processBuffer);
                    const ext = processFilename.match(/\.[^.]+$/)?.[0];
                    if (ext) processFilename = `${processFilename.slice(0, -ext.length)}.png`;
                  } catch (rawErr) {
                    const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
                    if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
                      const unavailable = engineUnavailable(err);
                      reportEngineUnavailable(unavailable, toolId, request.log);
                      preFailures.push({
                        originalIndex: i,
                        filename: file.filename,
                        error: unavailable.message,
                        ...preFailureFaultFields(unavailable),
                      });
                      continue;
                    }
                    preFailures.push({
                      originalIndex: i,
                      filename: file.filename,
                      error: "Failed to decode HEIC file",
                    });
                    continue;
                  }
                }

                let fallbackFormat: string | undefined;
                if (!skipPreprocess && needsCliDecode(validation.format)) {
                  try {
                    const fileExt =
                      extname(processFilename).toLowerCase().replace(/^\./, "") || undefined;
                    processBuffer = await decodeToSharpCompat(
                      processBuffer,
                      validation.format,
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
                      reportEngineUnavailable(unavailable, toolId, request.log);
                      preFailures.push({
                        originalIndex: i,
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
                      noteDecoderFallback(decodeErr, validation.format, request.log);
                    } catch (rawProbeErr) {
                      const probeErr = asDecoderOutOfMemory(rawProbeErr);
                      if (probeErr instanceof DecoderOutOfMemoryError) {
                        const unavailable = engineUnavailable(probeErr);
                        reportEngineUnavailable(unavailable, toolId, request.log);
                        preFailures.push({
                          originalIndex: i,
                          filename: file.filename,
                          error: unavailable.message,
                          ...preFailureFaultFields(unavailable),
                        });
                        continue;
                      }
                      if (isDecoderUnavailable(decodeErr) || hasServerErrorStatus(decodeErr)) {
                        const unavailable = engineUnavailable(decodeErr);
                        reportEngineUnavailable(unavailable, toolId, request.log);
                        preFailures.push({
                          originalIndex: i,
                          filename: file.filename,
                          error: unavailable.message,
                          ...preFailureFaultFields(unavailable),
                        });
                        continue;
                      }
                      // Neither CLI decode nor Sharp can handle it; upload raw
                    }
                  }
                }

                if (validation.format === "svg" || fallbackFormat === "svg") {
                  try {
                    processBuffer = decompressSvgz(processBuffer);
                    processBuffer = sanitizeSvg(processBuffer);
                  } catch (err) {
                    if (isSvgClientError(err)) {
                      preFailures.push({
                        originalIndex: i,
                        filename: file.filename,
                        error: err instanceof Error ? err.message : "Invalid SVG",
                        ...svgClientErrorFields(err),
                      });
                      continue;
                    }
                    const oom = asDecoderOutOfMemory(err);
                    if (oom instanceof DecoderOutOfMemoryError) {
                      const unavailable = engineUnavailable(oom);
                      reportEngineUnavailable(unavailable, toolId, request.log);
                      preFailures.push({
                        originalIndex: i,
                        filename: file.filename,
                        error: unavailable.message,
                        ...preFailureFaultFields(unavailable),
                      });
                      continue;
                    }
                    throw err;
                  }
                  try {
                    if (!toolConfig.keepSvgVector) {
                      processBuffer = await rasterizeSvgInput(processBuffer, {
                        density: toolConfig.svgDensity,
                        signal: ingressSignal,
                      });
                      processFilename = replaceExtWithPng(processFilename);
                    }
                  } catch (err) {
                    if (!(err instanceof InputValidationError)) throw err;
                    reportEngineUnavailable(err, toolId, request.log);
                    preFailures.push({
                      originalIndex: i,
                      filename: file.filename,
                      error: err.message,
                      ...preFailureFaultFields(err),
                    });
                    continue;
                  }
                } else if (!skipPreprocess) {
                  try {
                    processBuffer = await autoOrient(processBuffer, request.log, {
                      outputFormat: orientOutputFormat(
                        toolId,
                        () => requestedSettingsList[i],
                        processFilename,
                      ),
                    });
                  } catch (rawErr) {
                    if (isToolInputError(rawErr)) {
                      const code = toolInputErrorCode(rawErr);
                      preFailures.push({
                        originalIndex: i,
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
                      reportEngineUnavailable(unavailable, toolId, request.log);
                      preFailures.push({
                        originalIndex: i,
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
                // Non-image modalities (audio/video/document/file) keep their buffered contract.
                try {
                  const toolConfig = getToolConfig(toolId);
                  const prepared = await inputHandlerForInput(
                    modality,
                    toolConfig?.inputKinds,
                  ).prepare(processBuffer, processFilename, {
                    scratchDir,
                    lenient: toolConfig?.skipStructuralValidation,
                    log: request.log,
                  });
                  processBuffer = prepared.buffer;
                  processFilename = prepared.filename;
                } catch (err) {
                  if (err instanceof InputValidationError) {
                    reportEngineUnavailable(err, toolId, request.log);
                    preFailures.push({
                      originalIndex: i,
                      filename: file.filename,
                      error: err.message,
                      ...preFailureFaultFields(err),
                    });
                    continue;
                  }
                  throw err;
                }
              }

              key = `uploads/${childId}/${processFilename}`;
              await insertChildRow(key);
              // Tracked before the write so a store that fails part-way is
              // cleaned up too; deleting a key that was never written is a no-op.
              uncommittedKeys.add(key);
              await putObject(key, processBuffer);
            }

            // Build flow child node
            flowChildren.push({
              name: toolId,
              queueName: queueName(pool),
              data: {
                kind: "batch-child",
                jobId: childId,
                toolId,
                userId,
                pool,
                parentId,
                totalFiles: files.length,
                fileIndex: i,
                inputRefs: [key],
                filename: processFilename,
                settings: resolvedSettingsList[i] as Record<string, unknown>,
                analyticsDistinctId: analyticsDistinctId(request),
              } satisfies ToolJobData,
              // Children swallow failures via return markers, so a retry
              // would never run; attempts: 1 makes that explicit. A child can
              // still hard-fail outside its own handler (stall eviction after
              // an OOM kill); without ignoreDependencyOnFailure that wedges
              // the parent in waiting-children forever and no terminal frame
              // ever reaches a degraded client (#750). With it, the finalize
              // runs and reports the child as failed from its row.
              opts: { jobId: childId, attempts: 1, ignoreDependencyOnFailure: true },
            });

            fileIndexMap.push(i);
            flowChildIndex++;
          }

          // Record pre-failures in batch progress
          for (const pf of preFailures) {
            await recordChildOutcome(parentId, files.length, pf.filename, pf.error);
          }

          if (flowChildren.length === 0) {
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
                    "all-prefail batch progress row was missing or already terminal; no terminal frame announced",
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

          // ── Build flow tree and enqueue ────────────────────────────────
          const batchTree: FlowJob = {
            name: "batch-finalize",
            queueName: queueName("system"),
            data: {
              kind: "batch-finalize",
              jobId: parentId,
              toolId,
              userId,
              username: authUser.username,
              requestIp: request.ip,
              requestId: request.id,
              pool: "system" as Pool,
              totalFiles: files.length,
              inputRefs: [],
              filename: "",
              settings: {
                flowChildCount: flowChildren.length,
                fileIndexMap,
                // So the finalize weighs every file when deciding whether one
                // engine fault failed them all (#1627), and keys each reason
                // alongside fileResults (#5737).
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
            children: flowChildren,
          };

          // Update the parent row with the final flow child count
          await db
            .update(schema.jobs)
            .set({ settings: { flowChildCount: flowChildren.length, fileIndexMap } })
            .where(eq(schema.jobs.id, parentId));

          // Inject OTel trace context into every node of the batch flow tree
          injectTraceContextIntoFlow(batchTree);

          try {
            await getFlowProducer().add(batchTree);
          } catch (err) {
            // add() can reject after Redis stored the flow (a connection lost
            // mid-reply). Cleaning up then would delete the inputs and rows
            // of jobs that are queued to run (#4714), so ask Redis first.
            const stored = await flowParentStored("system", parentId);
            if (stored !== true) {
              if (stored === null) {
                // Can't tell. Leave the rows to job reconciliation, which
                // settles them within a minute if BullMQ has no such job, and
                // the uploads to the storage TTL sweep, which keeps them while
                // a job that owns them is in flight.
                request.log.warn(
                  { err, jobId: parentId },
                  "batch enqueue failed and Redis could not confirm whether the flow was stored; leaving cleanup to reconciliation",
                );
                uncommittedKeys.clear();
                stagedBatch = null;
              }
              throw markUpstreamError(err);
            }
            request.log.warn(
              { err, jobId: parentId },
              "batch enqueue reported a failure but Redis stored the flow; continuing",
            );
          }
          uncommittedKeys.clear();
          stagedBatch = null;

          // ── Wait for completion and stream the stored ZIP ──────────────
          let batchResult: ToolJobResult | null;
          try {
            batchResult = await waitForJob("system", parentId, 30 * 60_000);
          } catch (err) {
            // A failed finalize settles the parent row with its reason (the
            // workspace cap's message, for one); answer with that instead of
            // the plain Error BullMQ rejects with (#1161).
            const failure = await settledFailureResponse(parentId, request.log, toolId);
            if (!failure) throw markQueueEventsJobFailure(err);
            return reply.status(failure.status).send(failure.body);
          }

          if (!batchResult) {
            // The flow is still running and nothing couples this response to
            // it. Answer with the async contract instead of a fake failure:
            // the client rides the SSE to the terminal frame, which carries
            // the durable download URL (#750).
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
                /** Every file failed on this one 4xx input code (#4143). */
                sharedCode?: string;
                zip?: {
                  key: string;
                  filename: string;
                  size: number;
                  fileResults: Record<string, string>;
                  fileNotes?: Record<string, unknown>;
                  fileErrors?: Record<string, unknown>;
                };
              }
            | undefined;

          const zip = payload?.zip;
          if (!zip) {
            // No file produced output; the finalize already published the
            // terminal frame. Mirror it on the HTTP contract. A fully
            // canceled batch is not a processing failure; keep the message
            // honest for API consumers that never see the SSE (#767).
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
            // One engine fault behind every file, wherever it struck, answers
            // with its status, code and hint, as the upload-time path does
            // (#1432, #1627). The finalize decided it with every file in view.
            const fault = payload?.canceled ? undefined : payload?.fault;
            if (fault) {
              return reply.status(fault.statusCode).send({
                error: fault.error,
                code: fault.code,
                ...(fault.details && { details: fault.details }),
                errors,
              });
            }
            // When every file failed for the same reason (the workspace cap
            // tripping on the children's output writes), that reason is the
            // batch's error; the generic summary would hide the one thing
            // the user could act on (#1161).
            const shared = sharedFailureReason(errors);
            return reply.status(422).send({
              error: payload?.canceled
                ? "Batch canceled"
                : (shared ?? "All files failed processing"),
              ...(payload?.sharedCode && { code: payload.sharedCode }),
              // Structured so clients key on the outcome instead of matching
              // the message string.
              ...(payload?.canceled ? { canceled: true } : {}),
              errors,
            });
          }

          // Hijack and stream the ZIP the finalize persisted. Content-Length
          // is known, so a delivery shortfall is detectable by the client
          // instead of looking like a complete chunked response.
          reply.hijack();
          reply.raw.writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${zip.filename}"`,
            "Content-Length": String(zip.size),
            "X-Job-Id": progressJobId,
            "X-File-Results": encodeURIComponent(JSON.stringify(zip.fileResults)),
            // Per-file notes (resizedTo, targetKb, targetMet, deepEnhanceSkipped),
            // keyed like X-File-Results, so a batch can say what a single run
            // says (#1292, #1303). Compacted to one entry when every file
            // shares its note, to keep the header small.
            "X-File-Notes": encodeURIComponent(
              JSON.stringify(
                compactFileNotes(
                  (zip.fileNotes ?? {}) as Record<string, BatchFileNotes>,
                  zip.fileResults,
                ),
              ),
            ),
            // Why each upload missing from X-File-Results failed, keyed the
            // same way (#4199). The client puts the reason on that file's entry
            // and can offer OCR for one whose code is NO_TEXT_LAYER.
            "X-File-Errors": encodeURIComponent(
              JSON.stringify(
                compactFileErrors((zip.fileErrors ?? {}) as Record<string, BatchFileError>),
              ),
            ),
            ...getSecurityHeaders(),
          });

          // The 200 headers are already out, so nothing here can change the
          // status. Destroy the socket rather than end() it: a clean end
          // would hand the client a short body it may mistake for success.
          try {
            const stream = await getObjectStream(zip.key);
            // A backend that resolves the stream and only then fails (local
            // createReadStream emitting ENOENT) never rejects the await, so
            // the catch below cannot see it. Without this listener that error
            // is unhandled and the request hangs instead of terminating.
            stream.on("error", (err: Error) => {
              request.log.error({ err, jobId: parentId }, "Batch ZIP stream error");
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
            // A client that gave up while the batch was still finalizing closed
            // the response before this branch ran. Its 'close' fired with no
            // listener, and pipe() to an already-destroyed response leaves the
            // source open until garbage collection, which Node 25 treats as
            // fatal. Destroy it here so the descriptor is released now.
            if (reply.raw.destroyed) closeSource();
          } catch (err) {
            request.log.error({ err, jobId: parentId }, "Failed to open stored batch ZIP");
            reply.raw.destroy(err instanceof Error ? err : new Error(String(err)));
          }
        } catch (err) {
          // Ingress died after the parent row existed but before the flow
          // was enqueued (a store refused by the workspace cap, a decoder
          // crash, a child id that collides with an existing job). Settle
          // the rows and publish the terminal frame so job history and a
          // client watching the SSE see the reason instead of "processing"
          // forever; the finally removes the uploads (#1161, #1724).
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
                  "faulted batch progress row was missing or already terminal; no terminal frame announced",
                );
              }
              if (conflict) {
                return reply.status(409).send({ error: message, code: "CONFLICT" });
              }
            } catch (settleErr) {
              request.log.error(
                { err: settleErr, jobId: parentId },
                "failed to settle a batch whose ingress died",
              );
            }
          }
          throw err;
        } finally {
          await Promise.all(
            [...uncommittedKeys].map((key) =>
              deleteObject(key).catch((cleanupErr) => {
                // The workspace stays full if this fails; say so, or the next
                // request's 503 looks unexplained.
                request.log.warn({ err: cleanupErr, key }, "batch ingress cleanup failed");
              }),
            ),
          );
        }
      });
    },
  );
}
