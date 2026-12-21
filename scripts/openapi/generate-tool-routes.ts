import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  apiToolPath,
  BASE_CONFIG,
  COMPRESS_PRESET_BY_ID,
  CONVERSION_PRESET_BY_ID,
  type CompressPreset,
  type ConversionPreset,
  type Section,
  TOOL_BUNDLE_MAP,
  TOOLS,
  type Tool,
  toolSection,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import yaml from "js-yaml";
import { CLIENT_JOB_ID_PATTERN } from "../../apps/api/src/jobs/types.js";
import { type AnyToolRouteConfig, getToolConfig } from "../../apps/api/src/routes/tool-factory.js";
import { registerToolSet } from "../../apps/api/src/routes/tools/index.js";
import { buildValue, SPEC_PATH } from "../api-examples/generate.mjs";
import { TOOL_SETTINGS_EXAMPLES } from "../api-examples/tool-settings.mjs";
import { TOOL_OPENAPI_OVERRIDES, type ToolOpenApiOverride } from "./tool-overrides.js";
import { describeZodSettingsSchema, extractZodObjectShape } from "./zod-settings.js";

export {
  describeZodSettingsSchema,
  extractZodObjectShape,
  TOOL_OPENAPI_OVERRIDES,
  type ToolOpenApiOverride,
};

const UUID_EXAMPLE = "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f";
const CATALOG_TOOL_ROUTE_RE = /^\/api\/v1\/tools\/(?:image|video|audio|pdf|files)\/[a-z0-9-]+$/;

const SECTION_TAG: Record<Section, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  pdf: "PDF",
  files: "Files",
};

const DEFAULT_SINGLE_FILE_DESC: Record<Section, string> = {
  image: "Image file to process",
  video: "Video file to process",
  audio: "Audio file to process",
  pdf: "PDF file to process",
  files: "File to process",
};

const DEFAULT_MULTI_FILE_DESC: Record<Section, string> = {
  image: "Image files to process",
  video: "Video files to process",
  audio: "Audio files to process",
  pdf: "PDF files to process",
  files: "Files to process",
};

const DEFAULT_200_DESC: Record<Section, string> = {
  image: "Processed image",
  video: "Processed video",
  audio: "Processed audio",
  pdf: "Processed PDF",
  files: "Processed file",
};

const CLIENT_JOB_ID_PROPERTY = {
  type: "string",
  pattern: CLIENT_JOB_ID_PATTERN.source,
  maxLength: 128,
  description: "Client-provided job ID for SSE progress tracking",
} as const;

const ASYNC_202_SCHEMA = {
  type: "object",
  properties: {
    statusUrl: {
      type: "string",
      example: "/api/v1/jobs/3f9c2a1e",
    },
    progressUrl: {
      type: "string",
      example: "/api/v1/jobs/3f9c2a1e/progress",
    },
    jobId: {
      type: "string",
    },
    async: {
      type: "boolean",
      example: true,
    },
  },
} as const;

export interface ToolGeneratorContext {
  rootSpec: Record<string, unknown>;
  tools: readonly Tool[];
  getToolConfig: (toolId: string) => AnyToolRouteConfig | undefined;
  overrides: Readonly<Record<string, ToolOpenApiOverride>>;
  settingsExamples: Readonly<Record<string, Record<string, unknown>>>;
  bundleMap: Readonly<Record<string, string>>;
  conversionPresets: Readonly<Record<string, ConversionPreset>>;
  compressPresets: Readonly<Record<string, CompressPreset>>;
}

let routesRegistered = false;

function ensureToolRegistryLoaded(): void {
  if (routesRegistered) return;
  const fakeApp = {
    post: () => undefined,
    get: () => undefined,
    delete: () => undefined,
    log: { info: () => undefined, error: () => undefined },
  } as unknown as FastifyInstance;
  registerToolSet(fakeApp, new Set());
  routesRegistered = true;
}

