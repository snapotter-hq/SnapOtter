import { CATALOG } from "./catalog.generated.js";
import type { CatalogTool } from "./catalog-types.js";
import { usageError } from "./errors.js";

export type { CatalogTool };

export function findTool(id: string): CatalogTool | undefined {
  return CATALOG.find((tool) => tool.id === id);
}

export function requireTool(id: string): CatalogTool {
  const tool = findTool(id);
  if (!tool) {
    throw usageError(
      `Unknown tool "${id}".`,
      "Run `snapotter tools` for the ids this build knows.",
    );
  }
  return tool;
}

/** Path the API serves a catalog tool on. */
export function toolApiPath(tool: CatalogTool): string {
  return `/api/v1/tools/${tool.section}/${tool.id}`;
}

export function listTools(section?: string): CatalogTool[] {
  return section ? CATALOG.filter((tool) => tool.section === section) : CATALOG;
}
