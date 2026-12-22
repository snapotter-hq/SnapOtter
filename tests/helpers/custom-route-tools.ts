import { TOOLS } from "@snapotter/shared";

/**
 * Tools that serve their own HTTP route instead of the standard factory POST
 * endpoint, so the generated factory matrices must not drive them.
 *
 * chart-maker is deliberately absent: it calls createToolRoute
 * (apps/api/src/routes/tools/chart-maker.ts) and is covered by the multimodal
 * matrix. Adding it back hides its CSV/JSON fixtures from that matrix (#1200).
 */
export const CUSTOM_ROUTE_TOOLS = new Set([
  "aspect-ratio-calculator",
  "barcode-generate",
  "base64",
  "convert-case",
  "edit-pdf",
  "html-to-image",
  "passport-photo",
  "proportion-calculator",
  "qr-generate",
]);

/**
 * Non-image tools the multimodal matrix drives through the factory endpoint.
 * Everything else is either image-modality (covered by the image matrix) or a
 * custom route (covered by its own suite).
 */
export function nonImageFactoryTools(): typeof TOOLS {
  return TOOLS.filter((tool) => tool.modality !== "image" && !CUSTOM_ROUTE_TOOLS.has(tool.id));
}