export function createDefaultContext(rootSpec: Record<string, unknown>): ToolGeneratorContext {
  ensureToolRegistryLoaded();
  return {
    rootSpec,
    tools: TOOLS,
    getToolConfig,
    overrides: TOOL_OPENAPI_OVERRIDES,
    settingsExamples: TOOL_SETTINGS_EXAMPLES,
    bundleMap: TOOL_BUNDLE_MAP,
    conversionPresets: CONVERSION_PRESET_BY_ID,
    compressPresets: COMPRESS_PRESET_BY_ID,
  };
}

export function camelCaseId(id: string): string {
  return id.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function presetOperationId(id: string): string {
  // Compress presets format trailing `20kb` / `1mb` as `20Kb` / `1Mb` before `Tool`.
  const normalized = id.replace(/(\d+)(kb|mb)\b/g, (_, num: string, unit: string) => {
    return `${num}${unit[0].toUpperCase()}${unit.slice(1)}`;
  });
  return `${camelCaseId(normalized)}Tool`;
}

function buildStandard200Response(
  description: string,
  rootSpec: Record<string, unknown>,
): Record<string, unknown> {
  const schema = { $ref: "#/components/schemas/ToolResponse" };
  return {
    description,
    content: {
      "application/json": {
        schema,
        example: buildValue(schema, rootSpec, undefined, "response"),
      },
    },
  };
}

function buildStandard202Response(rootSpec: Record<string, unknown>): Record<string, unknown> {
  return {
    description:
      "Accepted for async processing. Track progress via SSE at /api/v1/jobs/{jobId}/progress.",
    headers: {
      Location: {
        description: "Status URL for the job (same value as statusUrl).",
        schema: {
          type: "string",
        },
      },
    },
    content: {
      "application/json": {
        schema: structuredClone(ASYNC_202_SCHEMA),
        example: buildValue(ASYNC_202_SCHEMA, rootSpec, undefined, "response"),
      },
    },
  };
}

function buildStandard400Response(description: string): Record<string, unknown> {
  return {
    description,
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/Error" },
      },
    },
  };
}

function buildStandard401Response(): Record<string, unknown> {
  return {
    description: "Authentication required",
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/UnauthorizedError" },
      },
    },
  };
}

function buildStandard409Response(): Record<string, unknown> {
  return {
    description: "Feature not installed",
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/FeatureNotInstalledError" },
      },
    },
  };
}

function buildStandard422Response(): Record<string, unknown> {
  return {
    description: "Processing failed",
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/Error" },
      },
    },
  };
}

function resolveSettingsExampleString(
  toolId: string,
  config: AnyToolRouteConfig | undefined,
  ctx: ToolGeneratorContext,
): string {
  const curated = ctx.settingsExamples[toolId];
  if (config) {
    const candidate = curated ?? {};
    const parsed = config.settingsSchema.safeParse(candidate);
    if (!parsed.success) {
      if (curated === undefined) {
        throw new Error(
          `Tool "${toolId}" settingsSchema rejects {}; add a minimal valid settings object to TOOL_SETTINGS_EXAMPLES in scripts/api-examples/tool-settings.mjs.`,
        );
      }
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "$"}: ${issue.message}`)
        .join("; ");
      throw new Error(
        `TOOL_SETTINGS_EXAMPLES["${toolId}"] fails the tool's settingsSchema: ${details}`,
      );
    }
  }
  return JSON.stringify(curated ?? {});
}

function conversionPresetSettingsNote(preset: ConversionPreset): string {
  if (preset.base === "convert" || preset.base === "svg-to-raster") {
    return "Optional settings: quality (number 1-100). The output format is locked by the endpoint.";
  }
  if (preset.base === "convert-video") {
    return "Optional settings: quality (high, balanced, small). The output format is locked by the endpoint.";
  }
  if (preset.base === "image-to-pdf") {
    return "Optional settings: pageSize (A4, Letter, A3, A5), orientation (portrait or landscape), margin, targetSize, and collate.";
  }
  return "The output format is locked by the endpoint.";
}

