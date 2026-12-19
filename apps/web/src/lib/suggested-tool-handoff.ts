import { TOOLS, type Tool } from "@snapotter/shared";
import { serverUrl } from "@/lib/app-url";
import type { FileEntry } from "@/stores/file-store";
import { getSuggestedTools } from "./suggested-tools";

/** The panel shows at most three; the map can carry more follow-ups than fit. */
const MAX_SUGGESTIONS = 3;

/**
 * Types the panel passes when no real extension was available. `FILE` comes
 * from the tool page's filename parsing and `DOWNLOAD` from a URL basename
 * that carries none, so neither can pick a compatible next tool.
 */
const GENERIC_TYPES = new Set(["file", "download"]);

export interface HandoffFile {
  entryId: string;
  file: File;
}

function cleanExtension(value: string): string | null {
  const extension = value.replace(/^\./, "").toLowerCase();
  if (!/^[a-z0-9]{1,8}$/.test(extension) || GENERIC_TYPES.has(extension)) return null;
  return `.${extension}`;
}

/**
 * The extension of the result the panel is showing. The tool page already
 * derives `fileType` from the result's filename, which for a single run is the
 * server's output name (the real post-conversion format, not the input's).
 */
export function normalizeExtension(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.includes("/")) {
    const subtype = trimmed.split("/").pop() ?? "";
    // image/svg+xml and application/vnd...: the useful part before any suffix.
    return cleanExtension(subtype.replace(/^x-/, "").replace(/\+.*$/, ""));
  }
  return cleanExtension(trimmed.split(/[?#]/)[0]);
}

/** The last path segment of a result URL, decoded, when it carries one. */
export function filenameFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const path = url.split(/[?#]/)[0];
  const last = path.split("/").pop();
  if (!last) return null;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export function extensionFromName(name: string | null | undefined): string | null {
  if (!name) return null;
  const base = filenameFromUrl(name);
  if (!base?.includes(".")) return null;
  return cleanExtension(base.split(".").pop() ?? "");
}

/** The result's real output extension, from the type, filename, or URL. */
export function outputExtension(
  fileType: string | null | undefined,
  filename: string | null | undefined,
  downloadUrl: string | null | undefined,
): string | null {
  return (
    normalizeExtension(fileType) ??
    extensionFromName(filename) ??
    extensionFromName(filenameFromUrl(downloadUrl))
  );
}

/**
 * The curated next tools that can read this result. The map's default
 * fallback is deliberately not used: resize/compress/convert are wrong for
 * audio, video, and PDF, so a tool with no entry shows no row at all.
 */
export function compatibleSuggestedTools(
  currentToolId: string,
  extension: string | null,
  isVisible: (tool: Tool) => boolean,
): Tool[] {
  if (!extension) return [];
  const wanted = extension.toLowerCase();
  return getSuggestedTools(currentToolId, { fallback: false })
    .map((id) => TOOLS.find((tool) => tool.id === id))
    .filter(
      (tool): tool is Tool =>
        tool != null &&
        isVisible(tool) &&
        (tool.acceptedInputs.length === 0 || tool.acceptedInputs.includes(wanted)),
    )
    .slice(0, MAX_SUGGESTIONS);
}

/**
 * Which results the chip carries over: every successful file of a batch, or
 * just the result the panel is showing for a single run.
 */
export function handoffEntries(
  entries: FileEntry[],
  {
    batch,
    selectedIndex,
    downloadUrl,
  }: { batch: boolean; selectedIndex: number; downloadUrl: string | null },
): FileEntry[] {
  if (batch) {
    return entries.filter((entry) => entry.status === "completed" && entry.processedUrl != null);
  }
  const byUrl = downloadUrl
    ? entries.find((entry) => entry.processedUrl === downloadUrl && entry.status === "completed")
    : undefined;
  const fallback = entries[selectedIndex];
  const entry = byUrl ?? (fallback?.status === "completed" ? fallback : undefined);
  return entry?.processedUrl ? [entry] : [];
}

function handoffFilename(entry: FileEntry): string {
  if (entry.processedFilename) return entry.processedFilename;
  const fromUrl = filenameFromUrl(entry.processedUrl);
  if (fromUrl && extensionFromName(fromUrl)) return fromUrl;
  return entry.file.name;
}

/**
 * Loads each result as a File the next tool can start with. Server-held
 * results are fetched from the URL they are already served at; client-held
 * batch results are blob URLs. Nothing is uploaded back, and a result that
 * cannot be read is dropped so the remaining successes still go through.
 */
export async function buildHandoffFiles(entries: FileEntry[]): Promise<HandoffFile[]> {
  const outcomes = await Promise.allSettled(
    entries.map(async (entry): Promise<HandoffFile> => {
      const url = serverUrl(entry.processedUrl);
      if (!url) throw new Error(`No result URL for ${entry.id}`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Result fetch failed with HTTP ${res.status}`);
      const blob = await res.blob();
      const name = handoffFilename(entry);
      const type = blob.type || entry.file.type || undefined;
      return { entryId: entry.id, file: new File([blob], name, type ? { type } : undefined) };
    }),
  );

  const files: HandoffFile[] = [];
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status === "fulfilled") {
      files.push(outcome.value);
    } else {
      console.error(`[review-panel] failed to hand off ${entries[index]?.id}`, outcome.reason);
    }
  }
  return files;
}
