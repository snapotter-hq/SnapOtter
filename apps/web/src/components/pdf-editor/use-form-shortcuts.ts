import { useEffect } from "react";
import { shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  currentPageFields,
  deleteFieldByName,
  deleteFieldWidget,
  findField,
  useFormStore,
} from "./form-store";

/** Delete, Enter and Escape act on the field picked with the form-fields tool. */
export function useFormShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (usePdfEditorStore.getState().tool !== "form" || shouldIgnoreShortcut(event)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const forms = useFormStore.getState();
      const view = findField(forms.selected);
      if (!view || !forms.selected) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        // A key press takes the least: one button of a radio group, else the field.
        const siblings = currentPageFields(forms.selected.pageId).filter(
          (v) => v.fieldType === "radio" && v.name === view.name,
        );
        if (view.fieldType === "radio" && siblings.length > 1) deleteFieldWidget(view);
        else deleteFieldByName(view.name);
      } else if (event.key === "Enter") {
        forms.openDialog({ mode: "edit", pageId: forms.selected.pageId, key: view.key });
      } else if (event.key === "Escape") {
        forms.select(null);
      } else {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
