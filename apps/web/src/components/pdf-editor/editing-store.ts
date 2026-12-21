import type { Rect } from "@snapotter/shared";
import { create } from "zustand";
import { newId } from "@/lib/pdf-editor/ids";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/*
 * Modes an object can be in while the user works on it directly: a text box
 * being typed into, an image being cropped, and the link dialog. View state
 * only; the document changes go through the editor store.
 *
 * An object in a mode handles its own pointer input, so the object layer
 * leaves out its hit proxy and handles, and the select tool ignores pointer
 * downs inside an element marked `data-pe-editing`.
 */

export interface TextEditing {
  id: string;
  /** Coalesce key: every change of one editing session is one undo step. */
  key: string;
}

/** A span of the PDF's own text open in the edit-text tool's inline editor. */
export interface SpanEditing {
  pageId: string;
  spanId: string;
  /** The span's box, so the span's edit (keyed by box) can step aside for the editor. */
  bbox: Rect;
}

export type LinkDialogRequest =
  /** A new link over a drawn box. */
  | { mode: "create"; pageId: string; rect: Rect }
  /** A link object of this document. */
  | { mode: "edit"; objectId: string }
  /** A link of the original PDF, replaced (or deleted) by xref. */
  | { mode: "existing"; pageId: string; xref: number };

interface EditingState {
  text: TextEditing | null;
  span: SpanEditing | null;
  croppingId: string | null;
  linkDialog: LinkDialogRequest | null;
  /**
   * Scale the server will shrink each content text box's text to (1 = fits),
   * as its preview measured it. Absent for boxes not on screen.
   */
  fitScales: Readonly<Record<string, number>>;
  setFitScale: (id: string, scale: number | null) => void;
  setText: (text: TextEditing | null) => void;
  setSpan: (span: SpanEditing | null) => void;
  setCropping: (id: string | null) => void;
  openLinkDialog: (request: LinkDialogRequest) => void;
  closeLinkDialog: () => void;
}

export const useEditingStore = create<EditingState>()((set) => ({
  text: null,
  span: null,
  croppingId: null,
  linkDialog: null,
  fitScales: {},
  setFitScale: (id, scale) =>
    set((state) => {
      if (scale === null) {
        if (!(id in state.fitScales)) return state;
        const { [id]: _gone, ...rest } = state.fitScales;
        return { fitScales: rest };
      }
      if (state.fitScales[id] === scale) return state;
      return { fitScales: { ...state.fitScales, [id]: scale } };
    }),
  setText: (text) => set({ text }),
  setSpan: (span) => set({ span }),
  setCropping: (croppingId) => set({ croppingId }),
  openLinkDialog: (linkDialog) => set({ linkDialog }),
  closeLinkDialog: () => set({ linkDialog: null }),
}));

/** The object in a direct-input mode, if any. */
export function activeObjectId(state: Pick<EditingState, "text" | "croppingId">): string | null {
  return state.text?.id ?? state.croppingId;
}

/**
 * Start typing into a text box. `key` continues an undo step already begun
 * (the box was just created); otherwise a fresh one starts.
 */
export function startTextEditing(id: string, key: string = `text:${newId()}`): void {
  const editor = usePdfEditorStore.getState();
  if (editor.tool !== "select") editor.setTool("select");
  editor.select([id]);
  useEditingStore.setState({ text: { id, key }, croppingId: null });
}

/** End typing. A box left without text is removed, inside the same undo step. */
export function finishTextEditing(): void {
  const editing = useEditingStore.getState().text;
  if (!editing) return;
  useEditingStore.setState({ text: null });
  const editor = usePdfEditorStore.getState();
  const object = editor.doc.objects.find((o) => o.id === editing.id);
  if (object?.type === "textBox" && object.text.trim() === "") {
    editor.removeObjects([object.id], {
      coalesceKey: editing.key,
      coalesceWindowMs: Number.POSITIVE_INFINITY,
    });
  }
}

export function startCropping(id: string): void {
  if (useEditingStore.getState().text) finishTextEditing();
  usePdfEditorStore.getState().select([id]);
  useEditingStore.setState({ croppingId: id });
}

export function stopCropping(): void {
  useEditingStore.setState({ croppingId: null });
}

// A mode ends when its object stops being the single selection (Escape,
// another click, undo of its creation) or the tool changes.
usePdfEditorStore.subscribe((state, previous) => {
  if (
    state.tool !== previous.tool &&
    state.tool !== "editText" &&
    useEditingStore.getState().span
  ) {
    useEditingStore.setState({ span: null });
  }
  if (state.selection === previous.selection && state.tool === previous.tool) return;
  const editing = useEditingStore.getState();
  const id = activeObjectId(editing);
  if (!id) return;
  const stillActive =
    state.tool === "select" && state.selection.length === 1 && state.selection[0] === id;
  if (stillActive) return;
  if (editing.text) finishTextEditing();
  if (editing.croppingId) stopCropping();
});
