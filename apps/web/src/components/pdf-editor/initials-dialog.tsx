import { PenLine } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { SignaturePad } from "@/components/tools/signature-pad";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { saveInitials } from "@/lib/signature-store";
import { placeInitialsImage } from "./stamp-actions";
import { useStampUi } from "./stamp-store";

/** A small draw dialog for the Initials quick stamp when no initials were saved yet. */
export function InitialsDialog() {
  const { t } = useTranslation();
  const request = useStampUi((s) => s.initialsRequest);
  const close = useStampUi((s) => s.closeInitials);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(dialogRef, request !== null);

  useEffect(() => {
    if (!request) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [request, close]);

  if (!request) return null;
  const labels = t.pdfEditor.stamp;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={close} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="pe-initials-dialog"
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <PenLine size={15} className="text-primary" aria-hidden="true" />
          </span>
          <div>
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              {labels.initialsTitle}
            </h2>
            <p className="text-xs text-muted-foreground">{labels.initialsDescription}</p>
          </div>
        </div>
        <SignaturePad
          onCancel={close}
          onSave={(dataUrl, remember) => {
            if (remember) saveInitials(dataUrl);
            close();
            void placeInitialsImage(request.pageId, request.point, dataUrl);
          }}
        />
      </div>
    </div>
  );
}
