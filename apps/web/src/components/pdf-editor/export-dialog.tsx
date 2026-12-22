import { TOOLS, type Tool, toolSection } from "@snapotter/shared";
import { LoaderCircle, PackageCheck } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import {
  type Encryption,
  type EncryptProblem,
  encryptProblem,
  type PasswordStrength,
  PERMISSION_KEYS,
  type PermissionKey,
  passwordStrength,
} from "@/lib/pdf-editor/export-options";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useExportUi } from "./export-store";
import { useSignUi } from "./sign-store";
import { usePdfSave } from "./use-pdf-save";

const INPUT =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none";

const PDFA_TOOL = TOOLS.find((tool: Tool) => tool.id === "pdfa-convert");
const PDFA_HREF = PDFA_TOOL ? `/${toolSection(PDFA_TOOL)}/${PDFA_TOOL.id}` : null;

const STRENGTH_CLASS: Record<Exclude<PasswordStrength, "empty">, string> = {
  weak: "text-destructive",
  fair: "text-amber-600 dark:text-amber-400",
  strong: "text-emerald-600 dark:text-emerald-400",
};

/** The export options dialog, mounted while open so passwords live only in its state. */
export function ExportDialog() {
  const open = useExportUi((s) => s.open);
  return open ? <ExportDialogBody /> : null;
}

