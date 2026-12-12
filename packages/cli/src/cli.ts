import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { findTool, listTools, requireTool } from "./catalog.js";
import { SnapotterClient } from "./client.js";
import {
  type ClientConfig,
  type ConfigFlags,
  normalizeUrl,
  readConfigFile,
  redactKey,
  resolveClientConfig,
  resolveConfigPath,
  saveConfigFile,
} from "./config.js";
import { CliError, EXIT, usageError } from "./errors.js";
import { type Io, Reporter } from "./reporter.js";

const DEFAULT_TIMEOUT_S = 300;
const DEFAULT_REQUEST_TIMEOUT_S = 120;
const SECTIONS = ["image", "video", "audio", "pdf", "files"] as const;
const SAVE_MODES = ["new", "overwrite"] as const;

const OPTIONS = {
  json: { type: "boolean", default: false },
  quiet: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
  version: { type: "boolean", default: false },
  url: { type: "string" },
  "api-key": { type: "string" },
  config: { type: "string" },
  timeout: { type: "string" },
  "request-timeout": { type: "string" },
  output: { type: "string", short: "o" },
  settings: { type: "string", short: "s" },
  path: { type: "string" },
  "save-mode": { type: "string" },
  force: { type: "boolean", default: false },
  wait: { type: "boolean", default: false },
  section: { type: "string" },
  pipeline: { type: "string" },
} as const;

type Values = {
  json: boolean;
  quiet: boolean;
  help: boolean;
  version: boolean;
  url?: string;
  "api-key"?: string;
  config?: string;
  timeout?: string;
  "request-timeout"?: string;
  output?: string;
  settings?: string;
  path?: string;
  "save-mode"?: string;
  force: boolean;
  wait: boolean;
  section?: string;
  pipeline?: string;
};

interface Flags {
  values: Values;
  positionals: string[];
}

export async function runCli(argv: string[], io: Io): Promise<number> {
  let json = false;
  try {
    const flags = parseFlags(argv);
    json = flags.values.json;
    const reporter = new Reporter(io, json, flags.values.quiet);

    if (flags.values.version) {
      reporter.result(version());
      return EXIT.ok;
    }
    if (flags.values.help || flags.positionals.length === 0) {
      io.stdout(HELP);
      return EXIT.ok;
    }

    const [command, ...rest] = flags.positionals;
    switch (command) {
      case "config":
        return configCommand(flags, rest, reporter, io);
      case "tools":
        return toolsCommand(flags, reporter);
      case "run":
        return await runCommand(flags, rest, reporter, io);
      case "job":
        return await jobCommand(flags, rest, reporter, io);
      default: {
        const tool = findTool(command);
        if (tool) return await runCommand(flags, flags.positionals, reporter, io);
        throw usageError(`Unknown command "${command}".`, "Run `snapotter --help`.");
      }
    }
  } catch (err) {
    return reportError(err, io, json);
  }
}

function parseFlags(argv: string[]): Flags {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    return { values: values as Values, positionals };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS")) {
      throw usageError((err as Error).message);
    }
    throw err;
  }
}

