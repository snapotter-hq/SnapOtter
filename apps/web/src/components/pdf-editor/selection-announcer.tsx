import { useMemo, useRef } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/**
 * Screen reader feedback for the object selection ("Text box selected"),
 * spoken politely after clicks, Tab and marquee alike. Silent until the
 * first selection, so opening a document says nothing.
 */
export function SelectionAnnouncer() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.selection;
  const selection = usePdfEditorStore((s) => s.selection);
  const objects = usePdfEditorStore((s) => s.doc.objects);
  const spokeRef = useRef(false);

  const message = useMemo(() => {
    if (selection.length === 0) return spokeRef.current ? labels.announceNone : "";
    spokeRef.current = true;
    if (selection.length > 1) return format(labels.announceMany, { count: selection.length });
    const object = objects.find((o) => o.id === selection[0]);
    return object ? format(labels.announceOne, { object: labels.types[object.type] }) : "";
  }, [selection, objects, labels]);

  return (
    <div role="status" aria-live="polite" data-testid="pe-selection-status" className="sr-only">
      {message}
    </div>
  );
}