function buildConversionPresetOperation(
  tool: Tool,
  preset: ConversionPreset,
  ctx: ToolGeneratorContext,
): Record<string, unknown> {
  const section = toolSection(tool);
  const override = ctx.overrides[tool.id] ?? {};
  const baseCfg = BASE_CONFIG[preset.base];
  const isRegistryGroup = baseCfg.group === "registry";
  const isMultiFile = override.multiFile ?? baseCfg.group === "image-to-pdf";
  const includeClientJobId = override.includeClientJobId ?? isRegistryGroup;

  const fileDesc =
    override.fileDescription ??
    `${preset.from} to ${preset.to} input ${isMultiFile ? "files" : "file"} (${preset.sourceInputs.join(", ")})`;
  const settingsDesc =
    override.settingsDescription ??
    `Dedicated ${preset.from} to ${preset.to} converter using the ${preset.base} pipeline.\n${conversionPresetSettingsNote(preset)}\n`;

  const properties: Record<string, unknown> = {
    file: isMultiFile
      ? {
          type: "array",
          items: { type: "string", format: "binary" },
          description: fileDesc,
        }
      : {
          type: "string",
          format: "binary",
          description: fileDesc,
        },
    settings: {
      type: "string",
      description: settingsDesc,
    },
  };
  if (includeClientJobId) {
    properties.clientJobId = structuredClone(CLIENT_JOB_ID_PROPERTY);
  }

  const example: Record<string, unknown> = {
    file: isMultiFile ? ["photo.png"] : "photo.png",
    settings: resolveSettingsExampleString(tool.id, ctx.getToolConfig(tool.id), ctx),
    ...(includeClientJobId ? { clientJobId: UUID_EXAMPLE } : {}),
  };

  const isAsync = tool.executionHint === "long";
  const responses: Record<string, unknown> = {
    ...(isAsync
      ? { "202": buildStandard202Response(ctx.rootSpec) }
      : { "200": buildStandard200Response("Processed file", ctx.rootSpec) }),
    "400": buildStandard400Response(override.response400Description ?? "Invalid input or settings"),
    "401": buildStandard401Response(),
    "413": { $ref: "#/components/responses/PayloadTooLarge" },
    "422": buildStandard422Response(),
    "503": { $ref: "#/components/responses/ServiceUnavailable" },
  };

  return {
    operationId: override.operationId ?? presetOperationId(tool.id),
    tags: [SECTION_TAG[section]],
    summary: override.summary ?? tool.name,
    description:
      override.description ??
      `${tool.description}\nThis is a dedicated conversion preset endpoint backed by \`${preset.base}\`.\n`,
    security: [{ bearerAuth: [] }],
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties,
          },
          example: override.requestExample ? structuredClone(override.requestExample) : example,
        },
      },
    },
    responses: orderResponses(responses, override.responseOrder),
  };
}