function configCommand(flags: Flags, rest: string[], reporter: Reporter, io: Io): number {
  const sub = rest[0];
  const path = resolveConfigPath(configFlags(flags), io.env);
  switch (sub) {
    case "set": {
      const update: ConfigFlags = {};
      if (flags.values.url !== undefined) update.url = normalizeUrl(flags.values.url);
      if (flags.values["api-key"] !== undefined) {
        if (flags.values["api-key"].trim().length === 0) {
          throw usageError("--api-key must not be empty.");
        }
        update.apiKey = flags.values["api-key"].trim();
      }
      if (update.url === undefined && update.apiKey === undefined) {
        throw usageError("Nothing to set.", "Pass --url and/or --api-key.");
      }
      saveConfigFile(path, update);
      const saved = readConfigFile(path);
      reporter.info(`Wrote ${path}`);
      if (reporter.isJson) {
        reporter.jsonResult({
          path,
          url: saved.url ?? null,
          apiKey: saved.apiKey ? redactKey(saved.apiKey) : null,
        });
      } else {
        io.stdout(`url      ${saved.url ?? "(not set)"}\n`);
        io.stdout(`api key  ${saved.apiKey ? redactKey(saved.apiKey) : "(not set)"}\n`);
        io.stdout(`file     ${path}\n`);
      }
      return EXIT.ok;
    }
    case "show": {
      const file = readConfigFile(path);
      const url = flags.values.url ?? envValue(io.env, "SNAPOTTER_URL") ?? file.url;
      const apiKey =
        flags.values["api-key"] ?? envValue(io.env, "SNAPOTTER_API_KEY") ?? file.apiKey;
      if (reporter.isJson) {
        reporter.jsonResult({
          path,
          url: url ?? null,
          apiKey: apiKey ? redactKey(apiKey) : null,
        });
      } else {
        io.stdout(`url      ${url ?? "(not set)"}\n`);
        io.stdout(`api key  ${apiKey ? redactKey(apiKey) : "(not set)"}\n`);
        io.stdout(`file     ${path}\n`);
      }
      return EXIT.ok;
    }
    case "path":
      reporter.result(path);
      return EXIT.ok;
    default:
      throw usageError("Unknown config command.", "Use `snapotter config set`, `show`, or `path`.");
  }
}

function toolsCommand(flags: Flags, reporter: Reporter): number {
  const section = flags.values.section;
  if (section && !(SECTIONS as readonly string[]).includes(section)) {
    throw usageError(`Unknown section "${section}".`, `Use one of: ${SECTIONS.join(", ")}.`);
  }
  const tools = listTools(section);
  if (reporter.isJson) {
    reporter.jsonResult(tools);
    return EXIT.ok;
  }
  let current = "";
  for (const tool of tools) {
    if (tool.section !== current) {
      if (current) reporter.result("");
      current = tool.section;
      reporter.result(current.toUpperCase());
    }
    reporter.result(`  ${tool.id.padEnd(28)} ${tool.name}`);
  }
  return EXIT.ok;
}

async function runCommand(
  flags: Flags,
  args: string[],
  reporter: Reporter,
  io: Io,
): Promise<number> {
  const timeoutMs = seconds(flags.values.timeout, "--timeout", DEFAULT_TIMEOUT_S) * 1000;
  const requestTimeoutMs =
    seconds(flags.values["request-timeout"], "--request-timeout", DEFAULT_REQUEST_TIMEOUT_S) * 1000;
  const saveMode = parseSaveMode(flags.values["save-mode"]);

  let toolId: string | undefined;
  let inputs: string[];
  let pipeline: unknown;
  let toolLabel: string;
  let apiPath: string | undefined;

  if (flags.values.pipeline !== undefined) {
    if (flags.values.path !== undefined) {
      throw usageError("--pipeline and --path cannot be combined.");
    }
    pipeline = parseJsonArgument(flags.values.pipeline, "--pipeline", io.cwd);
    if (args.length === 0) throw usageError("No input file given.");
    inputs = args;
    toolLabel = "pipeline";
  } else {
    if (flags.values.path !== undefined) {
      apiPath = normalizeApiPath(flags.values.path);
      inputs = args;
      toolLabel = apiPath;
    } else {
      toolId = args[0];
      if (!toolId) throw usageError("No tool given.", "Usage: snapotter run <tool> <file>...");
      inputs = args.slice(1);
      toolLabel = toolId;
    }
    if (inputs.length === 0) throw usageError("No input file given.");
  }

  const tool = toolId ? requireTool(toolId) : undefined;
  const settings = parseJsonArgument(flags.values.settings ?? "{}", "--settings", io.cwd);
  const config = resolveClientConfig(configFlags(flags), io.env);
  const client = buildClient(config, requestTimeoutMs);
  const inputPaths = inputs.map((input) => resolve(io.cwd, input));
  reporter.info(`Running ${toolLabel}`);

  const result = tool
    ? await client.executeTool(tool, {
        inputs: inputPaths,
        settings,
        saveMode,
        reporter,
        timeoutMs,
      })
    : pipeline !== undefined
      ? await client.executePipeline(pipeline, {
          inputs: inputPaths,
          saveMode,
          reporter,
          timeoutMs,
        })
      : await client.executePath(apiPath as string, {
          inputs: inputPaths,
          settings,
          saveMode,
          reporter,
          timeoutMs,
        });

  const saved =
    result.downloadUrl !== undefined
      ? await client.download(result.downloadUrl, {
          output: flags.values.output,
          force: flags.values.force,
          cwd: io.cwd,
        })
      : undefined;

  if (reporter.isJson) {
    reporter.jsonResult({
      jobId: result.jobId,
      status: "completed",
      output: saved?.path ?? null,
      bytes: saved?.bytes ?? null,
      downloadUrl: result.downloadUrl ?? null,
      warnings: result.payload.warnings ?? null,
      result: result.payload,
    });
  } else if (saved) {
    reporter.result(saved.path);
    reporter.info(`Saved ${saved.path} (${formatBytes(saved.bytes)})`);
  } else {
    reporter.result(`Job ${result.jobId} completed. This tool returns data, not a file.`);
    reporter.info("Re-run with --json to read the result payload.");
  }
  return EXIT.ok;
}

