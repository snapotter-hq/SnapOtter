export interface Io {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: NodeJS.ProcessEnv;
  cwd: string;
}

/**
 * Human output goes to stderr so stdout stays machine-readable: without --json
 * the only thing on stdout is the saved file's path.
 */
export class Reporter {
  readonly isJson: boolean;
  readonly quiet: boolean;
  private lastPercent = -1;
  private lastStage = "";

  constructor(
    private readonly io: Io,
    json: boolean,
    quiet: boolean,
  ) {
    this.isJson = json;
    this.quiet = quiet;
  }

  info(message: string): void {
    if (this.isJson || this.quiet) return;
    this.io.stderr(`${message}\n`);
  }

  progress(percent: number, stage?: string): void {
    if (this.isJson || this.quiet) return;
    const rounded = Math.max(0, Math.min(100, Math.round(percent)));
    const nextStage = stage ?? "";
    if (rounded === this.lastPercent && nextStage === this.lastStage) return;
    this.lastPercent = rounded;
    this.lastStage = nextStage;
    const label = nextStage ? ` ${nextStage}` : "";
    this.io.stderr(`Processing ${rounded}%${label}\n`);
  }

  result(line: string): void {
    this.io.stdout(`${line}\n`);
  }

  jsonResult(value: unknown): void {
    this.io.stdout(`${JSON.stringify(value, null, 2)}\n`);
  }
}
