/**
 * Exit codes are part of the CLI contract. Scripts branch on them, so the set
 * stays small and documented in --help and README.md.
 */
export const EXIT = {
  ok: 0,
  unexpected: 1,
  usage: 2,
  config: 3,
  auth: 4,
  server: 5,
  jobFailed: 6,
  timeout: 7,
} as const;

export interface CliErrorDetails {
  status?: number;
  code?: string;
  jobId?: string;
}

export class CliError extends Error {
  readonly exitCode: number;
  readonly hint?: string;
  readonly details?: CliErrorDetails;

  constructor(
    message: string,
    exitCode: number = EXIT.unexpected,
    options: { hint?: string; details?: CliErrorDetails } = {},
  ) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.hint = options.hint;
    this.details = options.details;
  }
}

/** A 401 or 403 from the server, or a missing key before the request. */
export function authError(message: string): CliError {
  return new CliError(message, EXIT.auth, {
    hint: "Create an API key in SnapOtter under Settings > API Keys, then run `snapotter config set --api-key <key>`.",
  });
}

export function usageError(message: string, hint?: string): CliError {
  return new CliError(message, EXIT.usage, { hint });
}

export function configError(message: string, hint?: string): CliError {
  return new CliError(message, EXIT.config, { hint });
}
