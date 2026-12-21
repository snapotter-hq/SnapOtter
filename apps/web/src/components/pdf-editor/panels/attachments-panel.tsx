import { Paperclip } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { formatFileSize } from "@/lib/format";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { PanelEmpty } from "./panel-empty";

/** Read-only list from inspect; adding and removing comes with the attachments task. */
export function AttachmentsPanel(_props: LeftPanelTabProps) {
  const { t } = useTranslation();
  const attachments = usePdfEditorStore((s) => s.inspect.document?.attachments ?? []);
  if (attachments.length === 0) {
    return (
      <PanelEmpty testId="pe-panel-attachments">{t.pdfEditor.panels.attachmentsEmpty}</PanelEmpty>
    );
  }
  return (
    <ul
      data-testid="pe-panel-attachments"
      className="flex h-full flex-col gap-1 overflow-y-auto p-2"
    >
      {attachments.map((file) => (
        <li key={file.name} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm">
          <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-foreground" title={file.filename}>
            {file.filename || file.name}
          </span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {formatFileSize(file.size)}
          </span>
        </li>
      ))}
    </ul>
  );
}
