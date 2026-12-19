import { TOOLS } from "@snapotter/shared";

/** A tool's section-prefixed page route (e.g. "/image/resize"), or "/" if unknown. */
export function routeOf(id: string): string {
  return TOOLS.find((tool) => tool.id === id)?.route ?? "/";
}
