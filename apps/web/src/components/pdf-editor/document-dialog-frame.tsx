import { type ReactNode, useEffect, useId, useRef } from "react";
import { useFocusTrap } from "@/hooks/use-focus-trap";

interface DocumentDialogFrameProps {
  testId: string;
  title: string;
  icon: ReactNode;
  onClose: () => void;
  onSubmit: () => void;
  /** Wider body for dialogs with a table. */
  wide?: boolean;
  children: ReactNode;
  footer: ReactNode;
}

/** The modal shell the document dialogs share: backdrop, focus trap, Escape, one form. */
export function DocumentDialogFrame({
  testId,
  title,
  icon,
  onClose,
  onSubmit,
  wide = false,
  children,
  footer,
}: DocumentDialogFrameProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        className={`relative z-10 flex max-h-[90dvh] w-full flex-col rounded-xl border border-border bg-background p-5 text-start shadow-xl ${wide ? "max-w-xl" : "max-w-md"}`}
      >
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              {icon}
            </span>
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              {title}
            </h2>
          </div>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">{children}</div>
          <div className="mt-5 flex items-center gap-2">{footer}</div>
        </form>
      </div>
    </div>
  );
}
