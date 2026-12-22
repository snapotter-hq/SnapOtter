import { FileKey, LoaderCircle, SquareDashed } from "lucide-react";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import { forgetAsset, registerAsset } from "@/lib/pdf-editor/assets";
import { pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import { newId } from "@/lib/pdf-editor/ids";
import {
  CERT_ACCEPT,
  certFileProblem,
  type SignatureFieldChoice,
  unsignedSignatureFields,
} from "@/lib/pdf-editor/signing";
import { cn } from "@/lib/utils";
import { type PdfEditorToolId, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useExportUi } from "./export-store";
import { loadSessionSignatures, signedFieldNames, useSignUi } from "./sign-store";
import { requestOpenSignedCopy } from "./signed-copy";
import { usePdfSave } from "./use-pdf-save";

type FieldKind = SignatureFieldChoice["kind"];

const INPUT =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none";

/** The certificate dialog, mounted while it is open so its password lives only in its state. */
export function CertSignDialog() {
  const open = useSignUi((s) => s.certOpen);
  return open ? <CertSignDialogBody /> : null;
}

/**
 * Sign the saved PDF with a certificate (.p12 or .pfx). The password is held
 * in this component's state, sent with the one save request, and cleared as
 * soon as that request ends; nothing of it reaches the store, its history or
 * a draft. Errors (wrong password, unreadable certificate) show inline and
 * the dialog stays open for another try.
 */
function CertSignDialogBody() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.cert;
  const { run, progress } = usePdfSave();
  const close = useSignUi((s) => s.closeCert);
  const drawing = useSignUi((s) => s.drawingField);
  const drawn = useSignUi((s) => s.drawnField);
  const signatures = useSignUi((s) => s.signatures);
  const inspectDocument = usePdfEditorStore((s) => s.inspect.document);
  const inspectPages = usePdfEditorStore((s) => s.inspect.pages);
  const doc = usePdfEditorStore((s) => s.doc);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [kind, setKind] = useState<FieldKind>("invisible");
  const [existing, setExisting] = useState("");
  const [reason, setReason] = useState("");
  const [location, setLocation] = useState("");
  const [contact, setContact] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ downloadUrl: string; filename: string } | null>(null);
  const opening = useSignUi((s) => s.openingCopy);
  const dialogRef = useRef<HTMLDivElement>(null);
  const toolBeforeDraw = useRef<PdfEditorToolId | null>(null);
  const titleId = useId();
  const fileId = useId();
  const passwordId = useId();
  const confirming = useSignUi((s) => s.confirmSave !== null);
  const busy = progress !== null;
  const protectedToo = useExportUi((s) => s.pendingEncrypt !== null);
  useFocusTrap(dialogRef, !drawing && !confirming);

  // Protection chosen in the export dialog applies to this dialog's save only.
  useEffect(() => () => useExportUi.getState().setPendingEncrypt(null), []);

  useEffect(() => loadSessionSignatures(), []);

  const fields = useMemo(
    () =>
      unsignedSignatureFields(
        inspectDocument,
        doc.pages,
        inspectPages,
        doc.objects,
        doc.document.deleteFields,
        signedFieldNames(signatures),
      ),
    [inspectDocument, doc, inspectPages, signatures],
  );
  const chosenExisting = fields.includes(existing) ? existing : (fields[0] ?? "");

  // Drawing a field borrows the Sign tool; the tool in use before comes back after.
  useEffect(() => {
    if (drawing || toolBeforeDraw.current === null) return;
    usePdfEditorStore.getState().setTool(toolBeforeDraw.current);
    toolBeforeDraw.current = null;
  }, [drawing]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy || useSignUi.getState().confirmSave) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (useSignUi.getState().drawingField) useSignUi.getState().finishFieldDraw(null);
      else close();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [busy, close]);

  const startDraw = () => {
    setKind("new");
    toolBeforeDraw.current = usePdfEditorStore.getState().tool;
    usePdfEditorStore.getState().setTool("signature");
    useSignUi.getState().startFieldDraw();
  };

  const pickFile = (next: File | null) => {
    setError(null);
    if (!next) return setFile(null);
    const problem = certFileProblem(next);
    if (problem) {
      setFile(null);
      setError(problem === "type" ? labels.fileType : labels.fileSize);
      return;
    }
    setFile(next);
  };

  const fieldChoice = (): SignatureFieldChoice | string => {
    if (kind === "invisible") return { kind: "invisible" };
    if (kind === "existing") {
      return chosenExisting ? { kind: "existing", name: chosenExisting } : labels.needExisting;
    }
    if (!drawn || !doc.pages.some((page) => page.id === drawn.pageId)) return labels.needField;
    return { kind: "new", pageId: drawn.pageId, rect: drawn.rect };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!file) return setError(labels.needFile);
    const field = fieldChoice();
    if (typeof field === "string") return setError(field);
    setError(null);
    // A fresh asset per attempt: the server deletes the certificate after each one.
    const certAssetId = newId();
    registerAsset(certAssetId, { blob: file, kind: "cert", filename: file.name });
    let outcome: Awaited<ReturnType<typeof run>>;
    try {
      const encrypt = useExportUi.getState().pendingEncrypt;
      outcome = await run("save", {
        ...(encrypt ? { encrypt } : {}),
        digitalSignature: {
          certAssetId,
          certPassword: password,
          field,
          reason: reason.trim(),
          location: location.trim(),
          contactInfo: contact.trim(),
        },
      });
    } finally {
      forgetAsset(certAssetId);
    }
    // Declining the signed-PDF warning sent nothing, so the password stays for the retry.
    if (outcome.status !== "cancelled") setPassword("");
    if (outcome.status === "failed") {
      setError(`${labels.failed} ${pdfEditorErrorMessage(t, outcome.error)}`);
      return;
    }
    if (outcome.status === "saved") {
      const copy = { downloadUrl: outcome.result.downloadUrl, filename: outcome.filename };
      useSignUi.getState().setSignedCopy(copy);
      setDone(copy);
    }
  };

  const drawnPage = drawn ? doc.pages.findIndex((page) => page.id === drawn.pageId) : -1;
  const radio = (value: FieldKind, label: string, hint: string, disabled = false) => (
    <label
      className={cn(
        "flex items-start gap-2 rounded-md px-1 py-1 text-sm",
        disabled && "opacity-50",
      )}
    >
      <input
        type="radio"
        name="pe-cert-field"
        value={value}
        data-testid={`pe-cert-field-${value}`}
        checked={kind === value}
        disabled={disabled || busy}
        onChange={() => setKind(value)}
        className="mt-1"
      />
      <span className="flex flex-col">
        <span className="text-foreground">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );

  return (
    <>
      {drawing && (
        <section
          data-testid="pe-cert-draw-prompt"
          aria-label={labels.drawPrompt}
          className="fixed bottom-4 start-1/2 z-[60] flex w-[min(26rem,calc(100%-1rem))] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-xl rtl:translate-x-1/2"
        >
          <SquareDashed size={14} className="shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-xs text-foreground">{labels.drawPrompt}</span>
          <button
            type="button"
            data-testid="pe-cert-draw-cancel"
            onClick={() => useSignUi.getState().finishFieldDraw(null)}
            className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {t.common.cancel}
          </button>
        </section>
      )}
      <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" hidden={drawing}>
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-black/60"
          onClick={() => !busy && close()}
        />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          hidden={drawing}
          data-testid="pe-cert-dialog"
          className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-background p-5 text-start shadow-xl"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <FileKey size={15} className="text-primary" aria-hidden="true" />
            </span>
            <div>
              <h2 id={titleId} className="text-sm font-semibold text-foreground">
                {labels.title}
              </h2>
              <p className="text-xs text-muted-foreground">{labels.description}</p>
            </div>
          </div>
          {protectedToo && !done && (
            <p data-testid="pe-cert-protected" className="text-xs text-muted-foreground">
              {t.pdfEditor.exportOptions.alsoProtected}
            </p>
          )}
          {done ? (
            <div data-testid="pe-cert-done" className="flex flex-col gap-3">
              <p className="text-sm text-foreground">
                {format(labels.done, { filename: done.filename })}
              </p>
              <p className="text-xs text-muted-foreground">{labels.doneHint}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={close}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
                >
                  {t.common.close}
                </button>
                <button
                  type="button"
                  data-testid="pe-cert-open-signed"
                  disabled={opening}
                  onClick={() => void requestOpenSignedCopy(done)}
                  className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {labels.openSigned}
                </button>
              </div>
            </div>
          ) : (
            <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
              <div className="flex flex-col gap-1">
                <label htmlFor={fileId} className="text-xs font-medium text-muted-foreground">
                  {labels.file}
                </label>
                <input
                  id={fileId}
                  type="file"
                  accept={CERT_ACCEPT}
                  data-testid="pe-cert-file"
                  disabled={busy}
                  onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
                  className="text-sm text-foreground file:me-2 file:rounded-md file:border file:border-border file:bg-muted file:px-2 file:py-1 file:text-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={passwordId} className="text-xs font-medium text-muted-foreground">
                  {labels.password}
                </label>
                <input
                  id={passwordId}
                  type="password"
                  autoComplete="new-password"
                  data-testid="pe-cert-password"
                  value={password}
                  disabled={busy}
                  onChange={(event) => setPassword(event.target.value)}
                  className={INPUT}
                />
                <p className="text-xs text-muted-foreground">{labels.passwordNote}</p>
              </div>
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-xs font-medium text-muted-foreground">
                  {labels.placement}
                </legend>
                {radio("invisible", labels.invisible, labels.invisibleHint)}
                {radio(
                  "existing",
                  labels.existing,
                  fields.length > 0 ? labels.existingHint : labels.noFields,
                  fields.length === 0,
                )}
                {kind === "existing" && fields.length > 0 && (
                  <select
                    data-testid="pe-cert-existing"
                    aria-label={labels.existing}
                    value={chosenExisting}
                    disabled={busy}
                    onChange={(event) => setExisting(event.target.value)}
                    className={cn(INPUT, "ms-6 w-auto")}
                  >
                    {fields.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
                {radio("new", labels.newField, labels.newFieldHint)}
                {kind === "new" && (
                  <div className="ms-6 flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="pe-cert-draw"
                      disabled={busy}
                      onClick={startDraw}
                      className="rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-muted"
                    >
                      {drawnPage >= 0 ? labels.redrawField : labels.drawField}
                    </button>
                    {drawnPage >= 0 && (
                      <span data-testid="pe-cert-drawn" className="text-xs text-muted-foreground">
                        {format(labels.fieldDrawn, { page: drawnPage + 1 })}
                      </span>
                    )}
                  </div>
                )}
              </fieldset>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    ["reason", labels.reason, reason, setReason],
                    ["location", labels.location, location, setLocation],
                    ["contact", labels.contact, contact, setContact],
                  ] as const
                ).map(([key, label, value, set]) => (
                  <label key={key} className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">{label}</span>
                    <input
                      data-testid={`pe-cert-${key}`}
                      value={value}
                      maxLength={500}
                      disabled={busy}
                      placeholder={labels.optional}
                      onChange={(event) => set(event.target.value)}
                      className={INPUT}
                    />
                  </label>
                ))}
              </div>
              {error && (
                <p
                  role="alert"
                  data-testid="pe-cert-error"
                  className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
                >
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={close}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted disabled:opacity-60"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  data-testid="pe-cert-submit"
                  disabled={busy}
                  className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {busy && <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />}
                  {busy ? labels.signing : labels.submit}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
