import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { mimeForExt } from "@snapotter/shared";
import { sanitizeFilename } from "../lib/filename.js";
import {
  type LoadedInputFile,
  type McpApiTransport,
  McpToolCallError,
  normalizeServerBaseUrl,
  parseJsonResponse,
  resolveApiUrl,
} from "./backend.js";

/**
 * Local filesystem helpers and outbound HTTP client transport used exclusively
 * by the local stdio MCP CLI (`apps/api/src/mcp/cli.ts`). Keeping these out of
 * the Fastify HTTP `/api/v1/mcp` module graph guarantees remote HTTP callers
 * never reach local filesystem operations.
 */

export async function readStdioLocalInputFile(
  filePath: string,
  cwd: string,
): Promise<LoadedInputFile> {
  const resolved = resolve(cwd, filePath);
  let buffer: Buffer;
  try {
    buffer = await readFile(resolved);
  } catch (err) {
    const errCode = (err as NodeJS.ErrnoException)?.code;
    if (errCode === "ENOENT") {
      throw new McpToolCallError(`Local file not found: ${filePath}`, {
        code: "NOT_FOUND",
        status: 404,
      });
    }
    throw new McpToolCallError(
      `Could not read local file "${filePath}": ${(err as Error).message}`,
      { code: "VALIDATION_ERROR", status: 400 },
    );
  }
  if (buffer.length === 0) {
    throw new McpToolCallError(`Local file is empty: ${filePath}`, {
      code: "VALIDATION_ERROR",
      status: 400,
    });
  }
  const filename = sanitizeFilename(basename(resolved));
  const ext = extname(filename).toLowerCase().replace(/^\./, "");
  return {
    filename,
    contentType: ext ? mimeForExt(ext) : "application/octet-stream",
    buffer,
  };
}

export async function writeStdioLocalOutputFile(
  outputPath: string,
  fallbackFilename: string,
  bytes: Buffer,
  cwd: string,
): Promise<{ path: string; bytes: number }> {
  const baseTarget = resolve(cwd, outputPath);
  const existing = await stat(baseTarget).catch(() => null);
  const finalPath = existing?.isDirectory()
    ? resolve(baseTarget, sanitizeFilename(basename(fallbackFilename)))
    : baseTarget;

  await mkdir(dirname(finalPath), { recursive: true });
  const tempPath = `${finalPath}.part-${randomUUID()}`;
  try {
    await writeFile(tempPath, bytes);
    await rename(tempPath, finalPath);
  } catch (err) {
    await unlink(tempPath).catch(() => undefined);
    throw new McpToolCallError(
      `Could not save output to "${outputPath}": ${(err as Error).message}`,
      { code: "INTERNAL_ERROR", status: 500 },
    );
  }
  return { path: finalPath, bytes: bytes.length };
}

export interface HttpClientTransportOptions {
  baseUrl: string;
  apiKey?: string;
  cwd?: string;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Create the remote HTTP client transport used by the local stdio MCP CLI.
 */
export function createHttpClientTransport(opts: HttpClientTransportOptions): McpApiTransport {
  const base = normalizeServerBaseUrl(opts.baseUrl);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const requestTimeoutMs = opts.requestTimeoutMs ?? 120_000;
  const cwd = opts.cwd ?? process.cwd();
  let cachedInstalledBundles: Map<string, boolean> | null = null;
  let cachedAt = 0;

  const transport: McpApiTransport = {
    mode: "stdio",
    baseUrl: base.toString().replace(/\/+$/, ""),
    readLocalFile: (filePath) => readStdioLocalInputFile(filePath, cwd),
    writeLocalFile: (outputPath, fallbackFilename, bytes) =>
      writeStdioLocalOutputFile(outputPath, fallbackFilename, bytes, cwd),
    async request({ method, path, headers: extraHeaders, body }) {
      const target = resolveApiUrl(base, path);
      const headers = new Headers(extraHeaders);
      // Only send credentials to the configured SnapOtter server origin.
      if (opts.apiKey && target.origin === base.origin) {
        headers.set("authorization", `Bearer ${opts.apiKey}`);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
      try {
        const res = await fetchImpl(target, {
          method,
          headers,
          body:
            body === undefined ? undefined : typeof body === "string" ? body : new Uint8Array(body),
          signal: controller.signal,
        });
        const arrayBuf = await res.arrayBuffer();
        return {
          status: res.status,
          headers: res.headers,
          body: Buffer.from(arrayBuf),
        };
      } catch (err) {
        if (controller.signal.aborted) {
          throw new McpToolCallError(
            `Request to ${target.origin} timed out after ${Math.round(requestTimeoutMs / 1000)}s`,
            { code: "PROCESSING_TIMEOUT", status: 422, cause: err },
          );
        }
        throw new McpToolCallError(
          `Could not reach SnapOtter API at ${target.origin}: ${(err as Error).message}`,
          { code: "SERVICE_UNAVAILABLE", status: 503, cause: err },
        );
      } finally {
        clearTimeout(timer);
      }
    },
    async isBundleInstalled(bundleId: string) {
      const now = Date.now();
      if (!cachedInstalledBundles || now - cachedAt > 30_000) {
        try {
          const res = await transport.request({ method: "GET", path: "/api/v1/features" });
          if (res.status === 200) {
            const payload = parseJsonResponse<{
              bundles?: Array<{ id: string; status: string }>;
            }>(res);
            const map = new Map<string, boolean>();
            for (const b of payload.bundles ?? []) {
              map.set(b.id, b.status === "installed");
            }
            cachedInstalledBundles = map;
            cachedAt = now;
          }
        } catch {
          return null;
        }
      }
      return cachedInstalledBundles?.get(bundleId) ?? null;
    },
  };

  return transport;
}
