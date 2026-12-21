import { Eye, EyeOff, Lock } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";

interface PasswordDialogProps {
  filename: string;
  /** The last password was rejected. */
  wrong: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

/**
 * Asks for an encrypted PDF's open password. The password goes straight to
 * the session request and is never kept by the editor.
 */
export function PasswordDialog({ filename, wrong, onSubmit, onCancel }: PasswordDialogProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.password;
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const errorId = useId();
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    inputRef.current?.focus();
    if (wrong) inputRef.current?.select();
  }, [wrong]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCancel();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-testid="pe-password-dialog"
        className="relative z-10 w-full max-w-sm rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (password) onSubmit(password);
          }}
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <Lock size={15} className="text-primary" aria-hidden="true" />
            </span>
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              {labels.title}
            </h2>
          </div>
          <p id={bodyId} className="mt-3 break-words text-sm text-muted-foreground">
            {format(labels.description, { filename })}
          </p>
          <label className="mt-4 block text-sm">
            <span className="mb-1 block font-medium text-foreground">{labels.label}</span>
            <span className="relative block">
              <input
                ref={inputRef}
                data-testid="pe-password-input"
                type={visible ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                value={password}
                aria-invalid={wrong}
                aria-describedby={wrong ? errorId : undefined}
                onChange={(event) => setPassword(event.target.value)}
                className={cn(
                  "w-full rounded-lg border bg-background py-2 ps-3 pe-10 text-sm text-foreground",
                  wrong ? "border-destructive" : "border-border",
                )}
              />
              <button
                type="button"
                data-testid="pe-password-toggle"
                aria-label={visible ? labels.hide : labels.show}
                title={visible ? labels.hide : labels.show}
                onClick={() => setVisible((v) => !v)}
                className="absolute inset-y-0 end-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
              >
                {visible ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </span>
          </label>
          {wrong && (
            <p
              id={errorId}
              role="alert"
              data-testid="pe-password-error"
              className="mt-2 text-sm text-destructive-ink"
            >
              {labels.wrong}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              data-testid="pe-password-cancel"
              onClick={onCancel}
              className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-muted"
            >
              {labels.cancel}
            </button>
            <button
              type="submit"
              data-testid="pe-password-submit"
              disabled={!password}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {labels.submit}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
