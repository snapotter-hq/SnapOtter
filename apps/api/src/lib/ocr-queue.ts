import { SafeError } from "@snapotter/shared";

/**
 * The OCR routes could not add their job to the AI queue: Redis or the queue
 * behind it is unreachable. It is the operator's to fix but worth retrying, so
 * the 503 is thrown to the global handler (which reports it) carrying a stable
 * code, the way the storage faults do (#5836).
 *
 * `label` is "OCR" or "PDF OCR" so each route keeps the message it already
 * answered with. Both are constant, which is what SafeError requires.
 */
export function ocrQueueUnavailable(label: string, cause: unknown): SafeError {
  return new SafeError(`Failed to queue ${label}`, {
    kind: "operational",
    code: "OCR_QUEUE_FAILED",
    statusCode: 503,
    cause,
  });
}