function buildCompressPresetOperation(
  tool: Tool,
  preset: CompressPreset,
  ctx: ToolGeneratorContext,
): Record<string, unknown> {
  const section = toolSection(tool);
  const override = ctx.overrides[tool.id] ?? {};
  const isPdf = preset.base === "compress-pdf";

  const description = isPdf
    ? `Compress a PDF to a ${preset.label} target size (${preset.targetSizeKb} KB, where 1 KB = 1000 bytes).\n` +
      "This is a dedicated compression preset endpoint backed by `compress-pdf` in targetSize mode.\n" +
      "Best effort: a mostly-text PDF may not reach the target. The job result then carries\n" +
      "`targetMet: false` alongside `targetKb`, and the file is the smallest one it could make.\n" +
      "The original bytes are returned if compression would enlarge the file.\n"
    : `Compress an image to a ${preset.label} target size\n` +
      "This is a dedicated compression preset endpoint backed by `compress` in targetSize mode.\n" +
      `Replaced by POST /api/v1/tools/image/compress with settings \`mode\` set to \`targetSize\` and \`targetSizeKb\` set to ${preset.targetSizeKb}. Kept for at least one minor release.\n`;

  const properties: Record<string, unknown> = {
    file: {
      type: "string",
      format: "binary",
      description:
        override.fileDescription ?? (isPdf ? "PDF file to compress" : "Image file to compress"),
    },
    settings: {
      type: "string",
      description:
        override.settingsDescription ??
        `Settings are ignored. The endpoint locks mode to targetSize and targetSizeKb to ${preset.targetSizeKb}.\n`,
    },
    clientJobId: structuredClone(CLIENT_JOB_ID_PROPERTY),
  };

  const responses: Record<string, unknown> = isPdf
    ? {
        "202": buildStandard202Response(ctx.rootSpec),
        "400": buildStandard400Response(override.response400Description ?? "Invalid input"),
        "401": buildStandard401Response(),
        "413": { $ref: "#/components/responses/PayloadTooLarge" },
        "503": { $ref: "#/components/responses/ServiceUnavailable" },
      }
    : {
        "200": buildStandard200Response("Processed file", ctx.rootSpec),
        "400": buildStandard400Response(
          override.response400Description ?? "Invalid input or settings",
        ),
        "401": buildStandard401Response(),
        "413": { $ref: "#/components/responses/PayloadTooLarge" },
        "422": buildStandard422Response(),
        "503": { $ref: "#/components/responses/ServiceUnavailable" },
      };

  const op: Record<string, unknown> = {
    operationId: override.operationId ?? presetOperationId(tool.id),
  };
  if (override.deprecated ?? !isPdf) {
    op.deprecated = true;
  }
  op.tags = [SECTION_TAG[section]];
  op.summary = override.summary ?? tool.name;
  op.description = override.description ?? description;
  op.security = [{ bearerAuth: [] }];
  op.requestBody = {
    required: true,
    content: {
      "multipart/form-data": {
        schema: {
          type: "object",
          required: ["file"],
          properties,
        },
        example: override.requestExample
          ? structuredClone(override.requestExample)
          : {
              file: "photo.png",
              settings: "{}",
              clientJobId: UUID_EXAMPLE,
            },
      },
    },
  };
  op.responses = orderResponses(responses, override.responseOrder);
  return op;
}

function orderResponses(
  responses: Record<string, unknown>,
  explicitOrder?: readonly string[],
): Record<string, unknown> {
  if (!explicitOrder || explicitOrder.length === 0) return responses;
  const out: Record<string, unknown> = {};
  for (const code of explicitOrder) {
    if (code in responses) out[code] = responses[code];
  }
  for (const [code, value] of Object.entries(responses)) {
    if (!(code in out)) out[code] = value;
  }
  return out;
}

