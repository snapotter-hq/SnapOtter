export interface PdfEditorHandoff {
  file: File;
  /** Library file the PDF came from, so Save to library can add a version. */
  fileId?: string;
  /** True when the caller already confirmed replacing any unsaved editor edits. */
  replaceConfirmed?: boolean;
  /** The entry point, for the opened event; a handoff without one counts as "direct". */
  source?: "files" | "result" | "tool";
}

let pendingHandoff: PdfEditorHandoff | null = null;

/**
 * Store a PDF to open on the next /pdf-editor mount. A module slot keeps large
 * files out of URLs and history state, same as the image editor's handoff.
 */
export function setPdfEditorHandoff(handoff: PdfEditorHandoff): void {
  pendingHandoff = handoff;
}

export function hasPdfEditorHandoff(): boolean {
  return pendingHandoff !== null;
}

export function consumePdfEditorHandoff(): PdfEditorHandoff | null {
  const handoff = pendingHandoff;
  pendingHandoff = null;
  return handoff;
}

export function clearPdfEditorHandoff(): void {
  pendingHandoff = null;
}
