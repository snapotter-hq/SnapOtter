import {
  type FeatureBundleState,
  getRequiredBundlesForTool,
  isToolDisabled,
  TOOLS,
  type Tool,
} from "@snapotter/shared";
import { formatHeaders } from "@/lib/api";
import { serverUrl } from "@/lib/app-url";
import { filenameFromUrl, normalizeExtension } from "@/lib/suggested-tool-handoff";

/** Server-decoded raster extensions routed through convert -> PNG when opening in the editor. */
export const EDITOR_SERVER_DECODED_EXTS = new Set([
  "psd",
  "tga",
  "exr",
  "hdr",
  "tiff",
  "tif",
  "heic",
  "heif",
  "hif",
  "jxl",
  "jp2",
  "qoi",
  "ppm",
  "pgm",
  "pbm",
  "eps",
]);

/** Single-image extensions the editor can open directly or via server conversion. */
export const EDITOR_OPENABLE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".svg",
  ".ico",
  ".apng",
  ".cur",
  ...[...EDITOR_SERVER_DECODED_EXTS].map((ext) => `.${ext}`),
]);

/** Curated tools offered from the editor File > Run a tool on this submenu. */
export const EDITOR_HANDOFF_TOOL_IDS = [
  "compress",
  "convert",
  "remove-background",
  "upscale",
] as const;

export type EditorHandoffToolId = (typeof EDITOR_HANDOFF_TOOL_IDS)[number];

export interface EditorHandoff {
  file: File;
  /** True when the caller already confirmed replacing any unsaved editor edits. */
  replaceConfirmed?: boolean;
}

let pendingHandoff: EditorHandoff | null = null;

/**
 * Store a File to open on the next /editor mount. Shared module slot avoids
 * bloating URLs or browser history state with large image blobs.
 */
export function setEditorHandoff(file: File, options?: { replaceConfirmed?: boolean }): void {
  pendingHandoff = {
    file,
    replaceConfirmed: options?.replaceConfirmed,
  };
}

export function hasEditorHandoff(): boolean {
  return pendingHandoff !== null;
}

export function consumeEditorHandoff(): EditorHandoff | null {
  const handoff = pendingHandoff;
  pendingHandoff = null;
  return handoff;
}

export function clearEditorHandoff(): void {
  pendingHandoff = null;
}

export function isEditorOpenableImage(extension: string | null | undefined): boolean {
  if (!extension) return false;
  const normalized = extension.startsWith(".")
    ? extension.toLowerCase()
    : `.${extension.toLowerCase()}`;
  return EDITOR_OPENABLE_EXTENSIONS.has(normalized);
}

/** Resolve curated tool targets available for the current instance settings and bundles. */
export function availableEditorHandoffTools({
  disabledTools,
  experimentalEnabled,
  bundles,
  featuresLoaded,
}: {
  disabledTools: string[];
  experimentalEnabled: boolean;
  bundles: FeatureBundleState[];
  featuresLoaded: boolean;
}): Tool[] {
  const bundlesById = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  return EDITOR_HANDOFF_TOOL_IDS.flatMap((id) => {
    const tool = TOOLS.find((candidate) => candidate.id === id);
    if (!tool || tool.disabled) return [];
    if (isToolDisabled(tool.id, disabledTools)) return [];
    if (tool.experimental && !experimentalEnabled) return [];
    if (
      featuresLoaded &&
      !getRequiredBundlesForTool(tool.id).every(
        (bundleId) => bundlesById.get(bundleId)?.status === "installed",
      )
    ) {
      return [];
    }
    return [tool];
  });
}

function resolveHandoffFilename(
  filename: string | null | undefined,
  fileType: string | null | undefined,
  downloadUrl: string,
  mimeType: string,
): string {
  const trimmed = filename?.trim();
  if (trimmed?.includes(".")) return trimmed;
  const fromUrl = filenameFromUrl(downloadUrl);
  if (fromUrl?.includes(".")) return fromUrl;
  const ext = normalizeExtension(fileType) ?? normalizeExtension(mimeType) ?? ".png";
  const base = trimmed || "image";
  return base.endsWith(ext) ? base : `${base}${ext}`;
}

/** Fetch a processed result URL into a File ready for EditorPage intake. */
export async function fetchEditorHandoffFile({
  downloadUrl,
  filename,
  fileType,
  signal,
}: {
  downloadUrl: string;
  filename?: string | null;
  fileType?: string | null;
  signal?: AbortSignal;
}): Promise<File> {
  const resolved = serverUrl(downloadUrl);
  if (!resolved) {
    throw new Error("Missing result download URL");
  }
  const res = await fetch(resolved, {
    ...(resolved.startsWith("blob:") ? {} : { headers: formatHeaders() }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Result fetch failed with HTTP ${res.status}`);
  }
  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error("Result image was empty");
  }
  const name = resolveHandoffFilename(filename, fileType, resolved, blob.type);
  const type = blob.type || undefined;
  return new File([blob], name, type ? { type } : undefined);
}