function buildBaseToolOperation(tool: Tool, ctx: ToolGeneratorContext): Record<string, unknown> {
  const section = toolSection(tool);
  const config = ctx.getToolConfig(tool.id);
  const override = ctx.overrides[tool.id] ?? {};

  const maxInputs = config?.maxInputs ?? 1;
  const minInputs = config?.minInputs ?? 1;
  const isMultiFile = override.multiFile ?? maxInputs > 1;
  const isLong = tool.executionHint === "long";
  const includeClientJobId = override.includeClientJobId ?? isLong;

  let requestBody: Record<string, unknown> | undefined;
  if (override.requestBody === null) {
    requestBody = undefined;
  } else if (override.requestBody !== undefined) {
    requestBody = structuredClone(override.requestBody);
  } else {
    const fileDesc =
      override.fileDescription ??
      (isMultiFile ? DEFAULT_MULTI_FILE_DESC[section] : DEFAULT_SINGLE_FILE_DESC[section]);

    const fileSchema: Record<string, unknown> = isMultiFile
      ? {
          type: "array",
          items: { type: "string", format: "binary" },
          ...(override.fileSchemaExtra ?? {}),
          description: fileDesc,
        }
      : {
          type: "string",
          format: "binary",
          ...(override.fileSchemaExtra ?? {}),
          description: fileDesc,
        };

    const settingsDesc =
      override.settingsDescription === null
        ? null
        : (override.settingsDescription ??
          (config ? describeZodSettingsSchema(config.settingsSchema) : null));

    const properties: Record<string, unknown> = { file: fileSchema };
    if (settingsDesc !== null) {
      properties.settings = {
        type: "string",
        description: settingsDesc,
      };
    }
    if (includeClientJobId) {
      properties.clientJobId = structuredClone(CLIENT_JOB_ID_PROPERTY);
    }

    const defaultFileExample = isMultiFile
      ? Array.from({ length: Math.max(1, minInputs) }, () => "photo.png")
      : "photo.png";
    const defaultExample: Record<string, unknown> = {
      file: defaultFileExample,
      ...(settingsDesc !== null
        ? { settings: resolveSettingsExampleString(tool.id, config, ctx) }
        : {}),
      ...(includeClientJobId ? { clientJobId: UUID_EXAMPLE } : {}),
    };

    requestBody = {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties,
          },
          example: override.requestExample
            ? structuredClone(override.requestExample)
            : defaultExample,
        },
      },
    };
  }

  const isMultipart = Boolean(
    (requestBody?.content as Record<string, unknown> | undefined)?.["multipart/form-data"],
  );

  const responses: Record<string, unknown> = {};

  // 200 response
  const includeDefault200 = !isLong;
  if (override.response200 !== null) {
    if (override.response200 !== undefined) {
      responses["200"] = structuredClone(override.response200);
    } else if (includeDefault200 || override.response200Description !== undefined) {
      responses["200"] = buildStandard200Response(
        override.response200Description ?? DEFAULT_200_DESC[section],
        ctx.rootSpec,
      );
    }
  }

  // 202 response
  if (override.response202 !== null && override.response202 !== false) {
    if (typeof override.response202 === "object") {
      responses["202"] = structuredClone(override.response202);
    } else if (override.response202 === true || isLong) {
      responses["202"] = buildStandard202Response(ctx.rootSpec);
    }
  }

  // 400 and 401
  responses["400"] = buildStandard400Response(override.response400Description ?? "Invalid input");
  responses["401"] = buildStandard401Response();

  // 409 bundle gate
  const has409 = override.include409 ?? Boolean(ctx.bundleMap[tool.id]);
  if (has409) {
    responses["409"] = buildStandard409Response();
  }

  // 413 multipart upload limit
  if (isMultipart) {
    responses["413"] = { $ref: "#/components/responses/PayloadTooLarge" };
  }

  // 422 processing error (default true for new tools; overridden where omitted)
  const has422 = override.include422 ?? Boolean(requestBody);
  if (has422) {
    responses["422"] = buildStandard422Response();
  }

  // 503 storage / engine unavailable
  if (isMultipart) {
    responses["503"] = { $ref: "#/components/responses/ServiceUnavailable" };
  }

  if (override.extraResponses) {
    for (const [code, value] of Object.entries(override.extraResponses)) {
      if (value === null) {
        delete responses[code];
      } else {
        responses[code] = structuredClone(value);
      }
    }
  }

  const op: Record<string, unknown> = {
    operationId: override.operationId ?? camelCaseId(tool.id),
  };
  if (override.deprecated) {
    op.deprecated = true;
  }
  op.tags = [SECTION_TAG[section]];
  op.summary = override.summary ?? tool.name;
  op.description = override.description ?? tool.description;
  op.security = [{ bearerAuth: [] }];
  if (requestBody !== undefined) {
    op.requestBody = requestBody;
  }
  op.responses = orderResponses(responses, override.responseOrder);
  return op;
}

/**
 * Build the OpenAPI `post` operation object for a catalog `Tool`.
 */
export function buildToolOperation(tool: Tool, ctx: ToolGeneratorContext): Record<string, unknown> {
  const conversionPreset = ctx.conversionPresets[tool.id];
  if (conversionPreset) {
    return buildConversionPresetOperation(tool, conversionPreset, ctx);
  }
  const compressPreset = ctx.compressPresets[tool.id];
  if (compressPreset) {
    return buildCompressPresetOperation(tool, compressPreset, ctx);
  }
  return buildBaseToolOperation(tool, ctx);
}

