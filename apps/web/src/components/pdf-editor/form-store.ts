import type { Rect } from "@snapotter/shared";
import { create } from "zustand";
import {
  deleteField,
  deleteWidget,
  type FieldView,
  FORM_FIELD_KINDS,
  type FormFieldKind,
  type FormValue,
  inspectFor,
  pageFieldViews,
  setFormValue,
} from "@/lib/pdf-editor/forms";
import { newId } from "@/lib/pdf-editor/ids";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/*
 * View state of the form tools: whether fields are highlighted, the field
 * picked in the form-fields (design) tool, and the field dialog. The fields
 * and their values are document state in the editor store.
 */

export const FORM_KIND_OPTION = "formFieldKind";

export type FieldDialogRequest =
  /** A new field over a drawn box. */
  | { mode: "create"; pageId: string; rect: Rect; kind: FormFieldKind }
  /** A field already shown on a page (the file's or this session's), by view key. */
  | { mode: "edit"; pageId: string; key: string };

export interface FieldRef {
  pageId: string;
  key: string;
}

interface FormState {
  highlight: boolean;
  selected: FieldRef | null;
  dialog: FieldDialogRequest | null;
  setHighlight: (highlight: boolean) => void;
  select: (field: FieldRef | null) => void;
  openDialog: (request: FieldDialogRequest) => void;
  closeDialog: () => void;
}

export const useFormStore = create<FormState>()((set) => ({
  highlight: true,
  selected: null,
  dialog: null,
  setHighlight: (highlight) => set({ highlight }),
  select: (selected) => set({ selected }),
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
}));

export function formFieldKind(options: Record<string, unknown>): FormFieldKind {
  const kind = options[FORM_KIND_OPTION];
  return FORM_FIELD_KINDS.includes(kind as FormFieldKind) ? (kind as FormFieldKind) : "text";
}

/** The fields shown on a page right now. */
export function currentPageFields(pageId: string): FieldView[] {
  const state = usePdfEditorStore.getState();
  const pageRef = state.doc.pages.find((page) => page.id === pageId);
  if (!pageRef) return [];
  return pageFieldViews(
    pageRef,
    inspectFor(pageRef, state.inspect.pages),
    state.doc.objects,
    state.doc.document.deleteFields,
  );
}

export function findField(ref: FieldRef | null): FieldView | null {
  if (!ref) return null;
  return currentPageFields(ref.pageId).find((view) => view.key === ref.key) ?? null;
}

/** Store a field's value; typing into one field is one undo step. */
export function fillField(name: string, value: FormValue, typing = false): void {
  usePdfEditorStore
    .getState()
    .runCommand(
      (doc) => setFormValue(doc, name, value),
      typing ? { coalesceKey: `form:${name}` } : undefined,
    );
}

/** Whether a field of this name is in the file (on any inspected page). */
function nameInFile(name: string): boolean {
  const state = usePdfEditorStore.getState();
  for (const page of state.inspect.pages.values()) {
    if (page.widgets.some((widget) => widget.name === name)) return true;
  }
  return false;
}

/** Delete a whole field by name (a radio group with all its buttons). */
export function deleteFieldByName(name: string): void {
  usePdfEditorStore.getState().runCommand((doc) => deleteField(doc, name, nameInFile(name)));
  useFormStore.setState({ selected: null });
}

/** Delete one widget (a single radio button) of a field. */
export function deleteFieldWidget(view: FieldView): void {
  usePdfEditorStore.getState().runCommand((doc) => deleteWidget(doc, view, newId()));
  useFormStore.setState({ selected: null });
}

// The design selection belongs to the form-fields tool; entering the tool
// drops the select tool's object selection so its Delete key cannot reach it.
usePdfEditorStore.subscribe((state, previous) => {
  if (state.tool === previous.tool) return;
  if (state.tool === "form" && state.selection.length > 0) state.select([]);
  if (previous.tool === "form") useFormStore.setState({ selected: null });
});
