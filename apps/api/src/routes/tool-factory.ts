import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import {
  apiToolPath,
  CONVERSION_PRESET_BY_ID,
  FEATURE_BUNDLES,
  isToolInputError,
  type Section,
  TOOL_BUNDLE_MAP,
  TOOLS,
  toolInputErrorCode,
} from "@snapotter/shared";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { enqueueToolJob, insertToolJobAlias, waitForJob } from "../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../jobs/types.js";
import { analyticsDistinctId } from "../lib/analytics-distinct-id.js";
import { reportEngineUnavailable } from "../lib/engine-unavailable.js";
import { markQueueEventsJobFailure, markUpstreamError, reportError } from "../lib/error-report.js";
import { formatZodErrors, friendlyError } from "../lib/errors.js";
import {
  featureGateErrorFields,
  getFirstMissingBundleForTool,
  isToolInstalled,
} from "../lib/feature-status.js";
import { createUniqueNamer } from "../lib/filename.js";
import { multipartFailure } from "../lib/multipart-parts.js";
import { findNonFiniteNumber } from "../lib/non-finite.js";
import {
  deletePrefix,
  getObjectBuffer,
  isStorageServiceFault,
  normalizeS3ReadFault,
  putObject,
} from "../lib/object-storage.js";
import { resolveToolPool, shouldSkipSyncWindow } from "../lib/pool.js";
import { getSettingStrict, parseNumericSettingValue } from "../lib/settings-helpers.js";
import { hasPersistedJobRow, settleUnenqueuedAlias } from "../lib/upload-cleanup.js";
import { type ReceivedUpload, receiveUpload } from "../lib/upload-stream.js";
import { InputValidationError } from "../modality/contract.js";
import { inputHandlerForInput } from "../modality/input-handler.js";
import { requireToolAccess } from "../permissions.js";
import { buildAsyncAcceptedPayload } from "./async-response.js";
import { updateSingleFileProgress } from "./progress.js";

/** Context passed to tool process functions for cooperative cancellation, scratch storage, and progress. */
export interface ToolProcessCtx {
  signal: AbortSignal;
  scratchDir: string;
  report: (percent: number, stage?: string) => void;
  /**
   * Job-scoped logger, bound to the BullMQ job id in the worker. Handlers use it
   * so validation warns join to the job instead of the process logger (#1621).
   * Direct calls (tests) may leave it out.
   */
  log?: FastifyBaseLogger;
  /**
   * Ask for at least `ms` more before the job deadline fires, once the handler
   * knows how much work its input needs. Never shortens the deadline, stops at
   * a fixed ceiling, and does nothing when the job has none (#4719).
   */
  extendDeadline?: (ms: number) => void;
}

// ── V2 process contract (ref-based, multi-input) ──────────────

export interface ToolProcessInputV2 {
  buffer: Buffer;
  filename: string;
  ref: string;
}

export interface ToolProcessCtxV2 {
  /**
   * The job's own id: its outputs are served from /api/v1/download/<jobId>/.
   * The worker always sets it; only direct calls (tests) leave it out.
   */
  jobId?: string;
  inputs: ToolProcessInputV2[];
  settings: unknown;
  scratchDir: string;
  signal: AbortSignal;
  report: (percent: number, stage?: string) => void;
  /** Job-scoped logger; the legacy adapter forwards it to the process ctx (#1621). */
  log?: FastifyBaseLogger;
}

export interface ToolProcessResultV2 {
  /** Exactly one of buffer | scratchPath must be set. */
  buffer?: Buffer;
  scratchPath?: string;
  filename: string;
  contentType: string;
  /**
   * Non-fatal notices to show beside the result; carried into the job result
   * and the client's result payload without failing the job.
   */
  warnings?: string[];
  resultPayload?: Record<string, unknown>;
  extraOutputs?: Array<{
    name: string;
    buffer?: Buffer;
    scratchPath?: string;
    contentType: string;
  }>;
}

export type ToolProcessV2 = (ctx: ToolProcessCtxV2) => Promise<ToolProcessResultV2>;

/** What a legacy (single-input) process function returns. */
export interface LegacyToolProcessResult {
  buffer: Buffer;
  filename: string;
  contentType: string;
  /** Extra fields merged into the tool's result JSON, as with ToolProcessResultV2. */
  resultPayload?: Record<string, unknown>;
}

// ── Tool route config ─────────────────────────────────────────