/**
 * Render one `/api/v1/tools/<section>/<toolId>:` path entry as 2-space-indented YAML
 * ready to sit inside `paths:`.
 */
export function renderToolPathBlock(path: string, postOp: Record<string, unknown>): string[] {
  const dumped = yaml
    .dump({ [path]: { post: postOp } }, { indent: 2, lineWidth: -1, noRefs: true })
    .replace(/\n$/, "");
  return dumped.split("\n").map((line) => (line.length > 0 ? `  ${line}` : line));
}

export function isCatalogToolRoutePath(path: string): boolean {
  return CATALOG_TOOL_ROUTE_RE.test(path);
}

interface ParsedPathEntry {
  leadingLines: string[];
  path: string;
  bodyLines: string[];
}

function parsePathEntries(linesAfterPaths: string[]): {
  entries: ParsedPathEntry[];
  trailingLines: string[];
} {
  const entries: ParsedPathEntry[] = [];
  let pendingLeading: string[] = [];
  let current: ParsedPathEntry | null = null;

  const flushLeadingFromCurrent = () => {
    if (!current) return;
    const trailingTrivia: string[] = [];
    while (current.bodyLines.length > 0) {
      const last = current.bodyLines[current.bodyLines.length - 1];
      if (last.trim() === "" || /^ {2}#/.test(last)) {
        trailingTrivia.unshift(current.bodyLines.pop() as string);
      } else {
        break;
      }
    }
    pendingLeading = trailingTrivia;
  };

  for (const line of linesAfterPaths) {
    const match = line.match(/^ {2}(\/[^:\s]*):\s*$/);
    if (match) {
      flushLeadingFromCurrent();
      current = {
        leadingLines: pendingLeading,
        path: match[1],
        bodyLines: [line],
      };
      pendingLeading = [];
      entries.push(current);
    } else if (current) {
      current.bodyLines.push(line);
    } else {
      pendingLeading.push(line);
    }
  }

  flushLeadingFromCurrent();
  return { entries, trailingLines: pendingLeading };
}

/**
 * Regenerate all catalog tool-route path entries inside `yamlText` from `ctx.tools`
 * (defaulting to `TOOLS` and `registerToolSet`), preserving hand-written platform
 * routes, comments, and tool sub-routes verbatim.
 */
