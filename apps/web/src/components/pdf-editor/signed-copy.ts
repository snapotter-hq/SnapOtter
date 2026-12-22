import { toast } from "sonner";
import { currentTranslations } from "@/lib/current-translations";
import { openSavedResult } from "@/lib/pdf-editor/document-opener";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { type SignedCopy, useSignUi } from "./sign-store";

/** Open the signed copy in place of the open document, closing the certificate dialog. */
export async function openSignedCopyNow(copy: SignedCopy): Promise<void> {
  useSignUi.setState({ pendingCopyOpen: null, openingCopy: true });
  try {
    await openSavedResult(copy.downloadUrl, copy.filename);
    useSignUi.getState().closeCert();
  } catch {
    toast.error(currentTranslations().pdfEditor.cert.openFailed, { id: "pdf-editor-sign" });
  } finally {
    useSignUi.setState({ openingCopy: false });
  }
}

/**
 * Open the signed copy, first asking whether to drop unsaved edits of the
 * open document (the same question as closing it).
 */
export async function requestOpenSignedCopy(copy: SignedCopy): Promise<void> {
  if (usePdfEditorStore.getState().dirty) {
    useSignUi.setState({ pendingCopyOpen: copy });
    return;
  }
  await openSignedCopyNow(copy);
}
