import { Download, Paperclip, Plus, Trash2 } from "lucide-react";
import { useMemo, useRef } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { downloadBlob, formatFileSize } from "@/lib/download";
import { format } from "@/lib/format";
import { isAbortError } from "@/lib/pdf-editor/api";
import { getAsset, uploadEditorAsset } from "@/lib/pdf-editor/assets";
import {
  type AttachmentRow,
  addAttachment,
  attachmentRows,
  removeAttachment,
  uniqueAttachmentName,
} from "@/lib/pdf-editor/attachments";
import { pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import { withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { usePdfDocuments } from "../pdf-documents-context";

/** Files embedded in the PDF: download the ones it has, add new ones, remove any. */
export function AttachmentsPanel(_props: LeftPanelTabProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.documentTools.attachments;
  const original = usePdfEditorStore((s) => s.inspect.document?.attachments);
  const ops = usePdfEditorStore((s) => s.doc.document.attachments);
  const updateDocumentOps = usePdfEditorStore((s) => s.updateDocumentOps);
  const documents = usePdfDocuments();
  const inputRef = useRef<HTMLInputElement>(null);

  const originals = useMemo(() => original ?? [], [original]);
  const rows = useMemo(
    () => attachmentRows(originals, ops, (assetId) => getAsset(assetId)?.blob.size ?? 0),
    [originals, ops],
  );

  const download = async (row: AttachmentRow) => {
    try {
      if (row.assetId) {
        const blob = getAsset(row.assetId)?.blob;
        if (blob) downloadBlob(blob, row.name);
        return;
      }
      const proxy = documents.get("base")?.proxy;
      const found = (await proxy?.getAttachments())?.get(row.name);
      const content = found?.content ?? (await proxy?.getAttachmentContent(row.name));
      if (!content) throw new Error("empty");
      downloadBlob(new Blob([content as Uint8Array<ArrayBuffer>]), found?.filename || row.name);
    } catch {
      toast.error(format(labels.downloadFailed, { name: row.name }));
    }
  };

  const remove = (row: AttachmentRow) => {
    updateDocumentOps({ attachments: removeAttachment(ops, row, originals) });
  };

  const addFiles = async (files: File[]) => {
    for (const file of files) {
      const state = usePdfEditorStore.getState();
      const session = state.session;
      if (!session) return;
      const current = attachmentRows(
        state.inspect.document?.attachments ?? [],
        state.doc.document.attachments,
        () => 0,
      );
      const name = uniqueAttachmentName(
        file.name || labels.defaultName,
        new Set(current.map((r) => r.name)),
      );
      try {
        const { assetId } = await withSessionRecovery((sessionId) =>
          uploadEditorAsset(sessionId, file, "attachment"),
        );
        const next = addAttachment(usePdfEditorStore.getState().doc.document.attachments, {
          assetId,
          name,
          description: "",
        });
        if (!next) {
          toast.error(labels.tooMany);
          return;
        }
        usePdfEditorStore.getState().updateDocumentOps({ attachments: next });
      } catch (err) {
        if (isAbortError(err)) return;
        toast.error(
          format(labels.addFailed, { name: file.name, error: pdfEditorErrorMessage(t, err) }),
        );
      }
    }
  };

  return (
    <div data-testid="pe-panel-attachments" className="flex h-full flex-col">
      <div className="shrink-0 px-2 pt-1 pb-2">
        <button
          type="button"
          data-testid="pe-attachment-add"
          onClick={() => inputRef.current?.click()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-sm text-foreground hover:bg-muted"
        >
          <Plus size={14} aria-hidden="true" />
          {labels.add}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          data-testid="pe-attachment-input"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            if (files.length > 0) void addFiles(files);
          }}
        />
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          {t.pdfEditor.panels.attachmentsEmpty}
        </p>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
          {rows.map((row) => (
            <li
              key={`${row.origin}:${row.name}`}
              data-testid="pe-attachment-row"
              className="flex items-center gap-1 rounded px-2 py-1 text-sm hover:bg-muted/60"
            >
              <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-foreground" title={row.filename}>
                {row.filename}
                {row.origin === "added" && (
                  <span className="ms-1.5 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">
                    {labels.added}
                  </span>
                )}
              </span>
              {row.size > 0 && (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatFileSize(row.size)}
                </span>
              )}
              <button
                type="button"
                data-testid="pe-attachment-download"
                aria-label={format(labels.download, { name: row.filename })}
                title={format(labels.download, { name: row.filename })}
                onClick={() => void download(row)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Download size={14} />
              </button>
              <button
                type="button"
                data-testid="pe-attachment-remove"
                aria-label={format(labels.remove, { name: row.filename })}
                title={format(labels.remove, { name: row.filename })}
                onClick={() => remove(row)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
