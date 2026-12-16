import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  apiToolPath,
  CONVERSION_PRESET_BY_ID,
  FEATURE_BUNDLES,
  getRequiredBundlesForTool,
  type Modality,
  type Section,
  TOOL_BUNDLE_MAP,
  TOOL_OPTIONAL_BUNDLE_MAP,
  TOOLS,
  type Tool,
  toolSection,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import yaml from "js-yaml";
import { API_CODE_ROOT } from "../lib/api-paths.js";
import { resolveCanonicalToolId } from "../lib/pool.js";
import { getRegisteredToolIds, getToolConfig } from "../routes/tool-factory.js";
import { registerToolSet } from "../routes/tools/index.js";
import { zodToJsonSchema } from "./zod-json-schema.js";

/**
 * Tools whose HTTP route takes an `application/json` request body directly
 * without requiring an uploaded file stream.
 */
export const JSON_BODY_NO_FILE_TOOLS: ReadonlySet<string> = new Set([
  "aspect-ratio-calculator",
  "barcode-generate",
  "base64",
  "convert-case",
  "html-to-image",
  "proportion-calculator",
  "qr-generate",
]);

export interface ListedMcpCatalogTool {
  id: string;
  name: string;
  description: string;
  section: Section;
  modality: Modality;
  category: string;
  acceptedInputs: string[];
  executionHint: "fast" | "long";
}

