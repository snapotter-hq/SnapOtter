import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { useSignUi } from "./sign-store";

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
