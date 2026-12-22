import { useState } from "react";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { redactionSummary } from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useRedactionUi } from "./redaction-store";

/**
 * "Save with redactions?": what the save removes, with "Also remove document
 * metadata" switched on until the user chooses otherwise. The choice is
 * written to export.scrubMetadata when the save goes ahead.
 */
function RedactionConfirm({ answer }: { answer: (go: boolean) => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.redact;
  const doc = usePdfEditorStore((s) => s.doc);
  const [scrub, setScrub] = useState(() =>
    useRedactionUi.getState().scrubChosen
      ? usePdfEditorStore.getState().doc.export.scrubMetadata
      : true,
  );
  const summary = redactionSummary(doc);
  return (
    <ConfirmDialog
      title={labels.confirmTitle}
      body={format(labels.confirmBody, { marks: summary.marks, searches: summary.searches })}
      confirmLabel={labels.confirmAction}
      onConfirm={() => {
        const store = usePdfEditorStore.getState();
        if (store.doc.export.scrubMetadata !== scrub) store.updateExport({ scrubMetadata: scrub });
        useRedactionUi.getState().setScrubChosen();
        answer(true);
      }}
      onCancel={() => answer(false)}
    >
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          data-testid="pe-redact-confirm-scrub"
          checked={scrub}
          onChange={(event) => setScrub(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-primary"
        />
        <span className="flex flex-col gap-0.5">
          {labels.scrubMetadata}
          <span className="text-xs text-muted-foreground">{labels.scrubHint}</span>
        </span>
      </label>
    </ConfirmDialog>
  );
}

export function RedactionSaveWarning() {
  const answer = useRedactionUi((s) => s.confirmSave);
  return answer ? <RedactionConfirm answer={answer} /> : null;
}
