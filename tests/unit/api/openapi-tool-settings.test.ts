import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  type AnyToolRouteConfig,
  getToolConfig,
} from "../../../apps/api/src/routes/tool-factory.js";
import { registerToolSet } from "../../../apps/api/src/routes/tools/index.js";
import { SPEC_PATH, toolIdForPath } from "../../../scripts/api-examples/generate.mjs";
import { TOOL_SETTINGS_EXAMPLES } from "../../../scripts/api-examples/tool-settings.mjs";

interface Node {
  schema?: { properties?: Record<string, unknown> };
  example?: { settings?: string };
}
interface Operation {
  operationId: string;
  requestBody?: { content?: Record<string, Node> };
}
type Spec = { paths: Record<string, Record<string, Operation>> };
interface DocumentedExample {
  label: string;
  settings: string;
  config: AnyToolRouteConfig;
}

const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
const app = {
  post: () => undefined,
  get: () => undefined,
  delete: () => undefined,
  log: { info: () => undefined },
} as unknown as FastifyInstance;
registerToolSet(app, new Set());

const spec = load(readFileSync(SPEC_PATH, "utf8")) as Spec;

/**
 * Every documented request example that carries a `settings` JSON string, with
 * the tool its path names. Custom routes (image-to-base64, pdf-to-image, the
 * conversion presets built on them) keep their schema in the route file and
 * register no config, so there is nothing here to parse their example against.
 */
const documented = Object.entries(spec.paths).flatMap(([path, item]) =>
  METHODS.flatMap((method) => {
    const op = item[method];
    if (!op) return [];
    const toolId = toolIdForPath(path);
    return Object.entries(op.requestBody?.content ?? {}).flatMap(([media, node]) => {
      const settings = node.example?.settings;
      if (!node.schema?.properties?.settings || typeof settings !== "string") return [];
      return [{ label: `${method.toUpperCase()} ${path} (${media})`, toolId, settings }];
    });
  }),
);

const withSchema: DocumentedExample[] = [];
for (const entry of documented) {
  const config = entry.toolId === undefined ? undefined : getToolConfig(entry.toolId);
  if (config) withSchema.push({ label: entry.label, settings: entry.settings, config });
}

const issuesOf = (
  settings: unknown,
  schema: z.ZodType<unknown, z.ZodTypeDef, unknown>,
): string[] => {
  const parsed = schema.safeParse(settings);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join(".") || "$"}: ${issue.message}`);
};

describe("documented tool settings examples", () => {
  it("parses every documented example against the tool's own schema", () => {
    const failures = withSchema.flatMap((entry) => {
      const issues = issuesOf(JSON.parse(entry.settings), entry.config.settingsSchema);
      return issues.length > 0 ? [`${entry.label}: ${issues.join("; ")}`] : [];
    });
    expect(failures).toEqual([]);
    expect(withSchema.length).toBeGreaterThan(0);
  });

  it("gives a curated example to every documented tool that rejects an empty object", () => {
    const missing = new Set<string>();
    for (const entry of withSchema) {
      const { toolId, settingsSchema } = entry.config;
      if (!settingsSchema.safeParse({}).success && TOOL_SETTINGS_EXAMPLES[toolId] === undefined)
        missing.add(toolId);
    }
    expect([...missing].sort()).toEqual([]);
  });

  it("only names registered tools, and every curated example parses", () => {
    const unknown: string[] = [];
    const invalid: string[] = [];
    for (const [toolId, settings] of Object.entries(TOOL_SETTINGS_EXAMPLES)) {
      const config = getToolConfig(toolId);
      if (!config) {
        unknown.push(toolId);
        continue;
      }
      const issues = issuesOf(settings, config.settingsSchema);
      if (issues.length > 0) invalid.push(`${toolId}: ${issues.join("; ")}`);
    }
    expect({ unknown, invalid }).toEqual({ unknown: [], invalid: [] });
  });
});
