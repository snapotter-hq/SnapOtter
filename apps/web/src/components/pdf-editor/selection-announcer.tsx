import { useMemo, useRef } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { selectEditableObjects, usePdfEditorStore } from "@/stores/pdf-editor-store";

/**
 * Screen reader feedback for the object selection ("Text box selected"),
 * spoken politely after clicks, Tab and marquee alike. Silent until the
 * first selection, so opening a document says nothing.
 */
export function SelectionAnnouncer() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.selection;
  const selection = usePdfEditorStore((s) => s.selection);
  const objects = usePdfEditorStore(selectEditableObjects);
  const spokeRef = useRef(false);

  const message = useMemo(() => {
    if (selection.length === 0) return spokeRef.current ? labels.announceNone : "";
    spokeRef.current = true;
    if (selection.length > 1) return format(labels.announceMany, { count: selection.length });
    const object = objects.find((o) => o.id === selection[0]);
    // A delete marker is never selectable, so it has no name.
    if (!object || object.type === "widgetDelete") return "";
    // A patch in the selection is an annotation of the PDF shown from its appearance.
    const name =
      object.type === "annotPatch" ? labels.existingAnnotation : labels.types[object.type];
    return format(labels.announceOne, { object: name });
  }, [selection, objects, labels]);

  return (
    <div role="status" aria-live="polite" data-testid="pe-selection-status" className="sr-only">
      {message}
    </div>
  );
}
