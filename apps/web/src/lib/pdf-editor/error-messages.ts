import type { TranslationKeys } from "@snapotter/shared";
import { PdfEditorError, pdfEditorCodeMessage } from "./api";

/** True for the two answers that mean "ask the user for the password". */
export function isPasswordError(err: unknown): err is PdfEditorError {
  return (
    err instanceof PdfEditorError &&
    (err.code === "PASSWORD_REQUIRED" || err.code === "WRONG_PASSWORD")
  );
}

/** Editor copy for a failed call, translated for the active locale. */
export function pdfEditorErrorMessage(t: TranslationKeys, err: unknown): string {
  if (err instanceof PdfEditorError) return pdfEditorCodeMessage(t, err.code ?? "", err.status);
  return t.pdfEditor.errors.loadFailed;
}
