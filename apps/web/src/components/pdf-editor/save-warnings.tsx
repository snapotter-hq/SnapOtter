import { TriangleAlert, X } from "lucide-react";
import { type RefObject, useEffect } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import {
  readOnlyFilledMessage,
  replaceSkippedMessage,
  warningMessage,
} from "@/lib/pdf-editor/warnings";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { ViewportHandle } from "./document-viewport";
import { useFormStore } from "./form-store";

interface SaveWarningsProps {
  viewport: RefObject<ViewportHandle | null>;
}

/**
 * What the last save could not do exactly, one translated line per warning.
 * A warning tied to an object can take the user to it.
 */
export function SaveWarnings({ viewport }: SaveWarningsProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.warnings;
  const open = usePdfEditorStore((s) => s.warningsOpen);
  const warnings = usePdfEditorStore((s) => s.lastSave?.warnings);
  const replaceSkipped = usePdfEditorStore((s) => s.lastSave?.replaceSkipped ?? 0);
  const readOnlyFilled = usePdfEditorStore((s) => s.lastSave?.readOnlyFilled);
  const objects = usePdfEditorStore((s) => s.doc.objects);
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const setOpen = usePdfEditorStore((s) => s.setWarningsOpen);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  const readOnlyCount = readOnlyFilled?.length ?? 0;
  if (
    !open ||
    !warnings ||
    (warnings.length === 0 && replaceSkipped === 0 && readOnlyCount === 0)
  ) {
    return null;
  }

  const focusObject = (objectId: string) => {
    const object = objects.find((o) => o.id === objectId);
    if (!object) return;
    const pageIndex = pages.findIndex((page) => page.id === object.pageId);
    if (pageIndex >= 0) viewport.current?.goToPage(pageIndex);
    // A form field is picked by the form-fields tool, not the select tool.
    if (object.type === "formField") {
      usePdfEditorStore.getState().setTool("form");
      useFormStore.getState().select({ pageId: object.pageId, key: `o${object.id}` });
      return;
    }
    usePdfEditorStore.getState().select([objectId]);
  };

  return (
    <section
      data-testid="pe-save-warnings"
      aria-labelledby="pe-save-warnings-title"
      className="absolute bottom-2 end-2 z-40 flex max-h-[50%] w-[min(22rem,calc(100%-1rem))] flex-col rounded-lg border border-border bg-card shadow-xl"
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <TriangleAlert size={14} className="shrink-0 text-primary" aria-hidden="true" />
        <h2 id="pe-save-warnings-title" className="flex-1 text-sm font-medium text-foreground">
          {labels.title}
        </h2>
        <button
          type="button"
          data-testid="pe-save-warnings-close"
          aria-label={labels.close}
          title={labels.close}
          onClick={() => setOpen(false)}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X size={14} />
        </button>
      </header>
      <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
        {replaceSkipped > 0 && (
          <li
            data-testid="pe-save-warning"
            data-code="REPLACE_SKIPPED"
            className="flex items-start gap-2 px-3 py-2 text-xs text-foreground"
          >
            <span className="flex-1">{replaceSkippedMessage(t, replaceSkipped)}</span>
          </li>
        )}
        {readOnlyFilled && readOnlyCount > 0 && (
          <li
            data-testid="pe-save-warning"
            data-code="READ_ONLY_FILLED"
            className="flex items-start gap-2 px-3 py-2 text-xs text-foreground"
          >
            <span className="flex-1">{readOnlyFilledMessage(t, readOnlyFilled)}</span>
          </li>
        )}
        {warnings.map((warning, index) => {
          const target =
            warning.objectId && objects.some((o) => o.id === warning.objectId)
              ? warning.objectId
              : null;
          return (
            <li
              // Warnings have no id and the list is replaced whole on each save.
              // biome-ignore lint/suspicious/noArrayIndexKey: static list per save
              key={index}
              data-testid="pe-save-warning"
              data-code={warning.code}
              className="flex items-start gap-2 px-3 py-2 text-xs text-foreground"
            >
              <span className="flex-1">{warningMessage(t, warning)}</span>
              {target && (
                <button
                  type="button"
                  data-testid="pe-save-warning-show"
                  onClick={() => focusObject(target)}
                  className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-primary-ink hover:bg-muted"
                >
                  {labels.show}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
