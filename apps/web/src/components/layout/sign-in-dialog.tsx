import { X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { refreshAuth, useAuth } from "@/hooks/use-auth";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { setToken } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { useSignInDialogStore } from "@/stores/sign-in-dialog-store";

/**
 * Sign-in for an AUTH_ENABLED=optional instance, without leaving the page.
 * Posting here upgrades the session and calls refreshAuth(), so a tool form,
 * an upload, or a running job on the page behind the dialog is untouched.
 * Accounts that need MFA or enrollment are sent to the full login page, which
 * owns those flows.
 */
export function SignInDialog() {
  const { t } = useTranslation();
  const { authOptional } = useAuth();
  const open = useSignInDialogStore((s) => s.open);
  const closeDialog = useSignInDialogStore((s) => s.closeDialog);
  const dialogRef = useRef<HTMLDivElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useFocusTrap(dialogRef, open && authOptional);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDialog();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, closeDialog]);

  useEffect(() => {
    // A reopened dialog starts clean, but keeps the typed name on a retry.
    if (!open) {
      setPassword("");
      setError("");
      setLoading(false);
    }
  }, [open]);

  if (!open || !authOptional) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    let leaving = false;
    try {
      const res = await fetch(appUrl("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (data?.code === "MFA_ENROLLMENT_REQUIRED" || data?.code === "MFA_POLICY_UNAVAILABLE") {
          // These flows own their own tokens and retries, so the standalone
          // login page handles them rather than a half-dialog.
          leaving = true;
          window.location.href = appUrl("/login");
          return;
        }
        if (data?.code === "USER_DISABLED") setError(t.auth.accountDisabled);
        else if (data?.code === "IP_NOT_ALLOWED") setError(t.auth.ipNotAllowed);
        else if (res.status === 429) setError(t.auth.loginThrottledUnknownWait);
        else if (res.status === 401 || res.status === 400) setError(t.auth.invalidCredentials);
        else setError(t.auth.connectionError);
        return;
      }
      if (data?.requiresMfa || data?.requiresMfaEnrollment) {
        leaving = true;
        const next =
          data?.requiresMfa && data?.mfaToken
            ? `/login?mfaToken=${encodeURIComponent(data.mfaToken)}`
            : "/login";
        window.location.href = appUrl(next);
        return;
      }
      try {
        setToken(data?.token ?? "");
        localStorage.setItem("snapotter-username", data?.user?.username || username);
      } catch {
        // The session cookie still authenticates the browser (#2053).
      }
      closeDialog();
      usernameRef.current?.blur();
      refreshAuth();
    } catch (err) {
      console.warn("Sign-in request failed", err);
      setError(t.auth.connectionError);
    } finally {
      if (!leaving) setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
        onClick={closeDialog}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sign-in-dialog-title"
        className="relative bg-background border border-border rounded-xl shadow-2xl w-full max-w-sm mx-4"
        data-testid="sign-in-dialog"
      >
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h2 id="sign-in-dialog-title" className="text-lg font-semibold text-foreground">
            {t.auth.login}
          </h2>
          <button
            type="button"
            onClick={closeDialog}
            className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
            aria-label={t.common.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="sign-in-username" className="text-sm font-medium text-foreground">
              {t.auth.username}
            </label>
            <input
              ref={usernameRef}
              id="sign-in-username"
              name="username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="sign-in-password" className="text-sm font-medium text-foreground">
              {t.auth.password}
            </label>
            <input
              id="sign-in-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={loading || !username || !password}
            className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            {loading ? t.auth.loggingIn : t.auth.loginButton}
          </button>
        </form>
      </div>
    </div>
  );
}
