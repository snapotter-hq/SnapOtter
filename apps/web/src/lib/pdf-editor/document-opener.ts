/*
 * The editor page registers how it opens a PDF, so a panel or dialog deep in
 * the shell (the signed copy after certificate signing) can open another file
 * the same way the welcome screen does.
 */

type DocumentOpener = (file: File) => void;

let opener: DocumentOpener | null = null;

/** Register the page's open function; returns a function that removes it. */
export function registerDocumentOpener(next: DocumentOpener): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = null;
  };
}

/** Open a PDF in the editor, replacing the open one. False when no page is listening. */
export function openDocumentFile(file: File): boolean {
  if (!opener) return false;
  opener(file);
  return true;
}

/** Fetch a saved result and open it in the editor. */
export async function openSavedResult(downloadUrl: string, filename: string): Promise<void> {
  const res = await fetch(downloadUrl);
  if (!res.ok) throw new Error(`saved result fetch ${res.status}`);
  const blob = await res.blob();
  if (!openDocumentFile(new File([blob], filename, { type: "application/pdf" }))) {
    throw new Error("no document opener");
  }
}
