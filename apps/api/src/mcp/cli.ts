#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closeDb } from "../db/index.js";
import { normalizeServerBaseUrl } from "./backend.js";
import { createMcpServer, runStdioLoop } from "./server.js";
import { createHttpClientTransport } from "./stdio-transport.js";

export interface ParsedMcpCliConfig {
  baseUrl: string;
  apiKey?: string;
  requestTimeoutMs: number;
  usedDefaultUrl: boolean;
  help: boolean;
}

const DEFAULT_API_URL = "http://localhost:13490";

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function parseMcpCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): ParsedMcpCliConfig {
  let flagUrl: string | undefined;
  let flagApiKey: string | undefined;
  let flagTimeoutS: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--url") {
      flagUrl = argv[++i];
      if (!flagUrl) throw new Error("Missing value after --url");
    } else if (arg.startsWith("--url=")) {
      flagUrl = arg.slice("--url=".length);
    } else if (arg === "--api-key") {
      flagApiKey = argv[++i];
      if (!flagApiKey) throw new Error("Missing value after --api-key");
    } else if (arg.startsWith("--api-key=")) {
      flagApiKey = arg.slice("--api-key=".length);
    } else if (arg === "--request-timeout") {
      flagTimeoutS = argv[++i];
      if (!flagTimeoutS) throw new Error("Missing value after --request-timeout");
    } else if (arg.startsWith("--request-timeout=")) {
      flagTimeoutS = arg.slice("--request-timeout=".length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const configuredUrl =
    nonEmpty(flagUrl) ?? nonEmpty(env.SNAPOTTER_API_URL) ?? nonEmpty(env.SNAPOTTER_URL);
  const rawUrl = configuredUrl ?? DEFAULT_API_URL;
  const parsedUrl = normalizeServerBaseUrl(rawUrl);

  const apiKey = nonEmpty(flagApiKey) ?? nonEmpty(env.SNAPOTTER_API_KEY);

  const rawTimeout = nonEmpty(flagTimeoutS) ?? nonEmpty(env.SNAPOTTER_MCP_REQUEST_TIMEOUT_S);
  let requestTimeoutMs = 120_000;
  if (rawTimeout) {
    const seconds = Number(rawTimeout);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new Error(`Invalid request timeout "${rawTimeout}": expected positive seconds`);
    }
    requestTimeoutMs = Math.round(seconds * 1000);
  }

  return {
    baseUrl: parsedUrl.toString().replace(/\/+$/, ""),
    apiKey,
    requestTimeoutMs,
    usedDefaultUrl: configuredUrl === undefined,
    help,
  };
}

export async function runMcpCli(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  // Guard stdout against accidental console.log output from transitive modules.
  console.log = (...args: unknown[]) => {
    console.error(...args);
  };

  let config: ParsedMcpCliConfig;
  try {
    config = parseMcpCliArgs(argv, env);
  } catch (err) {
    process.stderr.write(`[snapotter-mcp] ${(err as Error).message}\n`);
    return 2;
  }

  if (config.help) {
    const helpLines = [
      "SnapOtter MCP stdio server",
      "",
      "Usage: pnpm --filter @snapotter/api mcp [--url <url>] [--api-key <si_...>] [--request-timeout <seconds>]",
      "",
      "Environment:",
      "  SNAPOTTER_API_URL   Base URL of the SnapOtter server (default: http://localhost:13490)",
      "  SNAPOTTER_API_KEY   API key (si_...) or bearer token",
      "",
    ];
    process.stderr.write(helpLines.join("\n"));
    return 0;
  }

  if (config.usedDefaultUrl) {
    process.stderr.write(`[snapotter-mcp] SNAPOTTER_API_URL not set; using ${config.baseUrl}\n`);
  }

  const transport = createHttpClientTransport({
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    cwd: process.cwd(),
    requestTimeoutMs: config.requestTimeoutMs,
  });
  const server = createMcpServer(transport);

  try {
    await runStdioLoop(server, {
      input: process.stdin,
      output: process.stdout,
      error: process.stderr,
    });
    return 0;
  } finally {
    await closeDb().catch(() => undefined);
  }
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  (() => {
    try {
      return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
      return false;
    }
  })();

if (isDirectEntry) {
  const exitCode = await runMcpCli();
  process.exit(exitCode);
}
