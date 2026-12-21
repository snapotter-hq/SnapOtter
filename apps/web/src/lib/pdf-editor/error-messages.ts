import type { TranslationKeys } from "@snapotter/shared";
import { PdfEditorError } from "./api";

/** True for the two answers that mean "ask the user for the password". */
export function isPasswordError(err: unknown): err is PdfEditorError {
  return (
    err instanceof PdfEditorError &&
    (err.code === "PASSWORD_REQUIRED" || err.code === "WRONG_PASSWORD")
  );
}

/**
 * Editor copy for a failed call. The shared error table covers server codes
 * (PDF_DAMAGED, TOO_MANY_PAGES, ...) through PdfEditorError's own message;
 * these are the codes whose generic copy reads wrong in the editor.
 */
export function pdfEditorErrorMessage(t: TranslationKeys, err: unknown): string {
  if (err instanceof PdfEditorError) {
    switch (err.code) {
      case "SESSION_NOT_FOUND":
        return t.pdfEditor.errors.sessionNotFound;
      case "SESSION_LIMIT":
        return t.pdfEditor.errors.sessionLimit;
      case "NETWORK":
        return t.pdfEditor.errors.network;
      case "WRONG_PASSWORD":
        return t.pdfEditor.password.wrong;
      default:
        return err.message;
    }
  }
  return t.pdfEditor.errors.loadFailed;
}