function Toggle({
  testId,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  testId: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 accent-primary"
      />
      <span className="flex flex-col gap-0.5">
        {label}
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

function PasswordField({
  testId,
  label,
  hint,
  value,
  disabled,
  onChange,
  strength,
}: {
  testId: string;
  label: string;
  hint?: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  strength?: PasswordStrength;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        data-testid={testId}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT}
      />
      {strength && strength !== "empty" && (
        <p data-testid={`${testId}-strength`} className={cn("text-xs", STRENGTH_CLASS[strength])}>
          {t.pdfEditor.exportOptions.strength[strength]}
        </p>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Flatten, remove metadata, fast web view and password protection for the
 * next save. The first three are document settings (undoable, kept in
 * drafts). The passwords are held in this component's state, sent with the one
 * save request and cleared when it ends; nothing of them reaches the store,
 * its history or a draft.
 */
function ExportDialogBody() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.exportOptions;
  const { run, progress } = usePdfSave();
  const close = useExportUi((s) => s.closeDialog);
  const options = usePdfEditorStore((s) => s.doc.export);
  const [flatten, setFlatten] = useState(options.flatten);
  const [scrub, setScrub] = useState(options.scrubMetadata);
  const [linearize, setLinearize] = useState(options.linearize);
  const [protect, setProtect] = useState(false);
  const [userPassword, setUserPassword] = useState("");
  const [userConfirm, setUserConfirm] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerConfirm, setOwnerConfirm] = useState("");
  const [permissions, setPermissions] = useState<Record<PermissionKey, boolean>>({
    allowPrint: true,
    allowCopy: true,
    allowModify: false,
    allowAnnotate: true,
    allowFillForms: true,
  });
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const busy = progress !== null;
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [busy, close]);

  const problemText = (problem: Exclude<EncryptProblem, null>) =>
    ({
      ownerRequired: labels.ownerRequired,
      ownerMismatch: labels.ownerMismatch,
      userMismatch: labels.userMismatch,
    })[problem];

  /** The persisted options go into the document; returns the encryption to send, or null. */
  const prepare = (): { encrypt: Encryption | null } | null => {
    let encrypt: Encryption | null = null;
    if (protect) {
      const problem = encryptProblem({ ownerPassword, ownerConfirm, userPassword, userConfirm });
      if (problem) {
        setError(problemText(problem));
        return null;
      }
      encrypt = { userPassword, ownerPassword, ...permissions };
    }
    setError(null);
    usePdfEditorStore.getState().updateExport({ flatten, scrubMetadata: scrub, linearize });
    return { encrypt };
  };

  const clearSecrets = () => {
    setUserPassword("");
    setUserConfirm("");
    setOwnerPassword("");
    setOwnerConfirm("");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const prepared = prepare();
    if (!prepared) return;
    const outcome = await run("save", prepared.encrypt ? { encrypt: prepared.encrypt } : {});
    if (outcome.status === "cancelled") return;
    clearSecrets();
    if (outcome.status === "failed") {
      setError(`${labels.failed} ${pdfEditorErrorMessage(t, outcome.error)}`);
      return;
    }
    close();
  };

  const continueToSigning = () => {
    if (busy) return;
    const prepared = prepare();
    if (!prepared?.encrypt) return;
    useExportUi.getState().setPendingEncrypt(prepared.encrypt);
    clearSecrets();
    close();
    useSignUi.getState().openCert();
  };

  const strength = passwordStrength(ownerPassword);
  const userStrength = passwordStrength(userPassword);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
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
        data-testid="pe-export-dialog"
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <PackageCheck size={15} className="text-primary" aria-hidden="true" />
          </span>
          <div>
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              {labels.title}
            </h2>
            <p className="text-xs text-muted-foreground">{labels.description}</p>
          </div>
        </div>
        <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
          <Toggle
            testId="pe-export-flatten"
            label={labels.flatten}
            hint={labels.flattenHint}
            checked={flatten}
            disabled={busy}
            onChange={setFlatten}
          />
          <Toggle
            testId="pe-export-scrub"
            label={labels.scrub}
            hint={labels.scrubHint}
            checked={scrub}
            disabled={busy}
            onChange={setScrub}
          />
          <Toggle
            testId="pe-export-linearize"
            label={labels.linearize}
            hint={labels.linearizeHint}
            checked={linearize}
            disabled={busy}
            onChange={setLinearize}
          />
          <Toggle
            testId="pe-export-protect"
            label={labels.protect}
            hint={labels.protectHint}
            checked={protect}
            disabled={busy}
            onChange={setProtect}
          />
          {protect && (
            <fieldset
              data-testid="pe-export-protect-fields"
              className="flex flex-col gap-3 rounded-lg border border-border p-3"
            >
              <PasswordField
                testId="pe-export-user-password"
                label={labels.userPassword}
                hint={labels.userPasswordHint}
                value={userPassword}
                disabled={busy}
                onChange={setUserPassword}
                strength={userStrength}
              />
              {userPassword.length > 0 && (
                <PasswordField
                  testId="pe-export-user-confirm"
                  label={labels.confirm}
                  value={userConfirm}
                  disabled={busy}
                  onChange={setUserConfirm}
                />
              )}
              <PasswordField
                testId="pe-export-owner-password"
                label={labels.ownerPassword}
                hint={labels.ownerPasswordHint}
                value={ownerPassword}
                disabled={busy}
                onChange={setOwnerPassword}
                strength={strength}
              />
              <PasswordField
                testId="pe-export-owner-confirm"
                label={labels.confirm}
                value={ownerConfirm}
                disabled={busy}
                onChange={setOwnerConfirm}
              />
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-xs font-medium text-muted-foreground">
                  {labels.permissions}
                </legend>
                {PERMISSION_KEYS.map((key) => (
                  <label key={key} className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      data-testid={`pe-export-${key}`}
                      checked={permissions[key]}
                      disabled={busy}
                      onChange={(event) =>
                        setPermissions((current) => ({ ...current, [key]: event.target.checked }))
                      }
                      className="h-4 w-4 accent-primary"
                    />
                    {labels.permissionNames[key]}
                  </label>
                ))}
              </fieldset>
              <p className="text-xs text-muted-foreground">{labels.permissionsNote}</p>
              <p className="text-xs text-muted-foreground">{labels.passwordNote}</p>
              <button
                type="button"
                data-testid="pe-export-sign"
                disabled={busy}
                onClick={continueToSigning}
                className="self-start rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-muted disabled:opacity-60"
              >
                {labels.continueToSigning}
              </button>
            </fieldset>
          )}
          {PDFA_HREF && (
            <p className="text-xs text-muted-foreground">
              {labels.pdfaNote}{" "}
              <a
                href={PDFA_HREF}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="pe-export-pdfa-link"
                className="text-primary underline"
              >
                {labels.pdfaLink}
              </a>
            </p>
          )}
          {error && (
            <p role="alert" data-testid="pe-export-error" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              data-testid="pe-export-cancel"
              disabled={busy}
              onClick={close}
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted disabled:opacity-60"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              data-testid="pe-export-submit"
              disabled={busy}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {busy && <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />}
              {busy ? labels.saving : labels.submit}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
