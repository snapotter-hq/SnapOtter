/**
 * Shared types and naming helpers for the BullMQ job system, plus the
 * saveMode and clientJobId multipart-field validation shared by tool-factory and the
 * hand-written tool routes.
 */

import { LIBRARY_SAVE_MODES, type LibrarySaveMode, type ToolUsedStep } from "@snapotter/shared";

/** The five processing pools that partition work by resource profile. */
export const POOLS = ["image", "media", "ai", "docs", "system"] as const;
export type Pool = (typeof POOLS)[number];

/** Whether a value names one of the processing pools. */
export function isPool(value: unknown): value is Pool {
  return typeof value === "string" && (POOLS as readonly string[]).includes(value);
}

/** Redis key prefix for all BullMQ data. */
export function bullPrefix(): string {
  return process.env.BULLMQ_PREFIX ?? "snapotter";
}

/** Canonical BullMQ queue name for a pool. */
export function queueName(pool: Pool): string {
  return `${bullPrefix()}-${pool}`;
}

/**
 * Queue for scheduled pipeline runs (#6378). Not a Pool: a run is a long
 * pipeline over a watch folder, so on the single-concurrency system queue it
 * held back batch finalizing, job reconciliation and the GDPR export.
 */
export const SCHEDULED_RUNS_QUEUE = "scheduled-runs";

export function scheduledRunsQueueName(): string {
  return `${bullPrefix()}-${SCHEDULED_RUNS_QUEUE}`;
}

/** Payload stored in each BullMQ job. */
export interface ToolJobData {
  jobId: string;
  toolId: string;
  userId: string | null;
  username?: string;
  requestIp?: string;
  requestId?: string;
  pool: Pool;
  inputRefs: string[];
  filename: string;
  settings: unknown;
  /**
   * When set, persisted to the DB row instead of settings. Use to strip
   * secrets the worker needs but should not persist (the worker reads
   * settings from BullMQ job data, never the DB row).
   */
  dbSettings?: Record<string, unknown>;
  /**
   * BullMQ attempts for this job, below the pool default. A job that consumes
   * one-shot inputs (the PDF editor save deletes its signing certificate)
   * must not be retried into a missing input. Not stored in the job payload.
   */
  maxAttempts?: number;
  fileId?: string;
  /** How to save the result to the library when fileId is set; defaults to "new". */
  saveMode?: LibrarySaveMode;
  clientJobId?: string;
  kind:
    | "tool"
    | "ai-tool"
    | "pipeline-step"
    | "pipeline-finalize"
    | "batch-child"
    | "batch-finalize";
  /**
   * Set on a job that is one stage of a tool's run rather than a run: the PDF
   * editor's inspect, OCR and signature reads. Its tool_used carries the step,
   * and it writes no TOOL_EXECUTED audit entry, so runs are not overcounted.
   */
  step?: ToolUsedStep;
  stepIndex?: number;
  totalSteps?: number;
  prevJobId?: string;
  parentId?: string;
  totalFiles?: number;
  fileIndex?: number;
  analyticsDistinctId?: string;
  _otel?: { traceparent: string; tracestate?: string };
}

/** Error message for the { error } 400 response when a multipart saveMode field has an unknown value. */
export const INVALID_SAVE_MODE_ERROR = 'Invalid saveMode (expected "new" or "overwrite")';

/**
 * Validate a client-supplied multipart saveMode field.
 * Returns undefined when the field was absent, null when the value is invalid.
 */
export function parseSaveModeField(raw: string | null): LibrarySaveMode | undefined | null {
  if (raw === null) return undefined;
  return (LIBRARY_SAVE_MODES as readonly string[]).includes(raw) ? (raw as LibrarySaveMode) : null;
}

/** Error message for the { error } 400 response when a multipart clientJobId field is malformed. */
export const INVALID_CLIENT_JOB_ID_ERROR =
  "Invalid clientJobId (expected 1-128 letters, digits, '_', '-' or '.', starting with a letter or digit, not all digits, no '..')";

// The batch routes also use the id as a BullMQ flow job id (no ':', not an
// integer) and as an object-key segment (VALID_KEY in lib/object-storage.ts:
// alphanumeric first character, no '..'), so the pattern is the intersection.
// openapi.yaml documents the same pattern on every clientJobId field.
export const CLIENT_JOB_ID_PATTERN = /^(?!\d+$)(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/**
 * Validate a client-supplied multipart clientJobId field. The value becomes a
 * jobs.id primary key, so control characters must not get through: Postgres
 * rejects a NUL byte in a text column, which surfaced as a 500 (#1329).
 * Returns undefined when the field was absent, null when the value is invalid.
 */
export function parseClientJobIdField(raw: string | null): string | undefined | null {
  if (raw === null) return undefined;
  return CLIENT_JOB_ID_PATTERN.test(raw) ? raw : null;
}

/** Result returned by a completed BullMQ job. */
export interface ToolJobResult {
  outputRefs: string[];
  filename: string;
  contentType: string;
  originalSize: number;
  processedSize: number;
  previewRef?: string;
  savedFileId?: string;
  autoSaveError?: string;
  /**
   * Non-fatal notices the tool wants the person to see beside the result: a
   * document conversion that refused remote images, say (#5699). Any tool can
   * return these without failing the job; they reach the result payload and
   * the client renders one line per entry.
   */
  warnings?: string[];
  resultPayload?: Record<string, unknown>;
  audited?: boolean;
}

/**
 * Sidecar object written next to a job's output so stranded-job reconciliation
 * can restore the tool's own `resultPayload` fields (such as `resizedTo`,
 * `targetKb`, and `targetMet`) when the worker's terminal DB write is lost (#1389).
 */
export const RESULT_PAYLOAD_FILENAME = ".result-payload.json";

export function resultPayloadKey(jobId: string): string {
  return `outputs/${jobId}/${RESULT_PAYLOAD_FILENAME}`;
}