export interface ToolRouteConfig<T> {
  /** Unique tool identifier, used as the URL path segment. */
  toolId: string;
  /**
   * Override the URL section for non-catalog alias routes kept for
   * backwards-compatible URLs (e.g. adjust-colors' brightness-contrast).
   * Catalog tools omit this; their section is derived via apiToolPath.
   */
  section?: Section;
  /**
   * How many file parts the route accepts (default 1). Inputs beyond the
   * first are validated by the same modality handler and appended to
   * inputRefs in arrival order.
   */
  maxInputs?: number;
  /** Minimum number of file parts required (default 1). Fewer returns HTTP 400. */
  minInputs?: number;
  /**
   * Optional pre-enqueue validation hook. Receives the prepared input buffers
   * and validated settings; throw InputValidationError to reject with its
   * statusCode (default 400) before any job is enqueued (vs a worker 422).
   */
  preValidate?: (ctx: {
    inputs: {
      filename: string;
      buffer: Buffer;
      durationS?: number | null;
      width?: number | null;
      height?: number | null;
    }[];
    settings: T;
  }) => Promise<void> | void;
  /**
   * Per-position input kind overrides for mixed-input tools (e.g. video +
   * subtitle). Input i validates with kind inputKinds[Math.min(i, len-1)].
   * When absent, the tool's modality drives a single handler as before.
   */
  inputKinds?: ("video" | "audio" | "image" | "subtitle")[];
  /**
   * For a tool whose bundle is needed only by some settings (smart-crop's face
   * mode): the id of the bundle these settings need but that is not installed,
   * or null. A bundle id answers with the standard 409 FEATURE_NOT_INSTALLED
   * before any job is enqueued. Direct processV2 callers (batch, pipelines)
   * skip it, so the process function must refuse the same case itself.
   */
  missingBundle?: (settings: T) => string | null;
  /**
   * The tool's sidecar script never goes to a remote AI worker (upscale-video),
   * so its bundle has to be installed on this host: a bundle that exists only
   * on the worker does not count. Direct processV2 callers (batch, pipelines)
   * skip this, so the process function must refuse the same case itself.
   */
  localBundleOnly?: boolean;
  /**
   * For a tool that keeps every page of a multi-page TIFF going back out as
   * TIFF (#4850): the format it writes for this input and these settings. The
   * orientation step asks it when a rotated page stack can't be turned as one,
   * so that a TIFF output is refused the way the same file without its
   * orientation tag is, rather than cut to page 1 (#5133). Tools that keep
   * page 1 whatever the output leave it unset.
   */
  outputFormat?: (inputBuffer: Buffer, settings: T, filename: string) => Promise<string>;
  /** Zod schema that validates the settings JSON from the request. */
  settingsSchema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** The processing function: takes input buffer + validated settings, returns output. */
  process: (
    inputBuffer: Buffer,
    settings: T,
    filename: string,
    ctx?: ToolProcessCtx,
  ) => Promise<LegacyToolProcessResult>;
  /** Optional v2 process function. When set, the worker calls this instead of the legacy process. */
  processV2?: ToolProcessV2;
  /**
   * When set, the factory passes `{ scratchDir, lenient: true }` to the
   * input handler's prepare(). DocumentInputHandler skips qpdfCheck and
   * page-cap when lenient, keeping only the %PDF- header check. Set on
   * tools that intentionally accept damaged inputs (e.g. repair-pdf).
   */
  skipStructuralValidation?: boolean;
  /**
   * When set, the factory does NOT reject password-protected PDFs at input
   * validation. Only unlock-pdf sets this: it takes an encrypted PDF plus a
   * password and decrypts it. Every other document tool leaves this off, so
   * the factory rejects encrypted PDFs up front (400) with guidance to unlock
   * first, instead of letting qpdf fail cryptically in the worker.
   */
  allowPasswordProtectedPdf?: boolean;
  /**
   * When set, the document input handler accepts an OLE2 compound file for an
   * Office extension in addition to a zip. An encrypted .xlsx/.docx/.pptx is
   * one of those, and only unlock-office can make use of it.
   */
  allowEncryptedOffice?: boolean;
  /**
   * Pixels per inch to rasterize an SVG input at before the tool sees it.
   * Every SVG becomes a PNG at intake (#5153); this defaults to sharp's 72.
   */
  svgDensity?: number;
  /**
   * Skip the intake rasterization and pass the sanitized SVG through. Only for
   * tools that edit SVG source without rendering it (optimize-svg).
   */
  keepSvgVector?: boolean;
  /**
   * When set, produces a redacted copy of settings for the durable DB
   * row. Passwords and other secrets are replaced so they do not persist
   * in the jobs table (retention keeps rows for days). The BullMQ job
   * data keeps the real settings; the worker reads from job data.
   */
  redactSettingsForAudit?: (settings: unknown) => Record<string, unknown>;
}