export function syncOpenApiToolRoutes(yamlText: string, customCtx?: ToolGeneratorContext): string {
  const normalizedYaml = yamlText.replace(/\r\n/g, "\n");
  const ctx =
    customCtx ?? createDefaultContext(yaml.load(normalizedYaml) as Record<string, unknown>);
  const lines = normalizedYaml.split("\n");
  const pathsIdx = lines.indexOf("paths:");
  if (pathsIdx === -1) {
    throw new Error("openapi.yaml has no top-level `paths:` block");
  }

  const headerLines = lines.slice(0, pathsIdx + 1);
  const { entries, trailingLines } = parsePathEntries(lines.slice(pathsIdx + 1));

  const generatedByPath = new Map<string, Record<string, unknown>>();
  const orderedCatalogPaths: string[] = [];
  for (const tool of ctx.tools) {
    const path = apiToolPath(tool);
    orderedCatalogPaths.push(path);
    generatedByPath.set(path, buildToolOperation(tool, ctx));
  }

  const keptEntries: ParsedPathEntry[] = [];
  const placedPaths = new Set<string>();
  let carryComments: string[] = [];

  for (const entry of entries) {
    const generatedOp = generatedByPath.get(entry.path);
    if (generatedOp !== undefined) {
      placedPaths.add(entry.path);
      keptEntries.push({
        leadingLines: [...carryComments, ...entry.leadingLines],
        path: entry.path,
        bodyLines: renderToolPathBlock(entry.path, generatedOp),
      });
      carryComments = [];
    } else if (isCatalogToolRoutePath(entry.path)) {
      // Tool was removed from TOOLS (or moved sections): drop its stale block,
      // keeping any section-header comments that sat above it for the next entry.
      const commentsOnly = entry.leadingLines.filter((l) => l.trimStart().startsWith("#"));
      if (commentsOnly.length > 0) {
        carryComments.push("", ...commentsOnly);
      }
    } else {
      keptEntries.push({
        leadingLines: [...carryComments, ...entry.leadingLines],
        path: entry.path,
        bodyLines: entry.bodyLines,
      });
      carryComments = [];
    }
  }

  // Insert any newly added catalog tools right after their nearest already-placed
  // predecessor in TOOLS[], or after the last catalog tool block if none precedes it.
  for (let i = 0; i < orderedCatalogPaths.length; i++) {
    const path = orderedCatalogPaths[i];
    if (placedPaths.has(path)) continue;
    const generatedOp = generatedByPath.get(path);
    if (generatedOp === undefined) continue;

    let insertAfterIdx = -1;
    for (let prev = i - 1; prev >= 0; prev--) {
      const prevPath = orderedCatalogPaths[prev];
      const found = keptEntries.findIndex((e) => e.path === prevPath);
      if (found !== -1) {
        insertAfterIdx = found;
        break;
      }
    }
    if (insertAfterIdx === -1) {
      for (let k = keptEntries.length - 1; k >= 0; k--) {
        if (generatedByPath.has(keptEntries[k].path)) {
          insertAfterIdx = k;
          break;
        }
      }
    }

    const newEntry: ParsedPathEntry = {
      leadingLines: keptEntries.length === 0 && insertAfterIdx === -1 ? [] : [""],
      path,
      bodyLines: renderToolPathBlock(path, generatedOp),
    };

    if (insertAfterIdx === -1) {
      keptEntries.push(newEntry);
    } else {
      keptEntries.splice(insertAfterIdx + 1, 0, newEntry);
    }
    placedPaths.add(path);
  }

  // Ensure the very first entry right below `paths:` has no extra blank line
  // if a retired first entry was removed.
  if (keptEntries.length > 0) {
    while (keptEntries[0].leadingLines.length > 0 && keptEntries[0].leadingLines[0] === "") {
      keptEntries[0].leadingLines.shift();
    }
  }

  const outLines = [...headerLines];
  for (const entry of keptEntries) {
    outLines.push(...entry.leadingLines, ...entry.bodyLines);
  }
  if (carryComments.length > 0) {
    outLines.push(...carryComments);
  }
  outLines.push(...trailingLines);
  // Preserve single trailing newline.
  while (
    outLines.length > 1 &&
    outLines[outLines.length - 1] === "" &&
    outLines[outLines.length - 2] === ""
  ) {
    outLines.pop();
  }
  if (outLines[outLines.length - 1] !== "") {
    outLines.push("");
  }
  return outLines.join("\n");
}

function main(): void {
  const check = process.argv.includes("--check");
  const current = readFileSync(SPEC_PATH, "utf8");
  const expected = syncOpenApiToolRoutes(current);

  if (check) {
    if (current !== expected) {
      process.stderr.write(
        "apps/api/src/openapi.yaml is out of sync with the catalog tool-route generator.\n" +
          "Run `pnpm openapi:generate` and commit the updated spec.\n",
      );
      process.exit(1);
    }
    process.stdout.write(
      `OpenAPI catalog tool routes are in sync (${TOOLS.length} catalog tools).\n`,
    );
    return;
  }

  if (current !== expected) {
    writeFileSync(SPEC_PATH, expected, "utf8");
    process.stdout.write(
      `Updated apps/api/src/openapi.yaml (${TOOLS.length} catalog tool routes).\n`,
    );
  } else {
    process.stdout.write(
      `apps/api/src/openapi.yaml is already up to date (${TOOLS.length} catalog tool routes).\n`,
    );
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
