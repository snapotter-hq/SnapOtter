import { X } from "lucide-react";
import { type RefObject, useEffect } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import type { ViewportHandle } from "./document-viewport";
import { FindFields } from "./find-fields";
import { useSearchStore } from "./search-store";

interface FindReplaceDialogProps {
  viewport: RefObject<ViewportHandle | null>;
}

/**
 * Floating find and replace over the document. Not modal: the pages stay
 * live behind it, so the user can watch matches change as they replace.
 */
export function FindReplaceDialog({ viewport }: FindReplaceDialogProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.search;
  const open = useSearchStore((s) => s.dialogOpen);
  const close = useSearchStore((s) => s.closeDialog);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as Element | null;
      if (target?.closest?.('[data-testid="pe-find-replace"]')) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  if (!open) return null;
  return (
    <section
      role="dialog"
      aria-labelledby="pe-find-replace-title"
      data-testid="pe-find-replace"
      className="absolute end-2 top-2 z-40 flex w-[min(20rem,calc(100%-1rem))] flex-col gap-2 rounded-lg border border-border bg-card p-3 shadow-xl"
    >
      <header className="flex items-center gap-2">
        <h2 id="pe-find-replace-title" className="flex-1 text-sm font-medium text-foreground">
          {labels.title}
        </h2>
        <button
          type="button"
          data-testid="pe-find-replace-close"
          aria-label={labels.close}
          title={labels.close}
          onClick={close}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X size={14} />
        </button>
      </header>
      <FindFields
        replace
        surface="dialog"
        onShowPage={(index) => viewport.current?.goToPage(index)}
      />
    </section>
  );
}
