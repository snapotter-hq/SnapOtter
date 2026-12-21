import { useEffect } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  IMAGE_ACCEPT,
  imageFiles,
  placeImageFiles,
  registerImagePicker,
  takePickedFiles,
} from "./image-insert";

/**
 * The editor's hidden picture input (the image tool and "Replace image" open
 * it) and the paste handler: a picture pasted from the system clipboard lands
 * in the middle of the current page.
 */
export function ImageInsertInput() {
  const { t } = useTranslation();

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (shouldIgnoreShortcut(event)) return;
      const files = imageFiles(event.clipboardData?.items);
      if (files.length === 0) return;
      const state = usePdfEditorStore.getState();
      const page = state.doc.pages[state.currentPage];
      if (!state.session || !page) return;
      event.preventDefault();
      void placeImageFiles(page.id, null, files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  return (
    <input
      ref={registerImagePicker}
      type="file"
      accept={IMAGE_ACCEPT}
      multiple
      hidden
      tabIndex={-1}
      aria-label={t.pdfEditor.image.choose}
      data-testid="pe-image-input"
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        takePickedFiles(files);
      }}
    />
  );
}
