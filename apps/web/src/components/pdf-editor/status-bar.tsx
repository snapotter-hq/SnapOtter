import { TriangleAlert } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { saveNoteCount, usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { ViewportHandle } from "./document-viewport";

interface StatusBarProps {
  viewport: RefObject<ViewportHandle | null>;
}

/** Page x/y with a jump field, zoom, and the last save's warning count. */
export function StatusBar({ viewport }: StatusBarProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.status;
  const currentPage = usePdfEditorStore((s) => s.currentPage);
  const pageCount = usePdfEditorStore((s) => s.doc.pages.length);
  const zoom = usePdfEditorStore((s) => s.zoom);
  const warnings = usePdfEditorStore((s) => saveNoteCount(s.lastSave));
  const warningsOpen = usePdfEditorStore((s) => s.warningsOpen);
  const setWarningsOpen = usePdfEditorStore((s) => s.setWarningsOpen);
  const [draft, setDraft] = useState(String(currentPage + 1));
  const [editing, setEditing] = useState(false);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(String(currentPage + 1));
  }, [currentPage, editing]);

  const commit = () => {
    setEditing(false);
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraft(String(currentPage + 1));
      return;
    }
    const n = Number.parseInt(draft, 10);
    if (Number.isFinite(n) && n >= 1 && n <= pageCount) viewport.current?.goToPage(n - 1);
    else setDraft(String(currentPage + 1));
  };

  // "Page {current} of {total}" with the current number as the jump field.
  const [before, after] = labels.page.split("{current}");

  return (
    <footer
      data-testid="pe-status-bar"
      className="flex h-7 shrink-0 items-center gap-4 border-t border-border bg-background px-3 text-xs text-muted-foreground"
    >
      <div data-testid="pe-status-page" className="flex items-center gap-1 tabular-nums">
        <span>{before}</span>
        <input
          data-testid="pe-status-page-input"
          aria-label={labels.pageInput}
          inputMode="numeric"
          value={draft}
          onFocus={(event) => {
            setEditing(true);
            event.currentTarget.select();
          }}
          onChange={(event) => setDraft(event.target.value.replace(/\D/g, ""))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              cancelledRef.current = true;
              event.currentTarget.blur();
            }
          }}
          className="h-5 w-10 rounded border border-border bg-background px-1 text-center text-xs text-foreground"
        />
        <span>{format(after ?? "", { total: pageCount })}</span>
      </div>
      <span data-testid="pe-status-zoom" title={labels.zoom} className="tabular-nums">
        <span className="sr-only">{labels.zoom} </span>
        {Math.round(zoom * 100)}%
      </span>
      <div className="flex-1" />
      {warnings > 0 && (
        <button
          type="button"
          data-testid="pe-status-warnings"
          title={t.pdfEditor.warnings.open}
          aria-expanded={warningsOpen}
          onClick={() => setWarningsOpen(!warningsOpen)}
          className="flex items-center gap-1 rounded px-1 text-foreground hover:bg-muted"
        >
          <TriangleAlert size={12} className="text-primary" aria-hidden="true" />
          {format(labels.warnings, { count: warnings })}
        </button>
      )}
    </footer>
  );
}
