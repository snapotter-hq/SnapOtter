const TOOL_SUGGESTIONS: Record<string, string[]> = {
  resize: ["compress", "convert", "watermark-text", "strip-metadata"],
  crop: ["resize", "compress", "convert"],
  rotate: ["crop", "resize", "compress"],
  convert: ["compress", "strip-metadata", "watermark-text"],
  compress: ["convert", "strip-metadata", "watermark-text"],
  "strip-metadata": ["compress", "convert"],
  "adjust-colors": ["compress", "convert", "resize"],
  "replace-color": ["compress", "convert"],
  "remove-background": ["resize", "compress", "convert"],
  upscale: ["compress", "convert"],
  "smart-crop": ["resize", "compress"],
  "image-enhancement": ["adjust-colors", "upscale", "compress"],
  "watermark-text": ["compress", "convert"],
  "watermark-image": ["compress", "convert"],
  "text-overlay": ["compress", "convert"],
  annotate: ["beautify", "compress", "convert", "resize"],
  beautify: ["annotate", "compress", "convert", "resize"],
  colorize: ["adjust-colors", "image-enhancement", "upscale", "compress"],
  "restore-photo": ["colorize", "upscale", "image-enhancement", "adjust-colors"],
  sharpening: ["adjust-colors", "compress", "convert", "resize"],
  border: ["compress", "convert", "resize"],
};

const DEFAULT_SUGGESTIONS = ["resize", "compress", "convert"];

/**
 * The curated next tools for a result. `fallback` keeps the historical
 * default for callers that can show a generic row; the review panel passes
 * false because resize and compress are wrong follow-ups for audio, video,
 * and PDF results.
 */
export function getSuggestedTools(
  currentToolId: string,
  { fallback = true }: { fallback?: boolean } = {},
): string[] {
  const suggestions = TOOL_SUGGESTIONS[currentToolId];
  if (suggestions) return suggestions;
  return fallback ? DEFAULT_SUGGESTIONS : [];
}
