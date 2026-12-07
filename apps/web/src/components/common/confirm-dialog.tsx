import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";

export type ConfirmDialogProps = {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** When set, the confirm button stays disabled until the user types it. */
  requireText?: string;
};

/**
 * A confirmation that answers one question with two buttons.
 *
 * Cancel is first in DOM order on purpose: useFocusTrap focuses the first
 * focusable element, so a reflexive Enter takes the safe answer. The typed
 * field comes after the buttons in the DOM for the same reason, and is put
 * above them visually with flex order instead.
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  requireText,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const typedInputId = useId();
  const [typed, setTyped] = useState("");

  useFocusTrap(dialogRef, true);

  // A stray keypress must not answer the destructive question. Capture on
  // window and stop the event there: a modal owns Escape, and an enclosing
  // dialog's own Escape handler would otherwise close the whole settings
  // window behind this one.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onCancel();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onCancel]);

  const canConfirm = requireText === undefined || typed === requireText;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    onConfirm();
  };

  return (
    // Clicks here belong to the dialog. Swallowing them keeps an opener's
    // outside-click handler from closing the menu that owns the trigger we
    // have to give focus back to. The wrapper is not interactive itself; it
    // only stops the click from reaching the window.
    // biome-ignore lint/a11y/noStaticElementInteractions: wrapper exists to contain the modal, not to be a control
    // biome-ignore lint/a11y/useKeyWithClickEvents: no keyboard action, the modal inside owns the controls
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Inert on purpose: a misplaced click is what this dialog exists to catch. */}
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-testid="confirm-dialog"
        className="relative z-10 mx-4 w-full max-w-sm rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <form onSubmit={handleSubmit}>
          <h2 id={titleId} className="text-sm font-semibold text-foreground">
            {title}
          </h2>
          <p id={bodyId} className="mt-2 text-sm text-muted-foreground">
            {body}
          </p>

          <div className="mt-5 flex flex-col gap-2">
            <div className="order-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="w-full rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-muted"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                disabled={!canConfirm}
                className={cn(
                  "w-full rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground transition-colors hover:bg-destructive/90",
                  !canConfirm && "cursor-not-allowed opacity-50 hover:bg-destructive",
                )}
              >
                {confirmLabel}
              </button>
            </div>

            {requireText !== undefined && (
              <label htmlFor={typedInputId} className="order-1 block space-y-1 text-sm">
                <span className="text-muted-foreground">
                  {format(t.common.typeToConfirm, { text: requireText })}
                </span>
                <input
                  id={typedInputId}
                  type="text"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </label>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
