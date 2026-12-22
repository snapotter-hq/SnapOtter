import { FileText } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { DocumentDialogFrame } from "./document-dialog-frame";

const FIELD_CLASS =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary";

type Fields = { title: string; author: string; subject: string; keywords: string };

function initialFields(): Fields {
  const state = usePdfEditorStore.getState();
  const own = state.doc.document.metadata;
  const original = state.inspect.document?.metadata;
  return {
    title: own?.title ?? original?.title ?? "",
    author: own?.author ?? original?.author ?? "",
    subject: own?.subject ?? original?.subject ?? "",
    keywords: own?.keywords ?? original?.keywords ?? "",
  };
}

/** Title, author, subject and keywords of the saved file, prefilled from the PDF. */
export function MetadataDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.documentTools.metadata;
  const [start] = useState(initialFields);
  const [fields, setFields] = useState<Fields>(start);
  const set = (key: keyof Fields) => (value: string) => setFields((f) => ({ ...f, [key]: value }));

  const save = () => {
    const changed = (Object.keys(fields) as (keyof Fields)[]).some((k) => fields[k] !== start[k]);
    // Writing metadata drops the file's XMP copy, so an untouched form writes nothing.
    if (changed) usePdfEditorStore.getState().updateDocumentOps({ metadata: fields });
    onClose();
  };

  const input = (
    key: keyof Fields,
    label: string,
    max: number,
    testId: string,
    autoFocus = false,
  ) => (
    <label className="mt-3 block text-sm first:mt-0">
      <span className="mb-1 block font-medium text-foreground">{label}</span>
      <input
        type="text"
        // biome-ignore lint/a11y/noAutofocus: the dialog opens on its first field
        autoFocus={autoFocus}
        data-testid={testId}
        value={fields[key]}
        maxLength={max}
        onChange={(event) => set(key)(event.target.value)}
        className={FIELD_CLASS}
      />
    </label>
  );

  return (
    <DocumentDialogFrame
      testId="pe-metadata-dialog"
      title={labels.title}
      icon={<FileText size={15} aria-hidden="true" />}
      onClose={onClose}
      onSubmit={save}
      footer={
        <div className="ms-auto flex gap-2">
          <button
            type="button"
            data-testid="pe-metadata-cancel"
            onClick={onClose}
            className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"
          >
            {t.common.cancel}
          </button>
          <button
            type="submit"
            data-testid="pe-metadata-save"
            className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            {labels.apply}
          </button>
        </div>
      }
    >
      {input("title", labels.titleField, 1000, "pe-metadata-title", true)}
      {input("author", labels.author, 1000, "pe-metadata-author")}
      {input("subject", labels.subject, 1000, "pe-metadata-subject")}
      {input("keywords", labels.keywords, 2000, "pe-metadata-keywords")}
      <p className="mt-3 text-xs text-muted-foreground">{labels.note}</p>
    </DocumentDialogFrame>
  );
}
