import { PenLine, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { SignaturePad } from "@/components/tools/signature-pad";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import type { SignatureRole } from "@/lib/pdf-editor/signing";
import {
  addSignature,
  deleteInitials,
  deleteSignature,
  listInitials,
  listSignatures,
  type SavedSignature,
  saveInitials,
} from "@/lib/signature-store";
import { placeSignatureImage } from "./sign-actions";
import { type SignPlacement, useSignUi } from "./sign-store";

function savedFor(role: SignatureRole): SavedSignature[] {
  return role === "signature" ? listSignatures() : listInitials();
}

/**
 * Pick a signature or initials for the Sign tool: one saved on this device,
 * or a new one drawn, typed or uploaded in the signature pad. The choice is
 * placed where the dialog was opened for (a click, a dragged box or a
 * signature field) and kept for the next clicks.
 */
export function SignatureDialog() {
  const dialog = useSignUi((s) => s.dialog);
  if (!dialog) return null;
  return <SignatureDialogBody key={dialog.nonce} role={dialog.role} place={dialog.place} />;
}

function SignatureDialogBody({
  role,
  place,
}: {
  role: SignatureRole;
  place: SignPlacement | null;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.sign;
  const close = useSignUi((s) => s.closeDialog);
  const [saved, setSaved] = useState<SavedSignature[]>(() => savedFor(role));
  const [creating, setCreating] = useState(() => saved.length === 0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const choosing = !creating;
  useFocusTrap(dialogRef, choosing);
  useFocusTrap(createRef, creating);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (creating && saved.length > 0) setCreating(false);
      else close();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [creating, saved.length, close]);

  const use = (dataUrl: string) => {
    useSignUi.getState().choose(role, dataUrl);
    close();
    if (place) void placeSignatureImage(role, place, dataUrl);
  };

  const remove = (id: string) => {
    if (role === "signature") deleteSignature(id);
    else deleteInitials(id);
    const list = savedFor(role);
    setSaved(list);
    if (list.length === 0) setCreating(true);
  };

  if (creating) {
    return (
      <div ref={createRef} className="fixed inset-0 z-[70]" data-testid="pe-signature-create">
        <SignaturePad
          title={role === "signature" ? labels.padTitle : labels.initialsPadTitle}
          onCancel={() => (saved.length > 0 ? setCreating(false) : close())}
          onSave={(dataUrl, remember) => {
            if (remember) {
              if (role === "signature") addSignature(dataUrl);
              else saveInitials(dataUrl);
            }
            use(dataUrl);
          }}
        />
      </div>
    );
  }

  const isSignature = role === "signature";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={close} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="pe-signature-dialog"
        data-role={role}
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <PenLine size={15} className="text-primary" aria-hidden="true" />
          </span>
          <h2 id={titleId} className="text-sm font-semibold text-foreground">
            {isSignature ? labels.dialogTitle : labels.dialogInitialsTitle}
          </h2>
        </div>
        <p className="text-xs text-muted-foreground">
          {isSignature ? labels.saved : labels.savedInitials}
        </p>
        <ul className="flex flex-col gap-2">
          {saved.map((item) => (
            <li key={item.id} className="flex items-center gap-2">
              <button
                type="button"
                data-testid="pe-signature-saved"
                aria-label={isSignature ? labels.use : labels.useInitials}
                onClick={() => use(item.dataUrl)}
                className="flex h-16 min-w-0 flex-1 items-center justify-center rounded-lg border border-border bg-white px-3 hover:border-primary"
              >
                <img src={item.dataUrl} alt="" className="max-h-12 max-w-full object-contain" />
              </button>
              <button
                type="button"
                data-testid="pe-signature-delete"
                aria-label={isSignature ? labels.delete : labels.deleteInitials}
                title={isSignature ? labels.delete : labels.deleteInitials}
                onClick={() => remove(item.id)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            data-testid="pe-signature-new"
            onClick={() => setCreating(true)}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
          >
            <Plus size={14} aria-hidden="true" />
            {labels.createNew}
          </button>
          <button
            type="button"
            onClick={close}
            className="ms-auto rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
          >
            {t.common.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
