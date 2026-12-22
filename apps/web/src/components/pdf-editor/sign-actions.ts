import { normalizeRect, type Point } from "@snapotter/shared";
import { toast } from "sonner";
import { currentTranslations } from "@/lib/current-translations";
import { dataUrlBlob } from "@/lib/pdf-editor/assets";
import type { FieldView } from "@/lib/pdf-editor/forms";
import { inspectFor, pageFieldViews } from "@/lib/pdf-editor/forms";
import {
  SIGNATURE_MAX_SIZE,
  type SignatureRole,
  signatureFieldAt,
  signatureFieldRect,
} from "@/lib/pdf-editor/signing";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { pageBox, placeImageObject } from "./image-insert";
import { type SignPlacement, signedFieldNames, useSignUi } from "./sign-store";
import { placeDateStamp } from "./stamp-actions";

/** What a click with the Sign tool places. */
export type SignMode = SignatureRole | "date";
export const SIGN_MODE_OPTION = "signMode";

export function signMode(options: Record<string, unknown>): SignMode {
  const mode = options[SIGN_MODE_OPTION];
  return mode === "initials" || mode === "date" ? mode : "signature";
}

/** Put a signature or initials picture on the page, fitted into a field or dragged box when given. */
export async function placeSignatureImage(
  role: SignatureRole,
  place: SignPlacement,
  dataUrl: string,
): Promise<string | null> {
  const blob = dataUrlBlob(dataUrl);
  return placeImageObject(
    place.pageId,
    place.point,
    blob,
    role,
    place.target ? { target: place.target } : { max: SIGNATURE_MAX_SIZE[role] },
  );
}

/** Place the chosen signature, or ask for one first. */
export function signAt(role: SignatureRole, place: SignPlacement): void {
  const chosen = useSignUi.getState().chosen[role];
  if (chosen) void placeSignatureImage(role, place, chosen);
  else useSignUi.getState().openDialog(role, place);
}

function signedNames(): Set<string> {
  return signedFieldNames(useSignUi.getState().signatures);
}

/** The unsigned signature field under a point of a page, if any. */
function fieldUnder(pageId: string, point: Point): FieldView | null {
  const state = usePdfEditorStore.getState();
  const pageRef = state.doc.pages.find((page) => page.id === pageId);
  if (!pageRef) return null;
  const views = pageFieldViews(
    pageRef,
    inspectFor(pageRef, state.inspect.pages),
    state.doc.objects,
    state.doc.document.deleteFields,
  );
  return signatureFieldAt(views, point, signedNames());
}

export interface SignGesture {
  pageId: string;
  start: Point;
  end: Point;
  sized: boolean;
}

/** A click or drag with the Sign tool. */
export function handleSignGesture(gesture: SignGesture): void {
  const ui = useSignUi.getState();
  if (ui.drawingField) {
    const page = pageBox(gesture.pageId);
    if (!page) return;
    ui.finishFieldDraw({
      pageId: gesture.pageId,
      rect: signatureFieldRect(gesture.start, gesture.end, gesture.sized, page),
    });
    return;
  }
  const mode = signMode(usePdfEditorStore.getState().toolOptions);
  if (mode === "date") {
    placeDateStamp(gesture.pageId, gesture.start);
    return;
  }
  if (gesture.sized) {
    signAt(mode, {
      pageId: gesture.pageId,
      point: null,
      target: normalizeRect(gesture.start, gesture.end),
    });
    return;
  }
  const field = fieldUnder(gesture.pageId, gesture.start);
  signAt(
    mode,
    field
      ? { pageId: field.pageId, point: null, target: field.rect }
      : { pageId: gesture.pageId, point: gesture.start },
  );
}

/** A click on an empty signature field (select tool): pick a signature for it. */
export function signField(field: FieldView): void {
  if (signedNames().has(field.name)) {
    toast.info(currentTranslations().pdfEditor.sign.fieldSigned, { id: "pdf-editor-sign" });
    return;
  }
  useSignUi.getState().openDialog("signature", {
    pageId: field.pageId,
    point: null,
    target: field.rect,
  });
}