/** Type-erased config stored in the registry (settings type is widened to avoid variance issues). */
export interface AnyToolRouteConfig {
  toolId: string;
  maxInputs?: number;
  minInputs?: number;
  preValidate?: (ctx: {
    inputs: {
      filename: string;
      buffer: Buffer;
      durationS?: number | null;
      width?: number | null;
      height?: number | null;
    }[];
    settings: unknown;
  }) => Promise<void> | void;
  inputKinds?: ("video" | "audio" | "image" | "subtitle")[];
  outputFormat?: (inputBuffer: Buffer, settings: unknown, filename: string) => Promise<string>;
  settingsSchema: z.ZodType<unknown, z.ZodTypeDef, unknown>;
  process: (
    inputBuffer: Buffer,
    settings: unknown,
    filename: string,
    ctx?: ToolProcessCtx,
  ) => Promise<LegacyToolProcessResult>;
  processV2?: ToolProcessV2;
  missingBundle?: (settings: unknown) => string | null;
  localBundleOnly?: boolean;
  skipStructuralValidation?: boolean;
  svgDensity?: number;
  keepSvgVector?: boolean;
  redactSettingsForAudit?: (settings: unknown) => Record<string, unknown>;
}

// ── Legacy adapter ────────────────────────────────────────────

/**
 * Wraps a legacy process function as a ToolProcessV2. The first input
 * is forwarded as the primary buffer/filename; extra inputs are ignored
 * (legacy tools accept only one input).
 */
function adaptLegacyProcess(config: AnyToolRouteConfig): ToolProcessV2 {
  return async (ctx) => {
    const primary = ctx.inputs[0];
    const result = await config.process(primary.buffer, ctx.settings, primary.filename, {
      signal: ctx.signal,
      scratchDir: ctx.scratchDir,
      report: ctx.report,
      log: ctx.log,
    });
    return {
      buffer: result.buffer,
      filename: result.filename,
      contentType: result.contentType,
      resultPayload: result.resultPayload,
    };
  };
}

/**
 * In-memory registry of all tool configs, keyed by toolId.
 * Populated by createToolRoute() calls; used by batch processing.
 */
const toolRegistry = new Map<string, AnyToolRouteConfig>();

/**
 * Retrieve a registered tool config by its ID.
 */
export function getToolConfig(toolId: string): AnyToolRouteConfig | undefined {
  return toolRegistry.get(toolId);
}

/**
 * What autoOrient asks when a rotated multi-page TIFF can't be turned as one
 * stack: the format this tool would write for these settings (#5133).
 * Orientation runs before the settings are parsed, so they are parsed here, and
 * only on that rare path. Settings that don't parse answer undefined (keep
 * page 1); their own 400 follows. Undefined for a tool that declares no
 * outputFormat, which keeps page 1 whatever it writes.
 */
export function orientOutputFormat(
  toolId: string | undefined,
  rawSettings: () => unknown,
  filename: string,
): ((input: Buffer) => Promise<string | undefined>) | undefined {
  const config = toolId === undefined ? undefined : toolRegistry.get(toolId);
  const outputFormat = config?.outputFormat;
  if (!config || !outputFormat) return undefined;
  return async (input) => {
    let raw: unknown;
    try {
      raw = rawSettings();
    } catch {
      return undefined;
    }
    const parsed = config.settingsSchema.safeParse(raw);
    return parsed.success ? await outputFormat(input, parsed.data, filename) : undefined;
  };
}

/**
 * Return the IDs of all tools in the pipeline/batch registry.
 */
export function getRegisteredToolIds(): string[] {
  return [...toolRegistry.keys()];
}

/**
 * Register a tool's process function in the pipeline/batch registry
 * without creating an HTTP route. Use this for tools that have their
 * own custom HTTP route but should still be usable in pipelines.
 *
 * Resolves processV2: uses the config's processV2 when provided,
 * otherwise wraps the legacy process function via adaptLegacyProcess.
 */
export function registerToolProcessFn(config: AnyToolRouteConfig): void {
  const resolved = { ...config, processV2: config.processV2 ?? adaptLegacyProcess(config) };
  toolRegistry.set(config.toolId, resolved);
}

/** Drop a tool from the pipeline/batch registry when the boot gate skips it. */
export function unregisterToolProcessFn(toolId: string): void {
  toolRegistry.delete(toolId);
}

/**
 * Process fns the worker runs only for a custom route's own jobs (kind
 * "tool"). For a tool whose job input is not a file a pipeline step or batch
 * child could hand it: html-to-image queues the HTML or URL it was sent, not
 * an image, and passport-photo's generate queues an analyzed cutout plus its
 * landmarks. For a kind "tool" job one of these wins over the tool's
 * pipeline/batch config. These stay out of the pipeline/batch registry above,
 * so getRegisteredToolIds and REGISTRY_EXEMPT are unaffected.
 */
