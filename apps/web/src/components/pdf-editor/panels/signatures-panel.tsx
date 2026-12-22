import { FileKey, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { format, formatDateTime } from "@/lib/format";
import type { SignatureInfo } from "@/lib/pdf-editor/api";
import { openSavedResult } from "@/lib/pdf-editor/document-opener";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { loadSessionSignatures, useSignUi } from "../sign-store";
import { PanelEmpty } from "./panel-empty";

function SignatureRow({ signature }: { signature: SignatureInfo }) {
  const { t, locale } = useTranslation();
  const labels = t.pdfEditor.signatures;
  const intact = signature.intact && !signature.modifiedAfter;
  return (
    <li
      data-testid="pe-signature-row"
      data-intact={intact ? "true" : "false"}
      className="flex flex-col gap-1 rounded-md border border-border px-2.5 py-2 text-sm"
    >
      <div className="flex items-center gap-2">
        {intact ? (
          <ShieldCheck size={15} className="shrink-0 text-success" aria-hidden="true" />
        ) : (
          <ShieldAlert size={15} className="shrink-0 text-destructive" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {signature.signer || labels.unknownSigner}
        </span>
        <span
          data-testid="pe-signature-status"
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-xs",
            intact ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
          )}
        >
          {intact ? labels.intact : labels.modified}
        </span>
      </div>
      <span className="truncate text-xs text-muted-foreground">
        {format(labels.field, { name: signature.field })}
      </span>
      {signature.signedAt && (
        <span className="text-xs text-muted-foreground">
          {format(labels.signedAt, { time: formatDateTime(signature.signedAt, locale) })}
        </span>
      )}
      <span className="text-xs text-muted-foreground">
        {signature.coversWholeDocument ? labels.wholeDocument : labels.partial}
      </span>
    </li>
  );
}

/**
 * The digital signatures of the PDF as it was opened, checked on the server
 * without any network lookups: whether each one still matches the file, not
 * whether its certificate is trusted. A copy signed and saved here is a new
 * file; the panel offers to open it, which checks that copy's signatures.
 */
export function SignaturesPanel(_props: LeftPanelTabProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.signatures;
  const sessionId = usePdfEditorStore((s) => s.session?.id ?? null);
  const signatures = useSignUi((s) =>
    s.signatures?.sessionId === sessionId ? s.signatures : null,
  );
  const signedCopy = useSignUi((s) => s.signedCopy);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (sessionId) loadSessionSignatures();
  }, [sessionId]);

  const openSigned = async () => {
    if (!signedCopy) return;
    setOpening(true);
    try {
      await openSavedResult(signedCopy.downloadUrl, signedCopy.filename);
    } catch {
      setOpening(false);
      toast.error(t.pdfEditor.cert.openFailed, { id: "pdf-editor-sign" });
    }
  };

  const copyNotice = signedCopy && (
    <div
      data-testid="pe-signatures-signed-copy"
      className="flex flex-col gap-2 rounded-md bg-primary/5 px-2.5 py-2 text-xs text-foreground"
    >
      <p>{labels.signedCopy}</p>
      <button
        type="button"
        data-testid="pe-signatures-open-signed"
        disabled={opening}
        onClick={() => void openSigned()}
        className="flex items-center justify-center gap-1.5 self-start rounded-md border border-border bg-background px-2.5 py-1 hover:bg-muted disabled:opacity-60"
      >
        <FileKey size={13} aria-hidden="true" />
        {labels.openSigned}
      </button>
    </div>
  );

  let body: React.ReactNode;
  if (!signatures || signatures.status === "loading") {
    body = <p className="px-1 text-sm text-muted-foreground">{labels.loading}</p>;
  } else if (signatures.status === "error") {
    body = (
      <div className="flex flex-col items-start gap-2 px-1 text-sm text-muted-foreground">
        <p>{labels.failed}</p>
        <button
          type="button"
          onClick={() => loadSessionSignatures(true)}
          className="rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-muted"
        >
          {labels.retry}
        </button>
      </div>
    );
  } else if (signatures.list.length === 0) {
    return (
      <div data-testid="pe-panel-signatures" className="flex h-full flex-col gap-2 p-2">
        {copyNotice}
        <PanelEmpty testId="pe-signatures-empty">{labels.empty}</PanelEmpty>
      </div>
    );
  } else {
    body = (
      <>
        <ul className="flex flex-col gap-2">
          {signatures.list.map((signature) => (
            <SignatureRow key={signature.field} signature={signature} />
          ))}
        </ul>
        <p data-testid="pe-signatures-trust" className="px-1 text-xs text-muted-foreground">
          {labels.trustNote}
        </p>
        <button
          type="button"
          onClick={() => loadSessionSignatures(true)}
          className="flex items-center gap-1.5 self-start rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <RefreshCw size={12} aria-hidden="true" />
          {labels.refresh}
        </button>
      </>
    );
  }

  return (
    <div
      data-testid="pe-panel-signatures"
      className="flex h-full flex-col gap-2 overflow-y-auto p-2"
    >
      {copyNotice}
      {body}
    </div>
  );
}
