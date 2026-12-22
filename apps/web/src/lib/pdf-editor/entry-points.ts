import { extensionFromName } from "@/lib/suggested-tool-handoff";

/** True for a PDF by mime type or by file extension (with or without the dot). */
export function isPdfFile({
  mimeType,
  extension,
}: {
  mimeType?: string | null;
  extension?: string | null;
}): boolean {
  if (mimeType?.toLowerCase() === "application/pdf") return true;
  return extension?.toLowerCase().replace(/^\./, "") === "pdf";
}

/** Files library: any PDF, desktop or mobile (the PDF editor supports both). */
export function canOpenLibraryFileInPdfEditor(file: {
  mimeType?: string | null;
  name?: string | null;
  extension?: string | null;
}): boolean {
  return isPdfFile({
    mimeType: file.mimeType,
    extension: file.extension ?? extensionFromName(file.name),
  });
}

/** Result panel: one finished, single PDF output. */
export function canOpenResultInPdfEditor(result: {
  processing: boolean;
  isDataOutput: boolean;
  isMultiOutput: boolean;
  isBatch: boolean;
  downloadUrl: string | null | undefined;
  extension: string | null | undefined;
}): boolean {
  return (
    !result.processing &&
    !result.isDataOutput &&
    !result.isMultiOutput &&
    !result.isBatch &&
    result.downloadUrl != null &&
    isPdfFile({ extension: result.extension })
  );
}
