import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { redactionSummary } from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useRedactionUi } from "./redaction-store";

/** "Redactions permanently remove content": asked before the first save of a session with redactions. */
export function RedactionSaveWarning() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.redact;
  const answer = useRedactionUi((s) => s.confirmSave);
  const doc = usePdfEditorStore((s) => s.doc);
  if (!answer) return null;
  const summary = redactionSummary(doc);
  return (
    <ConfirmDialog
      title={labels.confirmTitle}
      body={format(labels.confirmBody, { marks: summary.marks, searches: summary.searches })}
      confirmLabel={labels.confirmAction}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  );
}
