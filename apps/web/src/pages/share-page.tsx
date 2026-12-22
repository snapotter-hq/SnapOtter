import { Download, FileText, Loader2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { appUrl, serverUrl } from "@/lib/app-url";
import { formatFileSize } from "@/lib/download";
import { format, formatDateTime } from "@/lib/format";

interface ShareInfo {
  requiresPassword: false;
  filename: string;
  size: number;
  contentType: string;
  previewable: boolean;
  expiresAt: string;
  contentUrl: string;
  downloadUrl: string;
}

interface PasswordGate {
  requiresPassword: true;
  expiresAt: string;
}

type ShareState =
  | { status: "loading" }
  | { status: "password" }
  | { status: "ready"; info: ShareInfo }
  | { status: "missing"; reason: "expired" | "unavailable" };

/**
 * The page behind a share link. It is deliberately outside the app shell: the
 * visitor has no account, and the token in the URL is the only credential.
 * Nothing about the job, owner, or other results is exposed here.
 */
export function SharePage() {
  const { t, locale } = useTranslation();
  const { token = "" } = useParams<{ token: string }>();
  const [state, setState] = useState<ShareState>({ status: "loading" });
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockFailure, setUnlockFailure] = useState<"wrong" | "locked" | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(appUrl(`/api/v1/shares/${encodeURIComponent(token)}`));
      if (res.status === 404) {
        setState({ status: "missing", reason: "expired" });
        return;
      }
      if (!res.ok) {
        setState({ status: "missing", reason: "unavailable" });
        return;
      }
      const data = (await res.json()) as ShareInfo | PasswordGate;
      if (data.requiresPassword) setState({ status: "password" });
      else setState({ status: "ready", info: data });
    } catch {
      setState({ status: "missing", reason: "unavailable" });
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    document.title = `${t.resultShare.pageTitle} · SnapOtter`;
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    const referrer = document.createElement("meta");
    referrer.name = "referrer";
    referrer.content = "no-referrer";
    const description = document.createElement("meta");
    description.name = "description";
    description.content = t.resultShare.pageDescription;
    document.head.append(robots, referrer, description);
    return () => {
      robots.remove();
      referrer.remove();
      description.remove();
    };
  }, [t.resultShare.pageDescription, t.resultShare.pageTitle]);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    if (unlocking) return;
    setUnlocking(true);
    setUnlockFailure(null);
    try {
      const res = await fetch(appUrl(`/api/v1/shares/${encodeURIComponent(token)}/unlock`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.status === 429) {
        setUnlockFailure("locked");
        return;
      }
      if (res.status === 401) {
        setUnlockFailure("wrong");
        return;
      }
      if (!res.ok) {
        setState({ status: "missing", reason: "unavailable" });
        return;
      }
      setPassword("");
      await load();
    } catch {
      setUnlockFailure("wrong");
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground">{t.resultShare.pageTitle}</span>
        </div>

        {state.status === "loading" && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t.common.loading}
          </div>
        )}

        {state.status === "missing" && (
          <p className="text-sm text-muted-foreground" role="alert" data-testid="share-missing">
            {state.reason === "expired" ? t.resultShare.expired : t.resultShare.notFound}
          </p>
        )}

        {state.status === "password" && (
          <form onSubmit={(e) => void unlock(e)} className="space-y-3">
            <p className="text-sm text-muted-foreground">{t.resultShare.passwordPrompt}</p>
            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground">{t.resultShare.passwordField}</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                data-testid="share-unlock-password"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              />
            </label>
            {unlockFailure && (
              <p
                className="text-xs text-destructive-ink"
                role="alert"
                data-testid="share-unlock-error"
              >
                {unlockFailure === "locked" ? t.resultShare.lockedOut : t.resultShare.wrongPassword}
              </p>
            )}
            <button
              type="submit"
              disabled={unlocking || password.length === 0}
              className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              data-testid="share-unlock"
            >
              {unlocking ? t.resultShare.unlocking : t.resultShare.unlock}
            </button>
          </form>
        )}

        {state.status === "ready" && (
          <div className="space-y-4" data-testid="share-ready">
            <div className="flex items-center gap-2 text-sm text-foreground">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-all">{state.info.filename}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {formatFileSize(state.info.size)}
              </span>
            </div>

            {state.info.previewable && (
              <div className="overflow-hidden rounded-lg border border-border bg-muted/30">
                <img
                  src={serverUrl(state.info.contentUrl)}
                  alt={state.info.filename}
                  className="mx-auto max-h-[60vh] w-auto max-w-full object-contain"
                />
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              {format(t.resultShare.expiresAt, {
                date: formatDateTime(state.info.expiresAt, locale),
              })}
            </p>

            <a
              href={serverUrl(state.info.downloadUrl)}
              download={state.info.filename}
              data-testid="share-download"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {t.common.download}
            </a>
          </div>
        )}
      </div>
    </main>
  );
}
