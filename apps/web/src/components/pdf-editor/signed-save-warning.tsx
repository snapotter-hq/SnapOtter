import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { useSignUi } from "./sign-store";
import { openSignedCopyNow } from "./signed-copy";

/** "This PDF is digitally signed": asked before a save that would break its signatures. */
export function SignedSaveWarning() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.signedWarning;
  const answer = useSignUi((s) => s.confirmSave);
  if (!answer) return null;
  return (
    <ConfirmDialog
      title={labels.title}
      body={labels.body}
      confirmLabel={labels.confirm}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  );
}

/** "Close this PDF?" before a signed copy replaces a document with unsaved edits. */
export function SignedCopyOpenConfirm() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.closeConfirm;
  const pending = useSignUi((s) => s.pendingCopyOpen);
  if (!pending) return null;
  return (
    <ConfirmDialog
      title={labels.title}
      body={labels.body}
      confirmLabel={labels.confirm}
      onConfirm={() => void openSignedCopyNow(pending)}
      onCancel={() => useSignUi.setState({ pendingCopyOpen: null })}
    />
  );
}