export interface ListCatalogToolsFilter {
  modality?: Modality;
  section?: Section;
  category?: string;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface ListCatalogToolsResult {
  total: number;
  offset: number;
  count: number;
  tools: ListedMcpCatalogTool[];
}

export interface DescribedToolAiBundle {
  bundleId: string;
  name: string;
  description: string;
  estimatedSize: string;
  required: boolean;
  requiredBundles: string[];
  optionalBundle: string | null;
  installed: boolean | null;
}

export interface DescribedToolInputContract {
  requiresFile: boolean;
  minInputs: number;
  maxInputs: number;
  requestEncoding: "multipart/form-data" | "application/json";
  twoPhase?: boolean;
}

export interface DescribedCatalogTool {
  id: string;
  name: string;
  description: string;
  section: Section;
  apiPath: string;
  modality: Modality;
  category: string;
  acceptedInputs: string[];
  executionHint: "fast" | "long";
  experimental: boolean;
  inputContract: DescribedToolInputContract;
  aiBundle: DescribedToolAiBundle | null;
  settingsSchema: Record<string, unknown>;
}

let toolRegistryWarm = false;

/**
 * Ensure `toolRegistry` holds every factory/pipeline tool's `settingsSchema`
 * even when running inside the standalone stdio CLI or a unit test without a
 * booted Fastify server. Uses a silent no-op Fastify stub so stdout is never
 * touched.
 */
export function ensureToolRegistryLoaded(): void {
  if (toolRegistryWarm || getRegisteredToolIds().length >= 50) {
    toolRegistryWarm = true;
    return;
  }
  const silentLog = {
    level: "silent",
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
    fatal: () => undefined,
    silent: () => undefined,
    child: () => silentLog,
  };
  const noopApp = {
    post: () => noopApp,
    get: () => noopApp,
    put: () => noopApp,
    delete: () => noopApp,
    patch: () => noopApp,
    addHook: () => noopApp,
    register: async () => undefined,
    log: silentLog,
  } as unknown as FastifyInstance;

  registerToolSet(noopApp, new Set());
  toolRegistryWarm = true;
}

interface OpenApiNode {
  type?: unknown;
  description?: string;
  properties?: Record<string, OpenApiNode>;
  required?: string[];
  items?: OpenApiNode;
  $ref?: string;
  [key: string]: unknown;
}

interface ParsedOpenApiDoc {
  paths?: Record<
    string,
    {
      post?: {
        requestBody?: {
          content?: Record<string, { schema?: OpenApiNode }>;
        };
      };
    }
  >;
  components?: {
    schemas?: Record<string, OpenApiNode>;
  };
}

let cachedOpenApi: ParsedOpenApiDoc | null | undefined;

function loadOpenApiDoc(): ParsedOpenApiDoc | null {
  if (cachedOpenApi !== undefined) return cachedOpenApi;
  try {
    const specPath = join(API_CODE_ROOT, "openapi.yaml");
    cachedOpenApi = yaml.load(readFileSync(specPath, "utf8")) as ParsedOpenApiDoc;
  } catch {
    cachedOpenApi = null;
  }
  return cachedOpenApi;
}

function derefSchema(
  node: OpenApiNode | undefined,
  doc: ParsedOpenApiDoc,
  seen = new Set<string>(),
): Record<string, unknown> {
  if (!node || typeof node !== "object") return {};
  if (typeof node.$ref === "string") {
    const match = node.$ref.match(/^#\/components\/schemas\/(.+)$/);
    const refName = match?.[1];
    if (!refName || seen.has(refName)) return {};
    const target = doc.components?.schemas?.[refName];
    if (!target) return {};
    const nextSeen = new Set(seen);
    nextSeen.add(refName);
    return derefSchema(target, doc, nextSeen);
  }

  const clone: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(node)) {
    if (key === "properties" && val && typeof val === "object") {
      const props: Record<string, unknown> = {};
      for (const [propName, propVal] of Object.entries(val as Record<string, OpenApiNode>)) {
        props[propName] = derefSchema(propVal, doc, seen);
      }
      clone.properties = props;
    } else if (key === "items" && val && typeof val === "object" && !Array.isArray(val)) {
      clone.items = derefSchema(val as OpenApiNode, doc, seen);
    } else if (Array.isArray(val)) {
      clone[key] = val.map((entry) =>
        entry && typeof entry === "object" ? derefSchema(entry as OpenApiNode, doc, seen) : entry,
      );
    } else {
      clone[key] = val;
    }
  }
  return clone;
}

function deriveFallbackFromOpenApi(tool: Tool): {
  settingsSchema: Record<string, unknown>;
  inputContract: DescribedToolInputContract;
} {
  const isNoFileJson = JSON_BODY_NO_FILE_TOOLS.has(tool.id);
  const doc = loadOpenApiDoc();
  const lookupPath =
    tool.id === "passport-photo"
      ? "/api/v1/tools/image/passport-photo/generate"
      : apiToolPath(tool);
  const content = doc?.paths?.[lookupPath]?.post?.requestBody?.content;

  if (doc && content?.["application/json"]?.schema) {
    const resolved = derefSchema(content["application/json"].schema, doc);
    const props =
      resolved.properties && typeof resolved.properties === "object"
        ? { ...(resolved.properties as Record<string, unknown>) }
        : {};
    delete props.clientJobId;
    const reqList = Array.isArray(resolved.required)
      ? resolved.required.filter((k): k is string => typeof k === "string" && k !== "clientJobId")
      : [];
    return {
      settingsSchema: {
        ...resolved,
        type: "object",
        properties: props,
        ...(reqList.length > 0 ? { required: reqList } : {}),
      },
      inputContract: {
        requiresFile: !isNoFileJson,
        minInputs: isNoFileJson ? 0 : 1,
        maxInputs: isNoFileJson ? 0 : 1,
        requestEncoding: isNoFileJson ? "application/json" : "multipart/form-data",
        ...(tool.id === "passport-photo" ? { twoPhase: true } : {}),
      },
    };
  }

  if (doc && content?.["multipart/form-data"]?.schema) {
    const formSchema = derefSchema(content["multipart/form-data"].schema, doc);
    const props = (formSchema.properties ?? {}) as Record<string, OpenApiNode>;
    const fileNode = props.file ?? props.files;
    const isMultiFile = fileNode?.type === "array";
    const settingsNode = props.settings;
    const preset = CONVERSION_PRESET_BY_ID[tool.id];
    const description =
      settingsNode?.description ??
      (preset
        ? `Conversion preset based on ${preset.base} targeting ${preset.to}.`
        : "Tool settings object.");

    return {
      settingsSchema: {
        type: "object",
        description,
        properties: {},
        additionalProperties: settingsNode !== undefined,
      },
      inputContract: {
        requiresFile: fileNode !== undefined,
        minInputs: fileNode !== undefined ? 1 : 0,
        maxInputs: isMultiFile ? 20 : fileNode !== undefined ? 1 : 0,
        requestEncoding: "multipart/form-data",
      },
    };
  }

  return {
    settingsSchema: {
      type: "object",
      properties: {},
      additionalProperties: true,
    },
    inputContract: {
      requiresFile: !isNoFileJson,
      minInputs: isNoFileJson ? 0 : 1,
      maxInputs: isNoFileJson ? 0 : 1,
      requestEncoding: isNoFileJson ? "application/json" : "multipart/form-data",
    },
  };
}

function matchesQuery(tool: Tool, query: string): boolean {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = [
    tool.id,
    tool.name,
    tool.description,
    tool.category,
    tool.modality,
    toolSection(tool),
    ...(tool.keywords ?? []),
    ...tool.acceptedInputs,
  ]
    .join(" ")
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

export function findCatalogTool(toolId: string): Tool | undefined {
  const exact = TOOLS.find((t) => t.id === toolId);
  if (exact) return exact;
  const canonical = resolveCanonicalToolId(toolId);
  return canonical !== toolId ? TOOLS.find((t) => t.id === canonical) : undefined;
}

export function listCatalogTools(filter: ListCatalogToolsFilter = {}): ListCatalogToolsResult {
  const categoryLower = filter.category?.trim().toLowerCase();
  const query = filter.query?.trim();

  const matched = TOOLS.filter((tool) => {
    if (filter.modality && tool.modality !== filter.modality) return false;
    if (filter.section && toolSection(tool) !== filter.section) return false;
    if (categoryLower && tool.category.toLowerCase() !== categoryLower) return false;
    if (query && !matchesQuery(tool, query)) return false;
    return true;
  });

  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const sliced =
    filter.limit !== undefined
      ? matched.slice(offset, offset + Math.max(1, Math.min(300, Math.floor(filter.limit))))
      : matched.slice(offset);

  const tools: ListedMcpCatalogTool[] = sliced.map((tool) => ({
    id: tool.id,
    name: tool.name,
    description: tool.description,
    section: toolSection(tool),
    modality: tool.modality,
    category: tool.category,
    acceptedInputs: [...tool.acceptedInputs],
    executionHint: tool.executionHint ?? "fast",
  }));

  return {
    total: matched.length,
    offset,
    count: tools.length,
    tools,
  };
}

export async function describeCatalogTool(
  toolId: string,
  opts?: {
    isBundleInstalled?: (
      bundleId: string,
      toolId: string,
    ) => Promise<boolean | null> | boolean | null;
  },
): Promise<DescribedCatalogTool> {
  const tool = findCatalogTool(toolId);
  if (!tool) {
    throw new Error(
      `Unknown toolId "${toolId}". Call snapotter_list_tools to search available tool IDs.`,
    );
  }

  ensureToolRegistryLoaded();

  const config = getToolConfig(tool.id);
  const preset = CONVERSION_PRESET_BY_ID[tool.id];
  const baseConfig = !config && preset ? getToolConfig(preset.base) : undefined;
  const effectiveConfig = config ?? baseConfig;

  let settingsSchema: Record<string, unknown>;
  let inputContract: DescribedToolInputContract;

  if (effectiveConfig && !JSON_BODY_NO_FILE_TOOLS.has(tool.id)) {
    settingsSchema = zodToJsonSchema(effectiveConfig.settingsSchema);
    inputContract = {
      requiresFile: (effectiveConfig.minInputs ?? 1) > 0,
      minInputs: effectiveConfig.minInputs ?? 1,
      maxInputs: effectiveConfig.maxInputs ?? 1,
      requestEncoding: "multipart/form-data",
      ...(tool.id === "passport-photo" ? { twoPhase: true } : {}),
    };
  } else {
    const fallback = deriveFallbackFromOpenApi(tool);
    settingsSchema = effectiveConfig
      ? zodToJsonSchema(effectiveConfig.settingsSchema)
      : fallback.settingsSchema;
    inputContract = fallback.inputContract;
  }

  const primaryBundleId = TOOL_BUNDLE_MAP[tool.id];
  const optionalBundleId = TOOL_OPTIONAL_BUNDLE_MAP[tool.id] ?? null;
  const bundleId = primaryBundleId ?? optionalBundleId;
  let aiBundle: DescribedToolAiBundle | null = null;

  if (bundleId) {
    const bundleInfo = FEATURE_BUNDLES[bundleId];
    const installed = opts?.isBundleInstalled
      ? await opts.isBundleInstalled(bundleId, tool.id)
      : null;
    aiBundle = {
      bundleId,
      name: bundleInfo?.name ?? bundleId,
      description: bundleInfo?.description ?? "",
      estimatedSize: bundleInfo?.estimatedSize ?? "unknown",
      required: Boolean(primaryBundleId),
      requiredBundles: getRequiredBundlesForTool(tool.id),
      optionalBundle: optionalBundleId,
      installed,
    };
  }

  return {
    id: tool.id,
    name: tool.name,
    description: tool.description,
    section: toolSection(tool),
    apiPath: apiToolPath(tool),
    modality: tool.modality,
    category: tool.category,
    acceptedInputs: [...tool.acceptedInputs],
    executionHint: tool.executionHint ?? "fast",
    experimental: Boolean(tool.experimental),
    inputContract,
    aiBundle,
    settingsSchema,
  };
}
