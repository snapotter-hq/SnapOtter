import { env } from "../config.js";
import { InputValidationError } from "../modality/contract.js";

const BYTES_PER_MB = 1024 * 1024;

/**
 * The input cap shared by the text conversion tools (yaml-json and
 * xml-to-csv). 0 lifts the conversion-specific cap; the shared upload limit
 * still bounds the request.
 */
export function assertConversionInputSize(buffer: Buffer): void {
  const limitMb = env.MAX_CONVERSION_INPUT_SIZE_MB;
  if (limitMb <= 0 || buffer.length <= limitMb * BYTES_PER_MB) return;
  throw new InputValidationError(
    `File too large for conversion (${limitMb} MB limit; set MAX_CONVERSION_INPUT_SIZE_MB, 0 for unlimited)`,
  );
}
