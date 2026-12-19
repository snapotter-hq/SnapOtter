import { type ReactNode, useEffect } from "react";
import { useTranslation } from "@/contexts/i18n-context";

interface Props {
  title: string;
  hint: string;
  /** The page canvas. */
  children: ReactNode;
  /** Controls beside the page (tools, properties, delete). */
  panel: ReactNode;
  onDone: () => void;
  onCancel: () => void;
}

/** Full-window shell around a PdfDrawCanvas: a title, the page, a side panel, Done / Cancel. */
export function PdfDrawDialog({ title, hint, children, panel, onDone, onCancel }: Props) {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-draw"];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="pdf-draw-dialog"
    >
      <div className="flex min-h-0 w-full max-w-6xl flex-col rounded-lg border border-border bg-background shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            <p className="text-xs text-muted-foreground">{hint}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground"
            >
              {s.cancel}
            </button>
            <button
              type="button"
              data-testid="pdf-draw-done"
              onClick={onDone}
              className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
            >
              {s.done}
            </button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 bg-muted/30">{children}</div>
          <div className="w-full shrink-0 space-y-3 overflow-auto border-t border-border p-4 md:w-64 md:border-l md:border-t-0">
            {panel}
          </div>
        </div>
      </div>
    </div>
  );
}
