import { FilePen, FileUp, FolderOpen, LoaderCircle, TriangleAlert } from "lucide-react";
import { type DragEvent, type ReactNode, useId, useState } from "react";
import { FileLibraryModal } from "@/components/common/file-library-modal";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { OpenRequest, OpenState } from "./use-pdf-open";

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

interface PdfEditorWelcomeProps {
  state: OpenState;
  onOpen: (request: OpenRequest) => void;
  onRetry: () => void;
  onCancel: () => void;
  /** Shown under the open card when idle (unsaved drafts). */
  footer?: ReactNode;
}

/** The empty editor: drop or pick a PDF, open one from the library, and watch it upload. */
export function PdfEditorWelcome({
  state,
  onOpen,
  onRetry,
  onCancel,
  footer,
}: PdfEditorWelcomeProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.welcome;
  const { libraryEnabled } = useAuth();
  const inputId = useId();
  const [dragOver, setDragOver] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [rejected, setRejected] = useState(false);

  const accept = (file: File | undefined, fileId?: string) => {
    if (!file) return false;
    if (!isPdfFile(file)) {
      setRejected(true);
      return false;
    }
    setRejected(false);
    onOpen({ file, ...(fileId ? { fileId } : {}) });
    return true;
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    accept(event.dataTransfer?.files[0]);
  };

  const busy = state.phase === "uploading" || state.phase === "preparing";
  const error = state.phase === "error" ? state : null;

  return (
    <section
      aria-label={labels.heading}
      data-testid="pe-welcome"
      onDragOver={(event) => {
        event.preventDefault();
        if (!busy) setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={busy ? (event) => event.preventDefault() : onDrop}
      className="flex flex-1 flex-col items-center justify-center-safe gap-4 overflow-y-auto bg-muted/30 p-4"
    >
      <div
        className={cn(
          "flex w-full max-w-md flex-col items-center gap-5 rounded-2xl border-2 border-dashed bg-card px-6 py-10 text-center transition-colors sm:px-10",
          dragOver ? "border-primary bg-primary/5" : "border-border",
        )}
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
          <FilePen className="h-7 w-7 text-primary" aria-hidden="true" />
        </div>

        {busy ? (
          <OpenProgress state={state} onCancel={onCancel} />
        ) : (
          <>
            <div className="space-y-1.5">
              <h1 className="flex items-center justify-center gap-2 text-xl font-semibold text-foreground">
                {labels.heading}
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-ink">
                  {t.sidebar.pdfEditorBadge}
                </span>
              </h1>
              <p className="text-sm text-muted-foreground">
                {dragOver ? labels.dropActive : labels.description}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                data-testid="pe-open-error"
                className="w-full rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-start text-sm"
              >
                <p className="flex items-center gap-1.5 font-medium text-foreground">
                  <TriangleAlert
                    size={14}
                    className="shrink-0 text-destructive"
                    aria-hidden="true"
                  />
                  {t.pdfEditor.open.failedTitle}
                </p>
                <p className="mt-1 text-muted-foreground">{error.message}</p>
                <button
                  type="button"
                  data-testid="pe-open-retry"
                  onClick={onRetry}
                  className="mt-2 text-xs font-medium text-primary-ink underline-offset-2 hover:underline"
                >
                  {t.pdfEditor.open.retry}
                </button>
              </div>
            )}
            {rejected && (
              <p
                role="alert"
                data-testid="pe-open-not-pdf"
                className="text-sm text-destructive-ink"
              >
                {labels.notPdf}
              </p>
            )}

            <div className="flex w-full flex-col gap-2">
              <label
                htmlFor={inputId}
                data-testid="pe-welcome-open"
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-4 py-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2"
              >
                <FileUp size={18} aria-hidden="true" />
                {error ? t.pdfEditor.open.chooseAnother : labels.openFile}
                <input
                  id={inputId}
                  data-testid="pe-open-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  className="sr-only"
                  onChange={(event) => {
                    accept(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </label>
              {libraryEnabled && (
                <button
                  type="button"
                  data-testid="pe-welcome-library"
                  onClick={() => setLibraryOpen(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-muted px-4 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/80"
                >
                  <FolderOpen size={18} aria-hidden="true" />
                  {labels.openFromLibrary}
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{labels.dropHint}</p>
          </>
        )}
      </div>
      {!busy && footer}
      {libraryEnabled && (
        <FileLibraryModal
          open={libraryOpen}
          onClose={() => setLibraryOpen(false)}
          onImport={(files, fileIds) => {
            const index = files.findIndex(isPdfFile);
            if (index < 0) {
              setRejected(true);
              return false;
            }
            setLibraryOpen(false);
            return accept(files[index], fileIds?.[index]);
          }}
        />
      )}
    </section>
  );
}

function OpenProgress({ state, onCancel }: { state: OpenState; onCancel: () => void }) {
  const { t } = useTranslation();
  if (state.phase !== "uploading" && state.phase !== "preparing") return null;
  const uploading = state.phase === "uploading";
  const percent = uploading ? Math.round(state.progress * 100) : null;
  const text = format(uploading ? t.pdfEditor.open.uploading : t.pdfEditor.open.preparing, {
    filename: state.filename,
  });
  return (
    <div data-testid="pe-open-progress" className="flex w-full flex-col items-center gap-4">
      <p className="flex max-w-full items-center gap-2 text-sm font-medium text-foreground">
        <LoaderCircle size={16} className="shrink-0 animate-spin text-primary" aria-hidden="true" />
        <span className="truncate">{text}</span>
      </p>
      <div
        role="progressbar"
        aria-label={text}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-full bg-primary transition-[width] duration-200",
            percent === null && "w-1/3 animate-pulse",
          )}
          style={percent === null ? undefined : { width: `${Math.max(4, percent)}%` }}
        />
      </div>
      <button
        type="button"
        data-testid="pe-open-cancel"
        onClick={onCancel}
        className="rounded-lg border border-border px-4 py-1.5 text-sm text-foreground hover:bg-muted"
      >
        {t.pdfEditor.open.cancel}
      </button>
    </div>
  );
}
