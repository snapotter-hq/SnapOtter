import type { Point, Rect } from "@snapotter/shared";
import { create } from "zustand";
import { listSignatures, type SignatureInfo } from "@/lib/pdf-editor/api";
import type { SignatureRole } from "@/lib/pdf-editor/signing";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/** Where a chosen signature goes: around a point, or fitted inside a box. */
export interface SignPlacement {
  pageId: string;
  point: Point | null;
  target?: Rect;
}

export interface SignedCopy {
  downloadUrl: string;
  filename: string;
}

export type SessionSignatures =
  | { sessionId: string; status: "loading" }
  | { sessionId: string; status: "ready"; list: SignatureInfo[] }
  | { sessionId: string; status: "error" };

interface SignUiState {
  /** The signature or initials picker, and where its choice is placed (null: only choose). */
  dialog: { role: SignatureRole; place: SignPlacement | null; nonce: number } | null;
  /** The signature and initials chosen this session (PNG data URLs), placed by a click. */
  chosen: Record<SignatureRole, string | null>;
  certOpen: boolean;
  /** The certificate dialog waits while the user draws a new signature field. */
  drawingField: boolean;
  drawnField: { pageId: string; rect: Rect } | null;
  /** The last certificate-signed save, to open in the editor and check. */
  signedCopy: SignedCopy | null;
  /** A signed copy waiting for "discard unsaved edits?" before it replaces the document. */
  pendingCopyOpen: SignedCopy | null;
  openingCopy: boolean;
  /** Answer to "save over existing digital signatures?" while that question is shown. */
  confirmSave: ((go: boolean) => void) | null;
  /** The session whose signature warning was accepted, so it is asked once. */
  acknowledgedSession: string | null;
  signatures: SessionSignatures | null;
  openDialog: (role: SignatureRole, place?: SignPlacement | null) => void;
  closeDialog: () => void;
  choose: (role: SignatureRole, dataUrl: string | null) => void;
  openCert: () => void;
  closeCert: () => void;
  startFieldDraw: () => void;
  finishFieldDraw: (field: { pageId: string; rect: Rect } | null) => void;
  setSignedCopy: (copy: SignedCopy | null) => void;
  reset: () => void;
}

const INITIAL = {
  dialog: null,
  chosen: { signature: null, initials: null },
  certOpen: false,
  drawingField: false,
  drawnField: null,
  signedCopy: null,
  pendingCopyOpen: null,
  openingCopy: false,
  confirmSave: null,
  acknowledgedSession: null,
  signatures: null,
} satisfies Partial<SignUiState>;

let dialogNonce = 0;

export const useSignUi = create<SignUiState>((set) => ({
  ...INITIAL,
  openDialog: (role, place = null) => set({ dialog: { role, place, nonce: ++dialogNonce } }),
  closeDialog: () => set({ dialog: null }),
  choose: (role, dataUrl) => set((s) => ({ chosen: { ...s.chosen, [role]: dataUrl } })),
  openCert: () => set({ certOpen: true, drawingField: false }),
  closeCert: () => set({ certOpen: false, drawingField: false, drawnField: null }),
  startFieldDraw: () => set({ drawingField: true }),
  finishFieldDraw: (field) =>
    set((s) => ({ drawingField: false, drawnField: field ?? s.drawnField })),
  setSignedCopy: (signedCopy) => set({ signedCopy }),
  reset: () => {
    useSignUi.getState().confirmSave?.(false);
    set({ ...INITIAL });
  },
}));

/**
 * Ask before a save that would break the PDF's digital signatures (the saved
 * file is rewritten, so every existing signature stops matching). Asked once
 * per session; resolves true to go ahead.
 */
export function confirmSaveOverSignatures(): Promise<boolean> {
  const store = usePdfEditorStore.getState();
  const sessionId = store.session?.id ?? null;
  if (!store.inspect.document?.flags.hasSignatures) return Promise.resolve(true);
  const ui = useSignUi.getState();
  if (sessionId !== null && ui.acknowledgedSession === sessionId) return Promise.resolve(true);
  ui.confirmSave?.(false);
  return new Promise((resolve) => {
    useSignUi.setState({
      confirmSave: (go) => {
        useSignUi.setState({
          confirmSave: null,
          ...(go && sessionId ? { acknowledgedSession: sessionId } : {}),
        });
        resolve(go);
      },
    });
  });
}

/**
 * The digital signatures of the session's PDF, fetched once per session (the
 * source never changes while it is open). A PDF with none skips the call.
 */
export function loadSessionSignatures(force = false): void {
  const store = usePdfEditorStore.getState();
  const sessionId = store.session?.id;
  if (!sessionId) return;
  const current = useSignUi.getState().signatures;
  if (!force && current?.sessionId === sessionId && current.status !== "error") return;
  if (!store.inspect.document?.flags.hasSignatures) {
    useSignUi.setState({ signatures: { sessionId, status: "ready", list: [] } });
    return;
  }
  useSignUi.setState({ signatures: { sessionId, status: "loading" } });
  listSignatures(sessionId)
    .then(({ signatures }) => {
      if (usePdfEditorStore.getState().session?.id !== sessionId) return;
      useSignUi.setState({ signatures: { sessionId, status: "ready", list: signatures } });
    })
    .catch(() => {
      if (usePdfEditorStore.getState().session?.id !== sessionId) return;
      useSignUi.setState({ signatures: { sessionId, status: "error" } });
    });
}

/** Names of the session PDF's signed fields, as far as they are known yet. */
export function signedFieldNames(signatures: SessionSignatures | null): Set<string> {
  return new Set(signatures?.status === "ready" ? signatures.list.map((s) => s.field) : []);
}