const directJobRegistry = new Map<string, ToolProcessV2>();

export function registerDirectJobProcessFn(toolId: string, process: ToolProcessV2): void {
  directJobRegistry.set(toolId, process);
}

export function getDirectJobProcessFn(toolId: string): ToolProcessV2 | undefined {
  return directJobRegistry.get(toolId);
}

/**
 * Factory that registers a POST /api/v1/tools/:section/:toolId route.
 *
 * The route accepts multipart with:
 *   - A file part (the image to process)
 *   - A "settings" field containing a JSON string
 *
 * The factory handles:
 *   - Multipart parsing (streamed to object storage via receiveUpload)
 *   - File validation + decode chain (HEIC, CLI, SVG, AVIF)
 *   - Settings validation via Zod
 *   - Enqueue to BullMQ + sync-wait for the worker result
 *   - Error handling
 *   - Response formatting (legacy envelope)
 */
export function createToolRoute<T>(app: FastifyInstance, config: ToolRouteConfig<T>): void {
  // Register a resolved copy in the tool registry for batch processing.
  // Spread avoids mutating the caller's config object.
  const erased = config as AnyToolRouteConfig;
  const resolved: AnyToolRouteConfig = {
    ...erased,
    processV2: erased.processV2 ?? adaptLegacyProcess(erased),
  };
  toolRegistry.set(config.toolId, resolved);

  // Set up rate limiting
  const toolRateLimit =
    env.RATE_LIMIT_PER_MIN === 0
      ? false
      : {
          max: env.RATE_LIMIT_PER_MIN || 60, // Keep fallback in case env var is not set
          timeWindow: "1 minute",
        };

  app.post(
    config.section
      ? `/api/v1/tools/${config.section}/${config.toolId}`
      : apiToolPath(config.toolId),
    { config: { rateLimit: toolRateLimit } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const authUser = await requireToolAccess(request, reply, config.toolId);
      if (!authUser) return reply;

      const jobId = randomUUID();
      const maxInputs = config.maxInputs ?? 1;
      const minInputs = config.minInputs ?? 1;
      let filename = "file";
      let settingsRaw: string | null = null;
      let fileId: string | null = null;
      let saveModeRaw: string | null = null;
      let clientJobId: string | null = null;
      let clientJobIdRaw: string | null = null;
      let fileCount = 0;
      let settingsSentAsFile = false;
      const received: ReceivedUpload[] = [];
      const uniqueInputName = createUniqueNamer();
      let enqueued = false;
      let aliasStamped = false;

      // Every rejection between the upload and enqueue lands here. Without a
      // jobs row, nothing else ever removes the upload on S3 (#1690).
      const discardUploads = () =>
        deletePrefix(`uploads/${jobId}/`).catch((err) =>
          request.log.warn({ err, jobId }, "failed to discard a rejected request's uploads"),
        );

      // Parse multipart parts (file parts stream to object storage).
      // request.parts() is the keep-alive-safe iterator from
      // lib/multipart-parts.ts (installed in plugins/upload.ts), which never
      // drops trailing parts, so no post-loop field recovery is needed.
      try {
        const parts = request.parts();

        for await (const part of parts) {
          if (part.type === "file") {
            // A file part named "settings" is the settings JSON sent the wrong
            // way. Report that instead of counting it as an input (which would
            // surface as "Too many files" and point at the wrong problem).
            // Skipping it also keeps its bytes out of object storage; the
            // parts iterator drains what the consumer leaves unread.
            if (part.fieldname === "settings") {
              settingsSentAsFile = true;
              continue;
            }
            fileCount++;
            if (fileCount > maxInputs) {
              // Drain remaining parts to avoid hanging the connection
              for await (const _ of part.file) {
                /* drain */
              }
              continue;
            }
            // Resolve collisions after sanitization, before streaming either
            // part to the same object key (e.g. two document.pdf uploads).
            const upload = await receiveUpload(part, jobId, {
              maxBytes:
                env.MAX_UPLOAD_SIZE_MB > 0 ? env.MAX_UPLOAD_SIZE_MB * 1024 * 1024 : undefined,
              ...(maxInputs > 1 ? { uniqueName: uniqueInputName } : {}),
            });
            received.push(upload);
            if (fileCount === 1) {
              filename = upload.filename;
            }
          } else {
            // Field part
            if (part.fieldname === "settings") {
              settingsRaw = part.value as string;
            }
            if (part.fieldname === "fileId") {
              fileId = part.value as string;
            }
            if (part.fieldname === "saveMode") {
              saveModeRaw = part.value as string;
            }
            if (part.fieldname === "clientJobId") {
              clientJobIdRaw = part.value as string;
            }
          }
        }
      } catch (err) {
        await discardUploads();
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }

      // Per-request scratch dir for input handlers that need temp files during
      // validation. MUST stay distinct from the worker's job scratch dir
      // (worker-tool-job.ts scratchRoot()/<jobId>-<attempt uuid>): for "long"
      // tools the factory returns 202 below and the `finally` rm's this dir
      // immediately, which would race and delete the worker's input mid-job if
      // the two ever shared a path. The "-prep" suffix keeps them apart.
      const scratchDir = join(tmpdir(), "snapotter-scratch", `${jobId}-prep`);
      try {
        await mkdir(scratchDir, { recursive: true });
        if (settingsSentAsFile) {
          return reply.status(400).send({
            error: "The settings field must be a form value, not a file upload",
          });
        }
        if (fileCount > maxInputs) {
          return reply.status(400).send({
            error: `Too many files (max ${maxInputs})`,
          });
        }

        const saveMode = parseSaveModeField(saveModeRaw);
        if (saveMode === null) {
          return reply.status(400).send({ error: INVALID_SAVE_MODE_ERROR });
        }

        const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
        if (clientJobIdField === null) {
          return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
        }
        clientJobId = clientJobIdField ?? null;

        // Require at least one file
        if (received.length === 0) {
          return reply.status(400).send({ error: "No file provided" });
        }

        // Require the tool's minimum number of files (e.g. create-zip / merge-csvs
        // need 2). Returns 400 pre-enqueue instead of a 422 from the worker.
        if (received.length < minInputs) {
          return reply.status(400).send({
            error: `This tool needs at least ${minInputs} files`,
          });
        }

        // Stamp the client-facing alias before validation starts (#886):
        // decode can take seconds on a big HEIC, and a cancel clicked in
        // that window needs a durable pointer to resolve. Awaited, and ahead
        // of the first progress write, so the lazy persist layer can never
        // create the row first. Insert-only: a reused id keeps its previous
        // run's state until enqueueToolJob claims and re-points it.
        const pool = resolveToolPool(config.toolId, config.section);
        let ownsPreEnqueueAlias = true;
        if (clientJobId && clientJobId !== jobId) {
          ownsPreEnqueueAlias =
            (await insertToolJobAlias({
              jobId,
              clientJobId,
              userId: authUser.id,
              pool,
            })) !== false;
          aliasStamped = ownsPreEnqueueAlias;
        }

        const reportProgress = (percent: number, stage?: string) => {
          if (!clientJobId || !ownsPreEnqueueAlias) return;
          void updateSingleFileProgress({
            jobId: clientJobId,
            phase: "processing",
            percent,
            stage,
          });
        };

        reportProgress(5, "Validating...");

        // Resolve the tool's modality (default "image" for registry-only test tools)
        const toolMeta = TOOLS.find((t) => t.id === config.toolId);
        const modality = toolMeta?.modality ?? "image";

        // Reject files whose extension is not in the tool's acceptedInputs.
        // Image and media modalities validate content via their input handlers
        // (sharp decode, ffprobe); document/file modalities need an explicit
        // extension gate because their handlers pass unrecognized types through.
        const accepted = toolMeta?.acceptedInputs;
        if (accepted?.length && (modality === "file" || modality === "document")) {
          for (const upload of received) {
            const ext = extname(upload.filename).toLowerCase();
            if (!accepted.includes(ext)) {
              return reply.status(415).send({
                error: `Unsupported file type "${ext || "(none)"}" for this tool`,
              });
            }
          }
        }

        // Image, video and audio presets skip the extension gate because the
        // decoder is the authority on what the file is. Hand the preset's
        // promise to the input handler so it can compare the decoded format
        // (image) or probed container (media) against it (#4412, #5622).
        // Generic converters (`convert`, `convert-audio`, ...) are not
        // presets, so they keep accepting any decodable input.
        const preset = CONVERSION_PRESET_BY_ID[config.toolId];
        const acceptedSourceInputs =
          preset && (modality === "image" || modality === "video" || modality === "audio")
            ? preset.sourceInputs
            : undefined;

        // Prepare all files through the modality input handler
        const inputRefs: string[] = [];
        const preparedInputs: {
          filename: string;
          buffer: Buffer;
          durationS?: number | null;
          width?: number | null;
          height?: number | null;
        }[] = [];
        for (let i = 0; i < received.length; i++) {
          const upload = received[i];
          let fileBuffer: Buffer;
          try {
            fileBuffer = await getObjectBuffer(upload.key);
          } catch (err) {
            if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
            throw err;
          }
          const originalBuffer = fileBuffer;
          let fname = upload.filename;
          let preparedDurationS: number | null | undefined;
          let preparedWidth: number | null | undefined;
          let preparedHeight: number | null | undefined;

          try {
            const prepared = await inputHandlerForInput(modality, config.inputKinds, i).prepare(
              fileBuffer,
              fname,
              {
                scratchDir,
                // reqId comes with request.log; jobId and toolId make a
                // normalization warn joinable to the job row, and filename says
                // which of a multi-input upload it was (#1417).
                log: request.log.child({ jobId, toolId: config.toolId, filename: fname }),
                acceptedSourceInputs,
                outputFormat: orientOutputFormat(
                  config.toolId,
                  () => (settingsRaw ? JSON.parse(settingsRaw) : {}),
                  fname,
                ),
                lenient: config.skipStructuralValidation,
                svgDensity: config.svgDensity,
                keepSvgVector: config.keepSvgVector,
                allowEncryptedOffice: config.allowEncryptedOffice,
                // Reject encrypted PDFs up front only for PDF-only tools (qpdf
                // page ops etc.). Scoped to acceptedInputs === [".pdf"] so the
                // flag never forces a %PDF- header on non-PDF document tools
                // (markdown/epub/docx converters). unlock-pdf opts out.
                rejectPasswordProtected:
                  modality === "document" &&
                  !config.allowPasswordProtectedPdf &&
                  !!accepted?.length &&
                  accepted.every((e) => e === ".pdf"),
              },
            );
            fileBuffer = prepared.buffer;
            fname = prepared.filename;
            preparedDurationS = prepared.durationS;
            preparedWidth = prepared.width;
            preparedHeight = prepared.height;
          } catch (err) {
            if (err instanceof InputValidationError) {
              reportEngineUnavailable(err, config.toolId, request.log);
              const errorMsg = maxInputs > 1 ? `${fname}: ${err.message}` : err.message;
              const body: Record<string, string> = { error: errorMsg };
              if (err.details) body.details = err.details;
              if (err.code) body.code = err.code;
              return reply.status(err.statusCode).send(body);
            }
            throw err;
          }

          // If decode/orient transformed the buffer or changed the filename,
          // write the final version so the worker processes the correct data.
          // Skip re-upload when the buffer is reference-identical to the
          // originally streamed bytes and the filename hasn't changed.
          if (maxInputs > 1 && fname !== upload.filename) fname = uniqueInputName(fname);
          const decodedKey = `uploads/${jobId}/${fname}`;
          if (decodedKey !== upload.key) {
            await putObject(decodedKey, fileBuffer);
            inputRefs.push(decodedKey);
          } else if (fileBuffer !== originalBuffer) {
            await putObject(upload.key, fileBuffer);
            inputRefs.push(upload.key);
          } else {
            inputRefs.push(upload.key);
          }

          // Primary file keeps the existing variable roles
          if (i === 0) {
            filename = fname;
          }

          if (config.preValidate) {
            preparedInputs.push({
              filename: fname,
              buffer: fileBuffer,
              durationS: preparedDurationS,
              width: preparedWidth,
              height: preparedHeight,
            });
          }
        }

        reportProgress(15, "Preparing...");

        // Parse and validate settings
        const settingsLimitKb = env.MAX_SETTINGS_PAYLOAD_KB;
        if (
          settingsRaw &&
          settingsLimitKb > 0 &&
          Buffer.byteLength(settingsRaw, "utf8") > settingsLimitKb * 1024
        ) {
          return reply
            .status(400)
            .send({ error: `Settings payload too large (max ${settingsLimitKb}KB)` });
        }
        let settings: T;
        try {
          const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
          const nonFinitePath = findNonFiniteNumber(parsed);
          if (nonFinitePath !== null) {
            return reply.status(400).send({
              error: "Invalid settings",
              details: `${nonFinitePath}: Number must be finite`,
            });
          }
          const result = config.settingsSchema.safeParse(parsed);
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

        // Optional tool-specific pre-enqueue validation (e.g. zip-entry safety).
        // Throwing InputValidationError here returns its statusCode (400) before
        // any job is enqueued, instead of a generic 422 from the worker.
        if (config.preValidate) {
          try {
            await config.preValidate({ inputs: preparedInputs, settings });
          } catch (err) {
            if (err instanceof InputValidationError) {
              reportEngineUnavailable(err, config.toolId, request.log);
              const body: Record<string, string> = { error: err.message };
              if (err.details) body.details = err.details;
              if (err.code) body.code = err.code;
              return reply.status(err.statusCode).send(body);
            }
            if (isToolInputError(err)) {
              const code = toolInputErrorCode(err);
              return reply.status(400).send({ error: err.message, ...(code && { code }) });
            }
            throw err;
          }
        }

        const settingsBundleId = config.missingBundle?.(settings);
        if (settingsBundleId) {
          const bundle = FEATURE_BUNDLES[settingsBundleId];
          return reply.status(409).send({
            error: "Feature not installed",
            code: "FEATURE_NOT_INSTALLED",
            feature: settingsBundleId,
            featureName: bundle?.name ?? settingsBundleId,
            estimatedSize: bundle?.estimatedSize ?? "unknown",
            ...featureGateErrorFields(settingsBundleId),
          });
        }

        // Guard: check if the tool's AI feature bundle is installed
        const bundleId = TOOL_BUNDLE_MAP[config.toolId];
        const bundleScope = config.localBundleOnly ? { includeRemote: false } : undefined;
        if (bundleId && !isToolInstalled(config.toolId, bundleScope)) {
          const missingBundleId =
            getFirstMissingBundleForTool(config.toolId, bundleScope) ?? bundleId;
          const bundle = FEATURE_BUNDLES[missingBundleId];
          return reply.status(409).send({
            error: "Feature not installed",
            code: "FEATURE_NOT_INSTALLED",
            feature: missingBundleId,
            featureName: bundle?.name ?? missingBundleId,
            estimatedSize: bundle?.estimatedSize ?? "unknown",
            ...featureGateErrorFields(missingBundleId),
          });
        }

        const enqueueState = { enqueued: false };
        try {
          return await enqueueAndAwaitToolJob(request, reply, {
            jobData: {
              jobId,
              toolId: config.toolId,
              userId: authUser.id,
              username: authUser.username,
              requestIp: request.ip,
              requestId: request.id,
              pool,
              inputRefs,
              filename,
              settings,
              dbSettings: config.redactSettingsForAudit
                ? config.redactSettingsForAudit(settings)
                : undefined,
              fileId: fileId ?? undefined,
              saveMode,
              clientJobId: clientJobId ?? undefined,
              kind: "tool",
              analyticsDistinctId: analyticsDistinctId(request),
            },
            executionHint: toolMeta?.executionHint,
            inputFileCount: received.length,
            totalInputSize: received.reduce((sum, r) => sum + r.size, 0),
            state: enqueueState,
          });
        } finally {
          enqueued = enqueueState.enqueued;
        }
      } finally {
        if (!enqueued) {
          if (aliasStamped) {
            await settleUnenqueuedAlias(jobId, clientJobId, request.log);
          }
          await discardUploads();
        }
        await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  );
}

export interface EnqueueAndAwaitOptions {
  jobData: ToolJobData;
  executionHint?: "fast" | "long";
  /** Counts for the TOOL_EXECUTED audit event. */
  inputFileCount: number;
  totalInputSize: number;
  /**
   * Set to true once the jobs row may exist. From then on the row owns
   * uploads/<jobId>/, so the caller must not discard the upload.
   */
  state: { enqueued: boolean };
}

/**
 * The second half of a tool request, shared by createToolRoute and the custom
 * routes that queue their work (html-to-image): the per-user concurrency
 * check, the enqueue, the sync wait, and the answer. A finished job answers
 * 200 with the result, a long tool or an expired sync window answers 202 with
 * the job id, and a failed job answers the status its row carries.
 */
export async function enqueueAndAwaitToolJob(
  request: FastifyRequest,
  reply: FastifyReply,
  opts: EnqueueAndAwaitOptions,
): Promise<FastifyReply> {
  const { jobData, state } = opts;
  const { jobId, toolId, pool, userId, settings } = jobData;

  // Check per-user concurrent job limit before enqueuing. Type
  // "single" rows are SSE alias bookkeeping, not work (#808: they now
  // carry the owner so cancels can be authorized); counting them
  // would double-charge every tool-route run against the limit.
  const maxConcurrent = parseNumericSettingValue(
    "maxConcurrentJobsPerUser",
    await getSettingStrict("maxConcurrentJobsPerUser"),
    0,
  );
  if (maxConcurrent > 0 && userId) {
    const activeJobs = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(
        and(
          sql`${schema.jobs.userId} = ${userId}`,
          inArray(schema.jobs.status, ["queued", "processing"]),
          ne(schema.jobs.type, "single"),
        ),
      );

    if (activeJobs[0].count >= maxConcurrent) {
      return reply.status(429).send({
        error: "Too many concurrent jobs. Please wait for existing jobs to complete.",
        activeJobs: activeJobs[0].count,
        limit: maxConcurrent,
      });
    }
  }

  const startTime = Date.now();

  // Once enqueueToolJob has written the jobs row, that row owns
  // uploads/<jobId>/ (a failed queue add is retried from it), so the
  // caller must leave the upload alone. If it threw before the row
  // landed, nothing else will ever remove the upload.
  state.enqueued = true;
  let clientJobId: string | null;
  try {
    await enqueueToolJob(jobData);
    clientJobId = jobData.clientJobId ?? null;
  } catch (err) {
    if (!(await hasPersistedJobRow(jobId, request.log))) state.enqueued = false;
    throw err;
  }

  // Long tools never block the HTTP request (spec 4.5): straight to SSE.
  if (shouldSkipSyncWindow(opts.executionHint)) {
    return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
  }

  try {
    const result = await waitForJob(pool, jobId);
    if (result) {
      if (!result.audited) {
        // Fire-and-forget: audit log must never block the response
        import("../lib/audit.js")
          .then(({ isToolAuditEnabled, auditFromRequest }) =>
            isToolAuditEnabled().then((enabled) => {
              if (!enabled) return;
              return auditFromRequest(request)("TOOL_EXECUTED", {
                userId,
                username: jobData.username,
                toolId,
                inputFileCount: opts.inputFileCount,
                totalInputSize: opts.totalInputSize,
                outputFormat:
                  ((settings as Record<string, unknown>)?.format as string | undefined) ??
                  ((settings as Record<string, unknown>)?.outputFormat as string | undefined) ??
                  null,
                status: "success",
                durationMs: Date.now() - startTime,
              });
            }),
          )
          .catch((err) => {
            request.log.warn({ err, toolId }, "Failed to emit TOOL_EXECUTED audit log");
          });
      }

      return reply.send({
        jobId,
        downloadUrl: `/api/v1/download/${jobId}/${encodeURIComponent(result.filename)}`,
        previewUrl: result.previewRef
          ? `/api/v1/download/${jobId}/${result.previewRef.split("/").pop()}`
          : undefined,
        originalSize: result.originalSize,
        processedSize: result.processedSize,
        savedFileId: result.savedFileId,
        autoSaveError: result.autoSaveError,
        ...(result.warnings && result.warnings.length > 0 ? { warnings: result.warnings } : {}),
        ...result.resultPayload,
      });
    }
    return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
  } catch (err) {
    // A cancel that lands inside the sync window surfaces here as the
    // worker's UnrecoverableError("Canceled") (#808). Answer the
    // structural canceled shape the web client maps to its localized
    // canceled state, mirroring pipeline and batch. The message alone
    // is forgeable (a tool can fail with exactly this string), so the
    // row the worker committed before throwing is the authority; a
    // mismatch falls through to the logged generic path.
    if (err instanceof Error && err.message === "Canceled") {
      const wasCanceled = await db
        .select({ status: schema.jobs.status })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, jobId))
        .then((rows) => rows[0]?.status === "canceled")
        .catch((readErr) => {
          request.log.warn({ err: readErr, jobId }, "canceled job status read failed");
          void reportError(markUpstreamError(readErr), {
            source: "http",
            route: request.routeOptions?.url,
            method: request.method,
            toolId,
            jobId,
          });
          return false;
        });
      if (wasCanceled) {
        return reply.status(422).send({ error: "Canceled", canceled: true });
      }
    }
    // Bad input the worker rejected answers with the status it would
    // have got from preValidate (#1742). The class doesn't survive the
    // queue, so the row the worker wrote is the authority.
    const row = await db
      .select({ status: schema.jobs.status, error: schema.jobs.error })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId))
      .then((rows) => rows[0] ?? null)
      .catch((readErr) => {
        request.log.warn({ err: readErr, jobId }, "failed job row read failed");
        void reportError(markUpstreamError(readErr), {
          source: "http",
          route: request.routeOptions?.url,
          method: request.method,
          toolId,
          jobId,
        });
        return null;
      });
    if (row?.status === "canceled") {
      return reply.status(422).send({ error: "Canceled", canceled: true });
    }
    const failure = row?.error ?? null;
    if (typeof failure?.httpStatus === "number") {
      if (failure.httpStatus >= 500) {
        request.log.error({ err, toolId }, "tool processing failed");
      } else {
        request.log.info({ err, toolId }, "tool rejected input");
      }
      const body: Record<string, unknown> = { error: failure.message };
      if (failure.details !== undefined) body.details = failure.details;
      if (failure.code) body.code = failure.code;
      return reply.status(failure.httpStatus).send(body);
    }
    if (failure === null) {
      throw markQueueEventsJobFailure(err);
    }
    // Keep the full error (incl. raw ffmpeg/tool stderr) in server logs,
    // but return only a user-safe detail to the client.
    request.log.error({ err, toolId }, "tool processing failed");
    const rawDetail =
      typeof failure?.message === "string" && failure.message.length > 0
        ? failure.message
        : err instanceof Error
          ? err.message
          : String(err);
    return reply.status(422).send({
      error: "Processing failed",
      details: friendlyError(rawDetail),
    });
  }
}