async function jobCommand(
  flags: Flags,
  args: string[],
  reporter: Reporter,
  io: Io,
): Promise<number> {
  const jobId = args[0];
  if (!jobId)
    throw usageError("No job id given.", "Usage: snapotter job <jobId> [--wait] [--output <file>]");
  const timeoutMs = seconds(flags.values.timeout, "--timeout", DEFAULT_TIMEOUT_S) * 1000;
  const requestTimeoutMs =
    seconds(flags.values["request-timeout"], "--request-timeout", DEFAULT_REQUEST_TIMEOUT_S) * 1000;
  const config = resolveClientConfig(configFlags(flags), io.env);
  const client = buildClient(config, requestTimeoutMs);

  let job = await client.getJob(jobId);
  let downloadUrl: string | undefined;
  if (flags.values.wait) {
    const settled = await client.waitForJob(jobId, reporter, timeoutMs, job);
    downloadUrl = settled.downloadUrl;
    job = await client.getJob(jobId);
  } else {
    downloadUrl = job.result?.downloadUrl;
    if (job.status === "failed" || job.status === "canceled") {
      throw new CliError(job.error?.message ?? `Job ${jobId} ${job.status}.`, EXIT.jobFailed, {
        details: { code: job.error?.code, jobId },
      });
    }
    if (flags.values.output !== undefined && job.status !== "completed") {
      throw usageError(
        `Job ${jobId} is ${job.status}, so there is nothing to download yet.`,
        "Pass --wait to follow it to completion.",
      );
    }
  }

  let saved: { path: string; bytes: number } | undefined;
  if (flags.values.output !== undefined && downloadUrl) {
    saved = await client.download(downloadUrl, {
      output: flags.values.output,
      force: flags.values.force,
      cwd: io.cwd,
    });
  }

  if (reporter.isJson) {
    reporter.jsonResult({ ...job, ...(saved ? { output: saved.path, bytes: saved.bytes } : {}) });
  } else {
    reporter.result(`status    ${job.status}`);
    const percent = job.progress?.percent;
    if (percent !== undefined) reporter.result(`progress  ${Math.round(percent)}%`);
    if (saved) reporter.result(saved.path);
    else if (downloadUrl) reporter.result(`${config.url}${downloadUrl}`);
  }
  return EXIT.ok;
}

function buildClient(config: ClientConfig, requestTimeoutMs: number): SnapotterClient {
  return new SnapotterClient({
    baseUrl: config.url,
    apiKey: config.apiKey,
    requestTimeoutMs,
  });
}

function configFlags(flags: Flags): ConfigFlags {
  return {
    url: flags.values.url,
    apiKey: flags.values["api-key"],
    config: flags.values.config,
  };
}

function seconds(raw: string | undefined, flag: string, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw usageError(`${flag} must be a positive number of seconds.`);
  }
  return value;
}

function parseSaveMode(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (!(SAVE_MODES as readonly string[]).includes(raw)) {
    throw usageError(`--save-mode must be one of: ${SAVE_MODES.join(", ")}.`);
  }
  return raw;
}

