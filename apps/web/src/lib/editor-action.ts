import { isSafeMessageError, SafeError } from "@snapotter/shared";
import { toast } from "sonner";
import { captureHandledError } from "@/lib/analytics";
import { EDITOR_TAINTED, EDITOR_TOO_LARGE } from "@/stores/editor-store";

/** Translated messages for the two rebake failures the user can act on (#2117). */
export interface EditorActionMessages {
  tooLarge: string;
  tainted: string;
}

/**
 * Fire an editor store action that rebuilds the source bitmap (rotate, flip, crop, trim).
 * It rejects when the bitmap can't be built, with the editor left as it was, so the
 * failure has to reach the user as a toast and not as an unhandled rejection (#2070).
 *
 * A rebake that failed because the canvas is past the browser's limit or the
 * image is cross-origin tainted gets the message that names the fix; every other
 * cause keeps the caller's message (#2117).
 */
export function runEditorAction(
  action: Promise<unknown>,
  failureMessage: string,
  messages?: EditorActionMessages,
): void {
  action.catch((err: unknown) => {
    // Handling the rejection takes it out of Sentry's global handler, and a toast
    // alone leaves nothing to debug from (which of the five ways the bitmap can
    // fail?), so log it and report it too.
    console.error("Editor action failed", err);
    void captureHandledError(
      new SafeError("Editor could not rebuild the source image", {
        kind: "operational",
        cause: err,
      }),
      { error_class: "operational" },
    );
    const code = isSafeMessageError(err) ? err.code : undefined;
    const message =
      code === EDITOR_TOO_LARGE
        ? (messages?.tooLarge ?? failureMessage)
        : code === EDITOR_TAINTED
          ? (messages?.tainted ?? failureMessage)
          : failureMessage;
    toast.error(message);
  });
}
