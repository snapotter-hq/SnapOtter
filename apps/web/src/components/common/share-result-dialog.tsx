import { CheckCircle2, Copy, Share2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { useTimeouts } from "@/hooks/use-timeouts";
import { apiDelete, apiPost } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format, formatDateTime } from "@/lib/format";

type Expiry = "1h" | "24h" | "7d";

interface CreateShareResponse {
  id: string;
  token: string;
  path: string;
  expiresAt: string;
  passwordProtected: boolean;
  clamped: boolean;
}

interface ShareResultDialogProps {
  jobId: string;
  filename: string;
  onClose: () => void;
}

/**
 * Creates one public link for one finished result, then shows it once. The
 * token is not stored anywhere retrievable after this dialog closes, so the
 * copy field is the only chance to keep it.
 */
export function ShareResultDialog({ jobId, filename, onClose }: ShareResultDialogProps) {
  const { t, locale } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const passwordId = useId();
  const linkId = useId();
  const later = useTimeouts();
  const [expiry, setExpiry] = useState<Expiry>("24h");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [share, setShare] = useState<CreateShareResponse | null>(null);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState(false);

  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onClose]);

  useEffect(() => {
    if (!share) return;
    setLink(`${window.location.origin}${appUrl(share.path)}`);
  }, [share]);

  const createLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(false);
    try {
      const created = await apiPost<CreateShareResponse>("/v1/result-shares", {
        jobId,
        filename,
        expiresIn: expiry,
        ...(password.length > 0 ? { password } : {}),
      });
      setShare(created);
      setRevoked(false);
    } catch {
      setError(true);
    } finally {
      setCreating(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      later(() => setCopied(false), 2000, "copied");
    } catch {
      const input = document.getElementById(linkId) as HTMLInputElement | null;
      input?.select();
    }
  };

  const revoke = async () => {
    if (!share || revoking) return;
    setRevoking(true);
    setError(false);
    try {
      await apiDelete(`/v1/result-shares/${share.id}`);
      setRevoked(true);
    } catch {
      setError(true);
    } finally {
      setRevoking(false);
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: wrapper contains the modal, not a control
    // biome-ignore lint/a11y/useKeyWithClickEvents: the dialog inside owns every action
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center"
      onClick={(e) => e.stopPropagation()}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-testid="share-result-dialog"
        className="relative z-10 mx-4 w-full max-w-md rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <div className="flex items-start gap-2">
          <Share2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              {t.resultShare.dialogTitle}
            </h2>
            <p id={descriptionId} className="mt-1 text-xs text-muted-foreground">
              {t.resultShare.dialogDescription}
            </p>
          </div>
        </div>

        {share ? (
          <div className="mt-4 space-y-3">
            <label htmlFor={linkId} className="block space-y-1 text-xs">
              <span className="text-muted-foreground">{t.resultShare.linkLabel}</span>
              <div className="flex items-stretch gap-2">
                <input
                  id={linkId}
                  data-testid="share-link"
                  type="text"
                  readOnly
                  value={link}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
                <button
                  type="button"
                  data-testid="share-copy"
                  onClick={() => void copyLink()}
                  disabled={revoked}
                  className="shrink-0 rounded-lg border border-border px-3 text-sm text-foreground hover:bg-muted disabled:opacity-50"
                  aria-label={copied ? t.common.copied : t.common.copy}
                >
                  {copied ? (
                    <CheckCircle2 className="h-4 w-4 text-success-ink" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
            </label>

            <p className="text-xs text-muted-foreground">
              {format(t.resultShare.expiresAt, {
                date: formatDateTime(share.expiresAt, locale),
              })}
            </p>
            {share.clamped && (
              <p className="text-xs text-muted-foreground">{t.resultShare.clampedNotice}</p>
            )}
            {revoked && (
              <p className="text-xs text-success-ink" data-testid="share-revoked">
                {t.resultShare.revoked}
              </p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                data-testid="share-revoke"
                onClick={() => void revoke()}
                disabled={revoking || revoked}
                className="w-full rounded-lg border border-border px-4 py-2 text-sm text-destructive-ink hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t.resultShare.revoke}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={createLink} className="mt-4 space-y-3">
            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">{t.resultShare.expiryLabel}</span>
              <select
                data-testid="share-expiry"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value as Expiry)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                <option value="1h">{t.resultShare.expiry1h}</option>
                <option value="24h">{t.resultShare.expiry24h}</option>
                <option value="7d">{t.resultShare.expiry7d}</option>
              </select>
            </label>

            <label htmlFor={passwordId} className="block space-y-1 text-xs">
              <span className="text-muted-foreground">{t.resultShare.passwordLabel}</span>
              <input
                id={passwordId}
                data-testid="share-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={4}
                maxLength={128}
                autoComplete="new-password"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              />
              <span className="text-muted-foreground">{t.resultShare.passwordHint}</span>
            </label>

            {error && (
              <p className="text-xs text-destructive-ink" role="alert">
                {t.common.error}
              </p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-muted"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                data-testid="share-create"
                disabled={creating || (password.length > 0 && password.length < 4)}
                className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {creating ? t.resultShare.creating : t.common.create}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