/** `--settings '{...}'` or `--settings @file.json`, resolved against the cwd. */
function parseJsonArgument(raw: string, flag: string, cwd: string): unknown {
  let text = raw;
  if (raw.startsWith("@")) {
    const path = raw.slice(1);
    try {
      text = readFileSync(resolve(cwd, path), "utf8");
    } catch (err) {
      throw usageError(`Could not read ${flag} file "${path}": ${(err as Error).message}`);
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw usageError(`${flag} is not valid JSON.`, `Pass inline JSON or @path/to/file.json.`);
  }
}

function normalizeApiPath(raw: string): string {
  const value = raw.trim();
  if (value.startsWith("/api/")) return value;
  if (value.startsWith("/")) return `/api/v1/tools${value}`;
  return `/api/v1/tools/${value}`;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function reportError(err: unknown, io: Io, json: boolean): number {
  if (err instanceof CliError) {
    if (json) {
      io.stdout(
        `${JSON.stringify(
          {
            error: {
              message: err.message,
              exitCode: err.exitCode,
              ...(err.details ?? {}),
              ...(err.hint ? { hint: err.hint } : {}),
            },
          },
          null,
          2,
        )}\n`,
      );
    } else {
      io.stderr(`snapotter: ${err.message}\n`);
      if (err.hint) io.stderr(`${err.hint}\n`);
    }
    return err.exitCode;
  }
  const message = err instanceof Error ? err.message : String(err);
  if (json) {
    io.stdout(`${JSON.stringify({ error: { message, exitCode: EXIT.unexpected } }, null, 2)}\n`);
  } else {
    io.stderr(`snapotter: ${message}\n`);
    if (io.env.SNAPOTTER_DEBUG === "1" && err instanceof Error && err.stack) {
      io.stderr(`${err.stack}\n`);
    }
  }
  return EXIT.unexpected;
}

export const HELP = `snapotter - run SnapOtter tools from the terminal

Usage:
  snapotter <tool> <file>... [options]        Shorthand for "run"
  snapotter run <tool> <file>... [options]
  snapotter run --pipeline <json|@file> <file>...
  snapotter job <jobId> [--wait] [-o <file>]
  snapotter tools [--section <section>] [--json]
  snapotter config set --url <url> [--api-key <key>]
  snapotter config show | config path

Tool options:
  -s, --settings <json|@file>  Settings JSON for the tool (default: {})
      --save-mode <mode>       Library save mode: new or overwrite
  -o, --output <path>          Write the result here instead of the cwd
      --force                  Overwrite an existing output file
      --path <path>            Raw API path, for a tool this build doesn't know

Job options:
      --wait                   Follow the job to completion
      --timeout <seconds>      How long to follow a job (default: ${DEFAULT_TIMEOUT_S})
      --request-timeout <s>    Per-request timeout (default: ${DEFAULT_REQUEST_TIMEOUT_S})

Output:
      --json                   Print one JSON object on stdout
      --quiet                  Suppress progress messages on stderr

Connection:
      --url <url>              Server base URL (overrides SNAPOTTER_URL)
      --api-key <key>          API key or session token (overrides SNAPOTTER_API_KEY)
      --config <path>          Config file (overrides SNAPOTTER_CONFIG)

With no --output, the result is written to the current directory. The saved
path is the only thing on stdout unless --json is set; progress goes to stderr.

Exit codes:
  0  success
  1  unexpected error
  2  usage error
  3  configuration error (missing URL or API key)
  4  authentication failed
  5  server or network error
  6  the job failed or was canceled
  7  timed out following the job

Examples:
  snapotter config set --url http://localhost:1349 --api-key si_...
  snapotter resize photo.jpg -s '{"width":800}' -o small.jpg
  snapotter run compress photo.jpg --settings @settings.json
  snapotter run --pipeline '{"steps":[{"toolId":"resize","settings":{"width":1200}},{"toolId":"compress","settings":{"quality":80}}]}' photo.jpg
  snapotter job 6f1c... --wait -o result.png
`;
