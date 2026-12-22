import type { FieldView } from "./forms";

/*
 * Clicking an empty signature field hands it to whoever places signatures
 * (the visual signature task registers itself here). With no handler the
 * form layer shows no signing affordance at all.
 */

type SignatureFieldHandler = (field: FieldView) => void;

let handler: SignatureFieldHandler | null = null;

/** Register the signature placer; returns a function that removes it. */
export function registerSignatureFieldHandler(next: SignatureFieldHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

export function hasSignatureFieldHandler(): boolean {
  return handler !== null;
}

/** Open signing for a signature field; false when nothing can sign yet. */
export function openSignatureForField(field: FieldView): boolean {
  if (!handler) return false;
  handler(field);
  return true;
}
