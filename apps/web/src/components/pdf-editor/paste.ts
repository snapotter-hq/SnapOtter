import { useEffect } from "react";
import { shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { imageFiles, placeImageFiles } from "./image-insert";
import { pasteClipboard } from "./selection-actions";

/**
 * The editor's one paste path, for the paste event (Ctrl/Cmd+V, the browser
 * menu) and the object menu: pictures on the system clipboard are placed on
 * the current page; otherwise the objects copied in the editor are pasted.
 * The object menu passes no clipboard data, so it pastes editor objects.
 */
export function pasteInto(data: DataTransfer | null): boolean {
  const files = imageFiles(data?.items);
  if (files.length > 0) {
    const state = usePdfEditorStore.getState();
    const page = state.doc.pages[state.currentPage];
    if (!state.session || !page) return false;
    void placeImageFiles(page.id, null, files);
    return true;
  }
  return pasteClipboard();
}

/** Window paste events outside fields and dialogs go to pasteInto. */
export function useEditorPaste(): void {
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (shouldIgnoreShortcut(event)) return;
      if (pasteInto(event.clipboardData)) event.preventDefault();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
}
