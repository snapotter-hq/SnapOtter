import { COMPRESS_PRESETS } from "./compress-presets.js";
import { CONVERSION_PRESETS } from "./conversion-presets.js";
import { toolSection } from "./section.js";
import type { Tool } from "./types.js";

export const TOOL_DOCS_BASE_URL = "https://docs.snapotter.com";

/**
 * Tools with no page under apps/docs/tools/<section>/<toolId>.md.
 *
 * Conversion and compress presets are covered by one collective page each
 * rather than a page per preset, and a few shipped tools have no page yet.
 * The drift test in tests/unit/shared/tool-docs.test.ts keeps this set in
 * step with the docs folder.
 */
const UNLINKED_TOOL_IDS = new Set<string>([
  ...CONVERSION_PRESETS.map((preset) => preset.id),
  ...COMPRESS_PRESETS.map((preset) => preset.id),
  "remove-gif-background",
  "rounded-crop",
  "image-dpi",
  "signature-for-forms",
  "document-scanner",
  "fill-pdf-form",
]);

/**
 * The English documentation page for a tool, or null when it has none.
 *
 * Callers render the link from this result instead of composing a URL, so a
 * tool without a page simply shows nothing. Linking English avoids probing
 * whether a translated page exists.
 */
export function toolDocsUrl(tool: Pick<Tool, "id" | "modality" | "acceptedInputs">): string | null {
  if (UNLINKED_TOOL_IDS.has(tool.id)) return null;
  return `${TOOL_DOCS_BASE_URL}/tools/${toolSection(tool)}/${tool.id}`;
}
