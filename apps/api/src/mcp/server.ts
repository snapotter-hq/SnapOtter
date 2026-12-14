import { basename, extname } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { APP_VERSION, apiToolPath, MODALITIES, mimeForExt, SECTIONS } from "@snapotter/shared";
import { z } from "zod";
import {
  buildMultipartBody,
  DEFAULT_JOB_WAIT_TIMEOUT_MS,
  fetchUrlInputSafely,
  type LoadedInputFile,
  MAX_JOB_WAIT_TIMEOUT_MS,
  type McpApiResponse,
  type McpApiTransport,
  McpToolCallError,
  type MultipartFilePart,
  parseJsonResponse,
  pollJobViaApi,
  resolveApiUrl,
} from "./backend.js";
import {
  describeCatalogTool,
  findCatalogTool,
  JSON_BODY_NO_FILE_TOOLS,
  listCatalogTools,
} from "./catalog.js";

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
const LATEST_MCP_PROTOCOL_VERSION = SUPPORTED_MCP_PROTOCOL_VERSIONS[0];
const MAX_BATCH_REQUESTS = 32;
const MAX_INPUT_FILES = 100;
const MAX_INLINE_TEXT_BYTES = 64 * 1024;

export type JsonRpcId = string | number | null;

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

function jsonRpcError(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcError {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

function toolSuccess(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toolFailure(err: unknown) {
  if (err instanceof McpToolCallError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: err.message,
              ...(err.code ? { code: err.code } : {}),
              ...(err.reason ? { reason: err.reason } : {}),
              ...(err.status !== undefined ? { status: err.status } : {}),
              ...(err.details !== undefined ? { details: err.details } : {}),
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}

function buildMcpToolDefinitions(mode: "http" | "stdio"): McpToolDefinition[] {
  const isStdio = mode === "stdio";
  const modalityIds = MODALITIES.map((m) => m.id);
  const sectionIds = SECTIONS.map((s) => s.id);

  return [
    {
      name: "snapotter_list_tools",
      description:
        "Search and filter SnapOtter's tool catalog by modality, section, category, or keyword query, returning concise metadata without loading every tool's full schema. Call snapotter_describe_tool next to inspect settings.",
      inputSchema: {
        type: "object",
        properties: {
          modality: {
            type: "string",
            enum: modalityIds,
            description: "Filter by processing modality (image, video, audio, document, file).",
          },
          section: {
            type: "string",
            enum: sectionIds,
            description: "Filter by catalog section (image, video, audio, pdf, files).",
          },
          category: {
            type: "string",
            description:
              "Filter by tool category slug (for example essentials, pdf-organize, video-convert).",
          },
          query: {
            type: "string",
            description:
              "Search keywords matched against tool ID, name, description, category, and input extensions.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 300,
            description: "Maximum number of matching tools to return.",
          },
          offset: {
            type: "integer",
            minimum: 0,
            description: "Pagination offset (default 0).",
          },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "snapotter_describe_tool",
      description:
        "Inspect full catalog metadata, accepted input extensions, execution hint, AI bundle install requirement and status, and the JSON Schema of settings for a specific SnapOtter toolId.",
      inputSchema: {
        type: "object",
        properties: {
          toolId: {
            type: "string",
            minLength: 1,
            description:
              "The SnapOtter tool ID (for example resize, compress-pdf, transcribe-audio).",
          },
        },
        required: ["toolId"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "snapotter_run_tool",
      description: isStdio
        ? "Run a SnapOtter tool by toolId on a local filePath, a persistent library fileId, or an http/https url. Handles multipart uploads, waits for 202 async queued jobs to finish, and optionally saves the result to outputPath or the persistent file library."
        : "Run a SnapOtter tool by toolId on a persistent library fileId or an http/https url. Handles multipart uploads, waits for 202 async queued jobs to finish, and optionally saves the result to the persistent file library.",
      inputSchema: {
        type: "object",
        properties: {
          toolId: {
            type: "string",
            minLength: 1,
            description: "The SnapOtter tool ID to execute.",
          },
          settings: {
            type: "object",
            description:
              "Tool-specific settings object matching snapotter_describe_tool's settingsSchema.",
          },
          fileId: {
            type: "string",
            description: "Input file ID from SnapOtter's persistent file library.",
          },
          fileIds: {
            type: "array",
            items: { type: "string" },
            description:
              "Multiple library file IDs for multi-input tools (such as merge-pdf or create-zip).",
          },
          url: {
            type: "string",
            description: "Public http:// or https:// URL to fetch safely as tool input.",
          },
          urls: {
            type: "array",
            items: { type: "string" },
            description: "Multiple public http:// or https:// URLs for multi-input tools.",
          },
          ...(isStdio
            ? {
                filePath: {
                  type: "string",
                  description: "Local filesystem path to upload (stdio CLI mode only).",
                },
                filePaths: {
                  type: "array",
                  items: { type: "string" },
                  description:
                    "Multiple local filesystem paths for multi-input tools (stdio CLI mode only).",
                },
                outputPath: {
                  type: "string",
                  description:
                    "Optional local file or directory path to write the processed output to (stdio CLI mode only).",
                },
              }
            : {}),
          saveToLibrary: {
            type: "boolean",
            description:
              "When true, persist the processed output into SnapOtter's file library and return savedFileId.",
          },
          timeoutMs: {
            type: "integer",
            minimum: 1000,
            maximum: MAX_JOB_WAIT_TIMEOUT_MS,
            description:
              "Maximum time in milliseconds to wait for an async 202 job to complete (default 300000).",
          },
        },
        required: ["toolId"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    {
      name: "snapotter_list_files",
      description:
        "List or search files stored in SnapOtter's persistent file library (/api/v1/files).",
      inputSchema: {
        type: "object",
        properties: {
          search: {
            type: "string",
            description: "Optional substring search on original filename.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 200,
            description: "Maximum number of files to return (default 50).",
          },
          offset: {
            type: "integer",
            minimum: 0,
            description: "Pagination offset (default 0).",
          },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "snapotter_upload_file",
      description: isStdio
        ? "Upload a file into SnapOtter's persistent file library from a local filePath or a public http/https url, returning the new fileId."
        : "Upload a file into SnapOtter's persistent file library from a public http/https url, returning the new fileId.",
      inputSchema: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description:
              "Public http:// or https:// URL to fetch safely and store in the file library.",
          },
          ...(isStdio
            ? {
                filePath: {
                  type: "string",
                  description:
                    "Local filesystem path to upload into the file library (stdio CLI mode only).",
                },
              }
            : {}),
          filename: {
            type: "string",
            description: "Optional filename override when uploading from a URL.",
          },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    {
      name: "snapotter_list_pipelines",
      description:
        "List saved multi-step pipelines (/api/v1/pipeline/list) accessible to the authenticated user.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Optional search term matched against pipeline name or description.",
          },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: "snapotter_run_pipeline",
      description: isStdio
        ? "Run a saved SnapOtter pipeline by pipelineId on a library fileId, a local filePath, or an http/https url, waiting for 202 async completion."
        : "Run a saved SnapOtter pipeline by pipelineId on a library fileId or an http/https url, waiting for 202 async completion.",
      inputSchema: {
        type: "object",
        properties: {
          pipelineId: {
            type: "string",
            minLength: 1,
            description: "ID of the saved pipeline from snapotter_list_pipelines.",
          },
          fileId: {
            type: "string",
            description: "Input file ID from SnapOtter's persistent file library.",
          },
          url: {
            type: "string",
            description: "Public http:// or https:// URL to fetch safely as pipeline input.",
          },
          ...(isStdio
            ? {
                filePath: {
                  type: "string",
                  description: "Local filesystem path to process (stdio CLI mode only).",
                },
                outputPath: {
                  type: "string",
                  description:
                    "Optional local file or directory path to write the output to (stdio CLI mode only).",
                },
              }
            : {}),
          saveToLibrary: {
            type: "boolean",
            description:
              "When true, persist the pipeline output into SnapOtter's file library and return savedFileId.",
          },
          timeoutMs: {
            type: "integer",
            minimum: 1000,
            maximum: MAX_JOB_WAIT_TIMEOUT_MS,
            description:
              "Maximum time in milliseconds to wait for async pipeline completion (default 300000).",
          },
        },
        required: ["pipelineId"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
  ];
}

const listToolsArgsSchema = z.object({
  modality: z.enum(["image", "video", "audio", "document", "file"]).optional(),
  section: z.enum(["image", "video", "audio", "pdf", "files"]).optional(),
  category: z.string().optional(),
  query: z.string().optional(),
  limit: z.number().int().min(1).max(300).optional(),
  offset: z.number().int().min(0).optional(),
});

const describeToolArgsSchema = z.object({
  toolId: z.string().trim().min(1),
});

const runToolArgsSchema = z.object({
  toolId: z.string().trim().min(1),
  settings: z.record(z.unknown()).optional(),
  fileId: z.string().trim().min(1).optional(),
  fileIds: z.array(z.string().trim().min(1)).optional(),
  url: z.string().trim().min(1).optional(),
  urls: z.array(z.string().trim().min(1)).optional(),
  filePath: z.string().trim().min(1).optional(),
  filePaths: z.array(z.string().trim().min(1)).optional(),
  outputPath: z.string().trim().min(1).optional(),
  saveToLibrary: z.boolean().optional(),
  timeoutMs: z.number().int().min(1000).max(MAX_JOB_WAIT_TIMEOUT_MS).optional(),
});

const listFilesArgsSchema = z.object({
  search: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).optional(),
});

const uploadFileArgsSchema = z.object({
  url: z.string().trim().min(1).optional(),
  filePath: z.string().trim().min(1).optional(),
  filename: z.string().trim().min(1).max(200).optional(),
});

const listPipelinesArgsSchema = z.object({
  query: z.string().optional(),
});

const runPipelineArgsSchema = z.object({
  pipelineId: z.string().trim().min(1),
  fileId: z.string().trim().min(1).optional(),
  url: z.string().trim().min(1).optional(),
  filePath: z.string().trim().min(1).optional(),
  outputPath: z.string().trim().min(1).optional(),
  saveToLibrary: z.boolean().optional(),
  timeoutMs: z.number().int().min(1000).max(MAX_JOB_WAIT_TIMEOUT_MS).optional(),
});

function assertNoLocalPathsOnHttp(mode: "http" | "stdio", rawArgs: Record<string, unknown>): void {
  if (mode !== "http") return;
  if (
    rawArgs.filePath !== undefined ||
    rawArgs.filePaths !== undefined ||
    rawArgs.outputPath !== undefined
  ) {
    throw new McpToolCallError(
      "Local filesystem paths (filePath, filePaths, outputPath) are forbidden on the HTTP /api/v1/mcp endpoint. Use a persistent library fileId or a public http/https url instead, or run the local stdio MCP CLI.",
      { code: "VALIDATION_ERROR", reason: "local_path_forbidden", status: 400 },
    );
  }
}

async function readTransportLocalFile(
  transport: McpApiTransport,
  filePath: string,
): Promise<LoadedInputFile> {
  if (transport.mode !== "stdio" || !transport.readLocalFile) {
    throw new McpToolCallError(
      "Local filesystem paths are only allowed in local stdio CLI mode, not over the HTTP /api/v1/mcp endpoint.",
      { code: "VALIDATION_ERROR", reason: "local_path_forbidden", status: 400 },
    );
  }
  return transport.readLocalFile(filePath);
}

async function writeTransportLocalFile(
  transport: McpApiTransport,
  outputPath: string,
  fallbackFilename: string,
  bytes: Buffer,
): Promise<{ path: string; bytes: number }> {
  if (transport.mode !== "stdio" || !transport.writeLocalFile) {
    throw new McpToolCallError(
      "Local outputPath is only allowed in local stdio CLI mode, not over the HTTP /api/v1/mcp endpoint.",
      { code: "VALIDATION_ERROR", reason: "local_path_forbidden", status: 400 },
    );
  }
  return transport.writeLocalFile(outputPath, fallbackFilename, bytes);
}

function isInlineTextMime(mime: string): boolean {
  const clean = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  return (
    clean.startsWith("text/") ||
    clean === "application/json" ||
    clean === "application/xml" ||
    clean === "application/x-subrip" ||
    clean === "application/sql" ||
    clean === "application/x-yaml"
  );
}

function filenameFromDownloadUrl(downloadUrl: string): string {
  const raw = downloadUrl.split("?")[0]?.split("/").filter(Boolean).pop() ?? "output";
  try {
    return basename(decodeURIComponent(raw)) || "output";
  } catch {
    return basename(raw) || "output";
  }
}

async function fetchLibraryFileInput(
  transport: McpApiTransport,
  fileId: string,
): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
  const metaRes = await transport.request({
    method: "GET",
    path: `/api/v1/files/${encodeURIComponent(fileId)}`,
  });
  const meta = parseJsonResponse<{
    file: { id: string; originalName: string; mimeType: string; size: number };
  }>(metaRes);

  const dlRes = await transport.request({
    method: "GET",
    path: `/api/v1/files/${encodeURIComponent(fileId)}/download`,
  });
  if (dlRes.status >= 400) {
    parseJsonResponse(dlRes);
  }

  return {
    filename: meta.file.originalName,
    contentType: meta.file.mimeType || "application/octet-stream",
    buffer: dlRes.body,
  };
}

async function resolveInputParts(
  transport: McpApiTransport,
  spec: {
    fileId?: string;
    fileIds?: string[];
    url?: string;
    urls?: string[];
    filePath?: string;
    filePaths?: string[];
  },
): Promise<{ parts: MultipartFilePart[]; singleLibraryFileId?: string }> {
  const fileIds = [...(spec.fileId ? [spec.fileId] : []), ...(spec.fileIds ?? [])];
  const urls = [...(spec.url ? [spec.url] : []), ...(spec.urls ?? [])];
  const filePaths = [...(spec.filePath ? [spec.filePath] : []), ...(spec.filePaths ?? [])];

  const totalCount = fileIds.length + urls.length + filePaths.length;
  if (totalCount > MAX_INPUT_FILES) {
    throw new McpToolCallError(`Too many input files (${totalCount}, maximum ${MAX_INPUT_FILES})`, {
      code: "VALIDATION_ERROR",
      status: 400,
    });
  }

  const parts: MultipartFilePart[] = [];

  for (const id of fileIds) {
    const loaded = await fetchLibraryFileInput(transport, id);
    parts.push({
      fieldName: "file",
      filename: loaded.filename,
      contentType: loaded.contentType,
      buffer: loaded.buffer,
    });
  }

  for (const url of urls) {
    const loaded = await fetchUrlInputSafely(url, transport);
    parts.push({
      fieldName: "file",
      filename: loaded.filename,
      contentType: loaded.contentType,
      buffer: loaded.buffer,
    });
  }

  for (const path of filePaths) {
    const loaded = await readTransportLocalFile(transport, path);
    parts.push({
      fieldName: "file",
      filename: loaded.filename,
      contentType: loaded.contentType,
      buffer: loaded.buffer,
    });
  }

  const singleLibraryFileId = totalCount === 1 && fileIds.length === 1 ? fileIds[0] : undefined;

  return { parts, singleLibraryFileId };
}

async function finalizeExecutionOutput(opts: {
  transport: McpApiTransport;
  rawPayload: Record<string, unknown>;
  sourceLabelToolId: string;
  singleLibraryFileId?: string;
  saveToLibrary?: boolean;
  outputPath?: string;
}): Promise<{
  downloadUrl?: string;
  fullDownloadUrl?: string;
  outputFilename?: string;
  outputMimeType?: string;
  processedSize?: number;
  savedFileId?: string;
  savedOutputPath?: string;
  bytesWritten?: number;
  inlineText?: string;
}> {
  const {
    transport,
    rawPayload,
    sourceLabelToolId,
    singleLibraryFileId,
    saveToLibrary,
    outputPath,
  } = opts;

  const downloadUrl =
    typeof rawPayload.downloadUrl === "string" && rawPayload.downloadUrl.length > 0
      ? rawPayload.downloadUrl
      : undefined;

  let savedFileId =
    typeof rawPayload.savedFileId === "string" && rawPayload.savedFileId.length > 0
      ? rawPayload.savedFileId
      : undefined;

  if (!downloadUrl) {
    return { ...(savedFileId ? { savedFileId } : {}) };
  }

  const outputFilename = filenameFromDownloadUrl(downloadUrl);
  const ext = extname(outputFilename).toLowerCase().replace(/^\./, "");
  const outputMimeType = ext ? mimeForExt(ext) : "application/octet-stream";
  const declaredSize =
    typeof rawPayload.processedSize === "number" ? rawPayload.processedSize : undefined;

  const needsSaveToLibrary = Boolean(saveToLibrary) && !savedFileId;
  const needsLocalSave = Boolean(outputPath) && transport.mode === "stdio";
  const wantsInlineText =
    typeof rawPayload.text !== "string" &&
    isInlineTextMime(outputMimeType) &&
    (declaredSize === undefined || declaredSize <= MAX_INLINE_TEXT_BYTES);

  let downloadedBytes: Buffer | null = null;
  if (needsSaveToLibrary || needsLocalSave || wantsInlineText) {
    const dlRes = await transport.request({ method: "GET", path: downloadUrl });
    if (dlRes.status >= 400) {
      parseJsonResponse(dlRes);
    }
    downloadedBytes = dlRes.body;
  }

  if (needsSaveToLibrary && downloadedBytes) {
    if (singleLibraryFileId) {
      const mp = buildMultipartBody(
        [
          { name: "parentId", value: singleLibraryFileId },
          { name: "toolId", value: sourceLabelToolId },
        ],
        [
          {
            fieldName: "file",
            filename: outputFilename,
            contentType: outputMimeType,
            buffer: downloadedBytes,
          },
        ],
      );
      const saveRes = await transport.request({
        method: "POST",
        path: "/api/v1/files/save-result",
        headers: { "content-type": mp.contentType },
        body: mp.body,
      });
      const savedBody = parseJsonResponse<{ file?: { id: string } | null }>(saveRes);
      if (savedBody.file?.id) {
        savedFileId = savedBody.file.id;
      }
    } else {
      const mp = buildMultipartBody(
        [{ name: "toolId", value: sourceLabelToolId }],
        [
          {
            fieldName: "file",
            filename: outputFilename,
            contentType: outputMimeType,
            buffer: downloadedBytes,
          },
        ],
      );
      const uploadRes = await transport.request({
        method: "POST",
        path: "/api/v1/files/upload",
        headers: { "content-type": mp.contentType },
        body: mp.body,
      });
      const uploadedBody = parseJsonResponse<{ files?: Array<{ id: string }> }>(uploadRes);
      if (uploadedBody.files?.[0]?.id) {
        savedFileId = uploadedBody.files[0].id;
      }
    }
  }

  let savedOutputPath: string | undefined;
  let bytesWritten: number | undefined;
  if (needsLocalSave && outputPath && downloadedBytes) {
    const written = await writeTransportLocalFile(
      transport,
      outputPath,
      outputFilename,
      downloadedBytes,
    );
    savedOutputPath = written.path;
    bytesWritten = written.bytes;
  }

  let inlineText: string | undefined;
  if (wantsInlineText && downloadedBytes && downloadedBytes.length <= MAX_INLINE_TEXT_BYTES) {
    inlineText = downloadedBytes.toString("utf8");
  }

  const fullDownloadUrl = transport.baseUrl
    ? resolveApiUrl(new URL(transport.baseUrl), downloadUrl).toString()
    : undefined;

  return {
    downloadUrl,
    ...(fullDownloadUrl ? { fullDownloadUrl } : {}),
    outputFilename,
    outputMimeType,
    processedSize: downloadedBytes?.length ?? declaredSize,
    ...(savedFileId ? { savedFileId } : {}),
    ...(savedOutputPath ? { outputPath: savedOutputPath, bytesWritten } : {}),
    ...(inlineText !== undefined ? { inlineText } : {}),
  };
}

function parseZodArgs<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`)
      .join("; ");
    throw new McpToolCallError(`Invalid arguments: ${summary}`, {
      code: "VALIDATION_ERROR",
      status: 400,
    });
  }
  return parsed.data;
}

export function createMcpServer(transport: McpApiTransport) {
  const toolDefinitions = buildMcpToolDefinitions(transport.mode);
  const knownMcpToolNames = new Set(toolDefinitions.map((t) => t.name));

  async function executeMcpTool(name: string, rawArgs: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case "snapotter_list_tools": {
        const args = parseZodArgs(listToolsArgsSchema, rawArgs);
        return listCatalogTools(args);
      }

      case "snapotter_describe_tool": {
        const args = parseZodArgs(describeToolArgsSchema, rawArgs);
        return describeCatalogTool(args.toolId, {
          isBundleInstalled: transport.isBundleInstalled,
        });
      }

      case "snapotter_run_tool": {
        assertNoLocalPathsOnHttp(transport.mode, rawArgs);
        const args = parseZodArgs(runToolArgsSchema, rawArgs);
        const tool = findCatalogTool(args.toolId);
        if (!tool) {
          throw new McpToolCallError(
            `Unknown toolId "${args.toolId}". Call snapotter_list_tools to find valid tool IDs.`,
            { code: "NOT_FOUND", status: 404 },
          );
        }

        const settings = args.settings ?? {};
        const timeoutMs = args.timeoutMs ?? DEFAULT_JOB_WAIT_TIMEOUT_MS;
        const { parts, singleLibraryFileId } = await resolveInputParts(transport, args);

        const isJsonNoFile =
          JSON_BODY_NO_FILE_TOOLS.has(tool.id) ||
          (tool.id === "meme-generator" &&
            typeof settings.templateId === "string" &&
            parts.length === 0);

        let initialRes: McpApiResponse;
        if (isJsonNoFile && parts.length === 0) {
          initialRes = await transport.request({
            method: "POST",
            path: apiToolPath(tool),
            headers: { "content-type": "application/json" },
            body: JSON.stringify(settings),
          });
        } else if (tool.id === "passport-photo") {
          if (parts.length === 0) {
            throw new McpToolCallError(
              `Tool "${tool.id}" requires an input image (pass fileId, url${transport.mode === "stdio" ? ", or filePath" : ""}).`,
              { code: "VALIDATION_ERROR", status: 400 },
            );
          }
          const analyzeMp = buildMultipartBody([], [parts[0]]);
          const analyzeRes = await transport.request({
            method: "POST",
            path: "/api/v1/tools/image/passport-photo/analyze",
            headers: { "content-type": analyzeMp.contentType },
            body: analyzeMp.body,
          });
          const analyzeBody = parseJsonResponse<{
            jobId: string;
            filename: string;
            landmarks: unknown;
          }>(analyzeRes);

          initialRes = await transport.request({
            method: "POST",
            path: "/api/v1/tools/image/passport-photo/generate",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              countryCode: "US",
              ...settings,
              jobId: analyzeBody.jobId,
              filename: analyzeBody.filename,
              landmarks: analyzeBody.landmarks,
            }),
          });
        } else {
          if (parts.length === 0) {
            throw new McpToolCallError(
              `Tool "${tool.id}" requires at least one input file (pass fileId, url${transport.mode === "stdio" ? ", or filePath" : ""}).`,
              { code: "VALIDATION_ERROR", status: 400 },
            );
          }
          const fields = [{ name: "settings", value: JSON.stringify(settings) }];
          if (args.saveToLibrary && singleLibraryFileId) {
            fields.push({ name: "fileId", value: singleLibraryFileId });
            fields.push({ name: "saveMode", value: "new" });
          }
          const mp = buildMultipartBody(fields, parts);
          initialRes = await transport.request({
            method: "POST",
            path: apiToolPath(tool),
            headers: { "content-type": mp.contentType },
            body: mp.body,
          });
        }

        // Custom ZIP-streaming tools (such as image-to-pdf with multiple images or favicon/pdf-to-image)
        // can respond 200 directly with binary bytes rather than a JSON downloadUrl envelope.
        const resContentType = initialRes.headers.get("content-type") ?? "";
        if (
          initialRes.status === 200 &&
          !resContentType.toLowerCase().includes("application/json")
        ) {
          const directBytes = initialRes.body;
          const directMime = resContentType.split(";")[0]?.trim() || "application/octet-stream";
          const disposition = initialRes.headers.get("content-disposition") ?? "";
          const dispMatch = disposition.match(/filename="?([^";]+)"?/i);
          const directFilename = dispMatch
            ? basename(decodeURIComponent(dispMatch[1]))
            : `${tool.id}-output.bin`;

          let savedFileId: string | undefined;
          if (args.saveToLibrary) {
            const mp = buildMultipartBody(
              [{ name: "toolId", value: tool.id }],
              [
                {
                  fieldName: "file",
                  filename: directFilename,
                  contentType: directMime,
                  buffer: directBytes,
                },
              ],
            );
            const upRes = await transport.request({
              method: "POST",
              path: "/api/v1/files/upload",
              headers: { "content-type": mp.contentType },
              body: mp.body,
            });
            const upBody = parseJsonResponse<{ files?: Array<{ id: string }> }>(upRes);
            savedFileId = upBody.files?.[0]?.id;
          }

          let savedLocal: { path: string; bytes: number } | undefined;
          if (args.outputPath && transport.mode === "stdio") {
            savedLocal = await writeTransportLocalFile(
              transport,
              args.outputPath,
              directFilename,
              directBytes,
            );
          }

          return {
            toolId: tool.id,
            status: "completed",
            outputFilename: directFilename,
            outputMimeType: directMime,
            processedSize: directBytes.length,
            ...(savedFileId ? { savedFileId } : {}),
            ...(savedLocal ? { outputPath: savedLocal.path, bytesWritten: savedLocal.bytes } : {}),
          };
        }

        const initialBody = parseJsonResponse<Record<string, unknown>>(initialRes);
        let finalPayload = initialBody;
        let jobId = typeof initialBody.jobId === "string" ? initialBody.jobId : undefined;

        if (initialRes.status === 202) {
          if (!jobId) {
            throw new McpToolCallError("Tool returned 202 Accepted without a jobId", {
              code: "INTERNAL_ERROR",
              status: 500,
            });
          }
          const settled = await pollJobViaApi(transport, jobId, timeoutMs);
          finalPayload = settled.result;
          jobId = settled.jobId;
        }

        const finalized = await finalizeExecutionOutput({
          transport,
          rawPayload: finalPayload,
          sourceLabelToolId: tool.id,
          singleLibraryFileId,
          saveToLibrary: args.saveToLibrary,
          outputPath: args.outputPath,
        });

        return {
          toolId: tool.id,
          status: "completed",
          ...(jobId ? { jobId } : {}),
          ...finalized,
          result: finalPayload,
        };
      }

      case "snapotter_list_files": {
        const args = parseZodArgs(listFilesArgsSchema, rawArgs);
        const params = new URLSearchParams();
        if (args.search !== undefined && args.search.trim().length > 0) {
          params.set("search", args.search.trim());
        }
        if (args.limit !== undefined) params.set("limit", String(args.limit));
        if (args.offset !== undefined) params.set("offset", String(args.offset));
        const qs = params.toString();
        const res = await transport.request({
          method: "GET",
          path: `/api/v1/files${qs ? `?${qs}` : ""}`,
        });
        return parseJsonResponse(res);
      }

      case "snapotter_upload_file": {
        assertNoLocalPathsOnHttp(transport.mode, rawArgs);
        const args = parseZodArgs(uploadFileArgsSchema, rawArgs);
        const sources = [args.url, args.filePath].filter((v) => v !== undefined);
        if (sources.length !== 1) {
          throw new McpToolCallError(
            transport.mode === "stdio"
              ? "Provide exactly one of url or filePath."
              : "Provide a public http:// or https:// url to upload.",
            { code: "VALIDATION_ERROR", status: 400 },
          );
        }

        const loaded = args.url
          ? await fetchUrlInputSafely(args.url, transport, args.filename)
          : await readTransportLocalFile(transport, args.filePath as string);

        const mp = buildMultipartBody(
          [],
          [
            {
              fieldName: "file",
              filename: args.filename ? loaded.filename : loaded.filename,
              contentType: loaded.contentType,
              buffer: loaded.buffer,
            },
          ],
        );
        const res = await transport.request({
          method: "POST",
          path: "/api/v1/files/upload",
          headers: { "content-type": mp.contentType },
          body: mp.body,
        });
        const body = parseJsonResponse<{ files?: Array<Record<string, unknown>> }>(res);
        const created = body.files?.[0];
        if (!created) {
          throw new McpToolCallError("Upload succeeded without returning a file entry", {
            code: "INTERNAL_ERROR",
            status: 500,
          });
        }
        return {
          fileId: created.id,
          file: created,
        };
      }

      case "snapotter_list_pipelines": {
        const args = parseZodArgs(listPipelinesArgsSchema, rawArgs);
        const res = await transport.request({
          method: "GET",
          path: "/api/v1/pipeline/list",
        });
        const body = parseJsonResponse<{
          pipelines?: Array<{
            id: string;
            name: string;
            description: string | null;
            steps: unknown[];
            createdAt: string;
          }>;
        }>(res);
        const q = args.query?.trim().toLowerCase();
        const pipelines = (body.pipelines ?? []).filter((p) => {
          if (!q) return true;
          return (
            p.id.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q) ||
            (p.description ?? "").toLowerCase().includes(q)
          );
        });
        return {
          total: pipelines.length,
          pipelines,
        };
      }

      case "snapotter_run_pipeline": {
        assertNoLocalPathsOnHttp(transport.mode, rawArgs);
        const args = parseZodArgs(runPipelineArgsSchema, rawArgs);
        const sources = [args.fileId, args.url, args.filePath].filter((v) => v !== undefined);
        if (sources.length !== 1) {
          throw new McpToolCallError(
            transport.mode === "stdio"
              ? "Provide exactly one of fileId, url, or filePath."
              : "Provide exactly one of fileId or url.",
            { code: "VALIDATION_ERROR", status: 400 },
          );
        }

        // Load saved pipeline definition first (enforces pipeline access and ownership).
        const pipeRes = await transport.request({
          method: "GET",
          path: `/api/v1/pipeline/${encodeURIComponent(args.pipelineId)}`,
        });
        const savedPipe = parseJsonResponse<{
          id: string;
          name: string;
          steps: Array<{ toolId: string; settings?: Record<string, unknown> }>;
        }>(pipeRes);

        const { parts, singleLibraryFileId } = await resolveInputParts(transport, {
          fileId: args.fileId,
          url: args.url,
          filePath: args.filePath,
        });
        if (parts.length !== 1) {
          throw new McpToolCallError("Pipeline execution requires exactly one input file.", {
            code: "VALIDATION_ERROR",
            status: 400,
          });
        }

        // Place the pipeline field ahead of the file part so non-OCR first steps
        // retain the server's full upload ceiling.
        const mp = buildMultipartBody(
          [{ name: "pipeline", value: JSON.stringify({ steps: savedPipe.steps }) }],
          [parts[0]],
        );

        const execRes = await transport.request({
          method: "POST",
          path: "/api/v1/pipeline/execute",
          headers: { "content-type": mp.contentType },
          body: mp.body,
        });
        const initialBody = parseJsonResponse<Record<string, unknown>>(execRes);

        let finalPayload = initialBody;
        let jobId = typeof initialBody.jobId === "string" ? initialBody.jobId : undefined;
        const timeoutMs = args.timeoutMs ?? DEFAULT_JOB_WAIT_TIMEOUT_MS;

        if (execRes.status === 202) {
          if (!jobId) {
            throw new McpToolCallError("Pipeline returned 202 Accepted without a jobId", {
              code: "INTERNAL_ERROR",
              status: 500,
            });
          }
          const settled = await pollJobViaApi(transport, jobId, timeoutMs);
          finalPayload = settled.result;
          jobId = settled.jobId;
        }

        const finalized = await finalizeExecutionOutput({
          transport,
          rawPayload: finalPayload,
          sourceLabelToolId: "pipeline",
          singleLibraryFileId,
          saveToLibrary: args.saveToLibrary,
          outputPath: args.outputPath,
        });

        return {
          pipelineId: savedPipe.id,
          pipelineName: savedPipe.name,
          status: "completed",
          ...(jobId ? { jobId } : {}),
          ...finalized,
          result: finalPayload,
        };
      }

      default:
        throw new McpToolCallError(`Unsupported MCP tool: ${name}`);
    }
  }

  async function handleSingleMessage(msg: unknown): Promise<JsonRpcResponse | null> {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
      return jsonRpcError(null, -32600, "Invalid Request: expected a JSON-RPC 2.0 object");
    }

    const record = msg as Record<string, unknown>;
    const hasId = Object.hasOwn(record, "id") && record.id !== undefined;
    const rawId = record.id;
    const id: JsonRpcId =
      typeof rawId === "string" || typeof rawId === "number" || rawId === null ? rawId : null;

    if (hasId && rawId !== null && typeof rawId !== "string" && typeof rawId !== "number") {
      return jsonRpcError(null, -32600, "Invalid Request: id must be a string, number, or null");
    }

    if (
      record.jsonrpc !== "2.0" ||
      typeof record.method !== "string" ||
      record.method.length === 0
    ) {
      return jsonRpcError(
        id,
        -32600,
        "Invalid Request: jsonrpc must be '2.0' and method must be a non-empty string",
      );
    }

    const method = record.method;
    const params = record.params;

    if (
      params !== undefined &&
      (typeof params !== "object" || params === null || Array.isArray(params))
    ) {
      if (!hasId) return null;
      return jsonRpcError(id, -32602, "Invalid params: expected an object");
    }
    const paramsObj = (params ?? {}) as Record<string, unknown>;

    // Notifications (no `id` member) never emit a JSON-RPC response frame.
    if (!hasId) {
      return null;
    }

    switch (method) {
      case "initialize": {
        const requested =
          typeof paramsObj.protocolVersion === "string" ? paramsObj.protocolVersion : "";
        const negotiated = (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(
          requested,
        )
          ? requested
          : LATEST_MCP_PROTOCOL_VERSION;

        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: negotiated,
            capabilities: {
              tools: {
                listChanged: false,
              },
            },
            serverInfo: {
              name: "snapotter-mcp",
              version: APP_VERSION,
            },
            instructions:
              "Self-hosted SnapOtter MCP server. Use snapotter_list_tools to search tools by modality, category, or query, then call snapotter_describe_tool to inspect a tool's settings JSON Schema before calling snapotter_run_tool.",
          },
        };
      }

      case "ping":
        return {
          jsonrpc: "2.0",
          id,
          result: {},
        };

      case "tools/list":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: toolDefinitions,
          },
        };

      case "tools/call": {
        const name = paramsObj.name;
        if (typeof name !== "string" || name.length === 0) {
          return jsonRpcError(id, -32602, "Invalid params: 'name' must be a non-empty string");
        }
        if (!knownMcpToolNames.has(name)) {
          return jsonRpcError(id, -32602, `Unknown tool: ${name}`);
        }
        const rawArgs = paramsObj.arguments;
        if (
          rawArgs !== undefined &&
          (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))
        ) {
          return jsonRpcError(id, -32602, "Invalid params: 'arguments' must be an object");
        }

        try {
          const output = await executeMcpTool(name, (rawArgs ?? {}) as Record<string, unknown>);
          return {
            jsonrpc: "2.0",
            id,
            result: toolSuccess(output),
          };
        } catch (err) {
          return {
            jsonrpc: "2.0",
            id,
            result: toolFailure(err),
          };
        }
      }

      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  async function handlePayload(
    payload: unknown,
  ): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        return jsonRpcError(null, -32600, "Invalid Request: batch array must not be empty");
      }
      if (payload.length > MAX_BATCH_REQUESTS) {
        return jsonRpcError(
          null,
          -32600,
          `Invalid Request: batch exceeds maximum of ${MAX_BATCH_REQUESTS} messages`,
        );
      }
      const responses: JsonRpcResponse[] = [];
      for (const entry of payload) {
        const res = await handleSingleMessage(entry);
        if (res !== null) {
          responses.push(res);
        }
      }
      return responses.length > 0 ? responses : null;
    }

    return handleSingleMessage(payload);
  }

  async function handleRawJson(raw: string): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return jsonRpcError(null, -32700, "Parse error: invalid JSON");
    }
    return handlePayload(parsed);
  }

  return {
    handlePayload,
    handleRawJson,
  };
}

export interface StdioLoopIo {
  input: Readable;
  output: Writable;
  error: Writable;
}

/**
 * Process newline-delimited JSON-RPC 2.0 messages on `input` and write pure
 * single-line JSON-RPC responses on `output`. Any unexpected diagnostic goes
 * strictly to `error` (stderr) so stdout never carries non-JSON bytes.
 */
export async function runStdioLoop(
  server: ReturnType<typeof createMcpServer>,
  io: StdioLoopIo,
): Promise<void> {
  const rl = createInterface({
    input: io.input,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;

    try {
      const response = await server.handleRawJson(trimmed);
      if (response !== null) {
        io.output.write(`${JSON.stringify(response)}\n`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      io.error.write(`[snapotter-mcp] unexpected error handling message: ${msg}\n`);
    }
  }
}
