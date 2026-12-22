import type { TranslationKeys } from "@snapotter/shared";
import { KeyRound } from "lucide-react";
import QRCodeStyling from "qr-code-styling";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useTimeouts } from "@/hooks/use-timeouts";
import { clearToken, setToken } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format, plural } from "@/lib/format";
import { pickIdpLoginUrl } from "@/lib/sso-redirect";
import { copyToClipboard } from "@/lib/utils";

/**
 * The last step of every successful login: remember the token and username,
 * then go into the app. Every route that returns a session token also sets the
 * session cookie, so a storage failure (a full quota) must not read as a failed
 * login and send the user back to retype a good password; the app runs on the
 * cookie without the stored copies (#2053). Each write has its own try so one
 * failing doesn't skip the other, and a failed write removes the old value, so
 * a token or username left by an earlier session can't outlive this login.
 */
function completeLogin(
  data: { token?: string; user?: { username?: string; mustChangePassword?: boolean } },
  typedUsername: string,
): void {
  try {
    setToken(data.token ?? "");
  } catch (err) {
    console.warn(
      "Could not save the session token to browser storage; using the session cookie",
      err,
    );
    try {
      clearToken();
    } catch {
      /* storage is unusable; nothing stale to clear */
    }
  }
  try {
    localStorage.setItem("snapotter-username", data.user?.username || typedUsername);
  } catch (err) {
    console.warn("Could not save the username to browser storage", err);
    try {
      localStorage.removeItem("snapotter-username");
    } catch {
      /* storage is unusable; nothing stale to clear */
    }
  }
  window.location.href = appUrl(data.user?.mustChangePassword ? "/change-password" : "/");
}

function parseManualSecret(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

/**
 * Minutes to wait after a 429, or null when the response carries no usable
 * hint. The per-username throttle sends `retryAfter` seconds in its body
 * (#820), and it and the per-IP limiter both set Retry-After, but a reverse
 * proxy doing its own rate limiting can answer with neither.
 *
 * The two sources are read independently rather than with `??` so that a body
 * field which is present but unusable (a duration string, an HTTP-date, a
 * shape some other 429 producer invented) falls through to a header that does
 * parse, instead of burying a number the response was carrying all along.
 */
function retryAfterMinutes(bodyRetryAfter: unknown, header: string | null): number | null {
  for (const source of [bodyRetryAfter, header]) {
    const seconds = Number(source);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds / 60);
  }
  return null;
}

/**
 * Shared by handleMfaComplete and handleEnrollComplete: both hit a per-IP
 * throttle tighter than the login route's own (#1148), and neither should
 * clear the code the user just typed on a 429 or 5xx, since the code was
 * probably fine and clearing it invites an immediate retype that earns
 * another 429. "Too many login attempts" (the message #826 gave handleSubmit)
 * is also wrong here: this user is past the password and one code away, not
 * guessing credentials.
 *
 * MFA_EXPIRED (#1234) and MFA_ATTEMPTS_EXHAUSTED (#2019) are 401s like a wrong
 * code, but the challenge token is gone (5 minute TTL, or burned by 5 wrong
 * codes) so no later code can work. `restart` tells the caller to drop back to
 * the password form.
 */
function mfaFailureMessage(
  status: number,
  code: unknown,
  bodyRetryAfter: unknown,
  header: string | null,
  t: TranslationKeys,
  locale: string,
  enrolling = false,
): { message: string; clearCode: boolean; restart: boolean } {
  if (code === "USER_DISABLED") {
    return { message: t.auth.accountDisabled, clearCode: true, restart: true };
  }
  if (code === "MFA_NOT_CONFIGURED") {
    return { message: t.auth.mfaNotConfigured, clearCode: true, restart: true };
  }
  if (code === "MFA_ALREADY_ENABLED") {
    return { message: t.auth.mfaAlreadyEnabled, clearCode: true, restart: true };
  }
  if (code === "MFA_ATTEMPTS_EXHAUSTED") {
    return {
      message: enrolling ? t.auth.mfaEnrollmentAttemptsExhausted : t.auth.mfaAttemptsExhausted,
      clearCode: true,
      restart: true,
    };
  }
  if (code === "IP_NOT_ALLOWED") {
    return { message: t.auth.ipNotAllowed, clearCode: false, restart: false };
  }
  if (code === "DECRYPTION_FAILED") {
    return { message: t.auth.mfaUnreadable, clearCode: false, restart: false };
  }
  if (status === 429) {
    const minutes = retryAfterMinutes(bodyRetryAfter, header);
    return {
      message:
        minutes === null
          ? t.auth.mfaThrottledUnknownWait
          : format(plural(minutes, t.auth.mfaThrottled, locale), { minutes }),
      clearCode: false,
      restart: false,
    };
  }
  if (code === "INVALID_CODE") {
    return { message: t.auth.mfaInvalidCode, clearCode: true, restart: false };
  }
  if (
    code === "MFA_EXPIRED" ||
    (status >= 400 && status < 500 && typeof code === "string" && code.length > 0)
  ) {
    return {
      message: enrolling ? t.auth.mfaEnrollmentExpired : t.auth.mfaExpired,
      clearCode: true,
      restart: true,
    };
  }
  return { message: t.auth.connectionError, clearCode: false, restart: false };
}

/**
 * A code the server could accept: a 6-digit TOTP or an 8-character hex
 * recovery code. Anything else is a certain INVALID_CODE that would still
 * burn one of the challenge's few attempts, so Verify stays disabled (#2050).
 */
const MFA_CODE_SHAPE = /^(\d{6}|[0-9a-f]{8})$/;
const RECOVERY_CODE_SHAPE = /^[0-9a-f]{8}$/;

function QrCode({ uri }: { uri: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const qr = new QRCodeStyling({
      width: 200,
      height: 200,
      data: uri,
      margin: 8,
      dotsOptions: { type: "square", color: "#000000" },
      backgroundOptions: { color: "#ffffff" },
    } as never);
    const el = containerRef.current;
    if (el) {
      while (el.firstChild) el.removeChild(el.firstChild);
      qr.append(el);
    }
  }, [uri]);

  return (
    <div
      ref={containerRef}
      className="flex items-center justify-center rounded-xl border border-border p-4 bg-white w-fit"
    />
  );
}

function RotatingPhrase() {
  const { t } = useTranslation();
  const phrases = t.auth.rotatingPhrases;
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(true);
  const later = useTimeouts();

  const advance = useCallback(() => {
    setVisible(false);
    later(() => {
      setIndex((i) => (i + 1) % phrases.length);
      setVisible(true);
    }, 300);
  }, [phrases.length, later]);

  useEffect(() => {
    const timer = setInterval(advance, 3000);
    return () => clearInterval(timer);
  }, [advance]);

  return (
    <span
      className="inline-block transition-all duration-300 text-primary-foreground"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? "translateY(0)" : "translateY(-8px)",
      }}
    >
      {phrases[index]}
    </span>
  );
}

function LanguageSelector() {
  const { t, locale, setLocale, supportedLocales } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const current =
    supportedLocales.find((l) => l.code === locale) ??
    supportedLocales.find((l) => l.code === "en");

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 text-sm text-foreground/70 hover:text-foreground transition-colors px-3 py-2 rounded-lg border border-border hover:bg-muted/50"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          role="img"
          aria-label={t.a11y.language}
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
          <path d="M2 12h20" />
        </svg>
        {current?.nativeName}
      </button>
      {open && (
        <div className="absolute bottom-full mb-1 start-0 w-56 max-h-64 overflow-y-auto rounded-lg border border-border bg-background shadow-lg z-50">
          {supportedLocales.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => {
                setLocale(l.code);
                setOpen(false);
              }}
              className="w-full text-start px-3 py-2 text-sm hover:bg-muted/50 flex items-center justify-between transition-colors"
            >
              <span
                className={l.code === locale ? "font-medium text-foreground" : "text-foreground"}
              >
                {l.nativeName}
              </span>
              {l.code === locale && (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-primary shrink-0"
                  role="img"
                  aria-label={t.a11y.selected}
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LoginPage() {
  const { t, locale } = useTranslation();
  const {
    loading: authLoading = false,
    authMode,
    breakGlassActive,
    isAuthenticated,
    oidcEnabled,
    oidcProviderName,
    oidcLoginUrl,
    samlEnabled,
    samlProviderName,
    samlLoginUrl,
    ssoEnforced,
    defaultCredentialsActive,
  } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [username, setUsername] = useState("");
  const [showForgot, setShowForgot] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<"idp_logout_failed" | null>(null);
  const [loading, setLoading] = useState(false);
  const [showMfaPrompt, setShowMfaPrompt] = useState(false);
  const [errorFromRedirect, setErrorFromRedirect] = useState(false);
  const [mfaToken, setMfaToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  // A recovery code the server just refused stays on screen; Verify waits for an edit.
  const [rejectedMfaCode, setRejectedMfaCode] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const mfaInputRef = useRef<HTMLInputElement>(null);
  const [showMfaEnrollment, setShowMfaEnrollment] = useState(false);
  const [enrollmentToken, setEnrollmentToken] = useState("");
  const [enrollmentUri, setEnrollmentUri] = useState("");
  const [enrollmentRecoveryCodes, setEnrollmentRecoveryCodes] = useState<string[]>([]);
  const [enrollmentCode, setEnrollmentCode] = useState("");
  const [enrollmentLoading, setEnrollmentLoading] = useState(false);
  const [enrollmentCodesCopied, setEnrollmentCodesCopied] = useState(false);
  // Keep this above the redirect effect below. useTimeouts arms itself in its
  // own effect, effects run in hook order, and that effect schedules the MFA
  // focus on first commit; a later() before arming is silently dropped.
  const later = useTimeouts();

  const clearMfaState = useCallback(() => {
    setShowMfaPrompt(false);
    setMfaToken("");
    setMfaCode("");
    setRejectedMfaCode("");
    setShowMfaEnrollment(false);
    setEnrollmentToken("");
    setEnrollmentUri("");
    setEnrollmentRecoveryCodes([]);
    setEnrollmentCode("");
  }, []);

  useEffect(() => {
    // A successful OIDC/SAML login for an already-enrolled user redirects
    // here with a one-time mfaToken instead of completing the session
    // directly, so the TOTP challenge can be completed the same way a local
    // login's challenge is.
    const redirectedMfaToken = searchParams.get("mfaToken");
    if (redirectedMfaToken) {
      clearMfaState();
      setError("");
      setNotice(null);
      setMfaToken(redirectedMfaToken);
      setErrorFromRedirect(true);
      setShowMfaPrompt(true);
      later(() => mfaInputRef.current?.focus(), 100);
      // Drop it from the URL: it's a one-time credential and has no business
      // sitting in browser history or a Referer header for the rest of the
      // challenge. Also stops a later effect re-run (e.g. a locale switch)
      // from reopening the prompt after the user has moved past it.
      setSearchParams({}, { replace: true });
      return;
    }

    const authError = searchParams.get("error");
    if (authError) {
      const errorMessages: Record<string, string> = {
        oidc_auth_failed: t.auth.oidcAuthFailed,
        oidc_provider_unreachable: t.auth.oidcProviderUnreachable,
        oidc_session_expired: t.auth.oidcSessionExpired,
        oidc_user_not_authorized: t.auth.oidcUserNotAuthorized,
        oidc_user_limit_reached: t.auth.oidcUserLimitReached,
        saml_auth_failed: t.auth.samlAuthFailed,
        saml_user_not_authorized: t.auth.samlUserNotAuthorized,
        saml_user_limit_reached: t.auth.samlUserLimitReached,
        mfa_enrollment_required: t.auth.mfaEnrollmentRequired,
        mfa_policy_unavailable: t.auth.mfaPolicyUnavailable,
      };
      clearMfaState();
      setNotice(null);
      setError(errorMessages[authError] || t.auth.oidcGenericError);
      setErrorFromRedirect(true);
      setSearchParams({}, { replace: true });
      return;
    }

    const authNotice = searchParams.get("notice");
    if (authNotice) {
      if (authNotice === "idp_logout_failed") {
        setNotice("idp_logout_failed");
      }
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, t, later, clearMfaState]);

  // AUTH_ENABLED=sso: the login entry is the identity provider. Suppress the
  // redirect for the whole page load when the visitor arrived with an auth
  // signal (an error, an MFA token, a notice, or ?local=1), so a failed
  // provider round trip can never bounce straight back into another one.
  const autoRedirectRef = useRef(
    !searchParams.get("error") &&
      !searchParams.get("mfaToken") &&
      !searchParams.get("notice") &&
      searchParams.get("local") !== "1",
  );
  const localRequested = searchParams.get("local") === "1";
  // The mode decides whether local sign-in is offered, not whether a provider
  // happened to be advertised: an sso instance whose IdP is misconfigured still
  // refuses local passwords, so showing the normal form would only invite 401s.
  const ssoOnly = authMode === "sso";
  const idpAvailable = oidcEnabled || samlEnabled;
  const showLocalForm = !ssoOnly || (localRequested && breakGlassActive);
  // Hide the SSO buttons while the break-glass form is on screen; the form
  // offers its own way back once it is showing.
  const ssoButtonsVisible =
    (ssoEnforced || ssoOnly) && idpAvailable && !(ssoOnly && localRequested && breakGlassActive);

  useEffect(() => {
    if (!autoRedirectRef.current) return;
    if (authLoading || isAuthenticated || showMfaPrompt || showMfaEnrollment) return;
    const target = pickIdpLoginUrl(
      { authMode, oidcEnabled, oidcLoginUrl, samlEnabled, samlLoginUrl },
      searchParams,
    );
    if (target) window.location.replace(appUrl(target));
  }, [
    authLoading,
    isAuthenticated,
    authMode,
    oidcEnabled,
    oidcLoginUrl,
    samlEnabled,
    samlLoginUrl,
    searchParams,
    showMfaPrompt,
    showMfaEnrollment,
  ]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setErrorFromRedirect(false);
    setNotice(null);
    let navigating = false;
    try {
      const res = await fetch(appUrl("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        if (failure?.code === "MFA_ENROLLMENT_REQUIRED") {
          setError(t.auth.mfaEnrollmentRequired);
        } else if (failure?.code === "MFA_POLICY_UNAVAILABLE") {
          setError(t.auth.mfaPolicyUnavailable);
        } else if (failure?.code === "USER_DISABLED") {
          // The 403 only goes to a caller who proved the password (#818), so
          // saying so tells the account owner the truth without leaking it.
          setError(t.auth.accountDisabled);
        } else if (failure?.code === "IP_NOT_ALLOWED") {
          setError(t.auth.ipNotAllowed);
        } else if (failure?.code === "VALIDATION_ERROR" && failure?.rule === "maxLength") {
          setError(format(t.errors.passwordTooLongAdminReset, { maxLength: failure.maxLength }));
        } else if (res.status === 429) {
          // Every 429 this route can produce (the per-username throttle from
          // #820, the per-IP limiter, a proxy in front of us) is a "come back
          // later", so the message has to say so. Calling it bad credentials
          // sends a user who typed the right password off to guess more or
          // reset it, and the extra guesses are what keep the window hot.
          const minutes = retryAfterMinutes(failure?.retryAfter, res.headers.get("Retry-After"));
          setError(
            minutes === null
              ? t.auth.loginThrottledUnknownWait
              : format(plural(minutes, t.auth.loginThrottled, locale), {
                  minutes,
                }),
          );
        } else if (res.status === 401 || res.status === 400) {
          setError(t.auth.invalidCredentials);
        } else {
          // A 5xx (a proxy answering with HTML mid-restart, a handler crash)
          // or an unrecognized 4xx (a proxy 403, a misrouted 404, auth disabled)
          // is not a credentials problem; claiming "invalid credentials"
          // invites password resets during an outage or misconfiguration (#2052).
          setError(t.auth.connectionError);
        }
        return;
      }
      const data = await res.json();
      if (data.requiresMfaEnrollment) {
        // A licensed instance with a required MFA policy walks an unenrolled
        // user through TOTP setup at login instead of blocking them. The
        // secret is fresh per response, so once the panel is up we keep the
        // token and URI in state and never re-submit the form underneath the
        // user (that would rotate the secret out from under a scanned QR).
        setEnrollmentToken(data.enrollmentToken);
        setEnrollmentUri(data.uri);
        setEnrollmentRecoveryCodes(data.recoveryCodes ?? []);
        setShowMfaEnrollment(true);
        later(() => mfaInputRef.current?.focus(), 100);
        return;
      }
      if (data.requiresMfa) {
        setMfaToken(data.mfaToken);
        setShowMfaPrompt(true);
        later(() => mfaInputRef.current?.focus(), 100);
        return;
      }
      // The page is leaving: keep the buttons disabled so a second click
      // can't spend the single-use challenge again (#2053).
      navigating = true;
      completeLogin(data, username);
    } catch (err) {
      console.warn("Login request failed", err);
      setError(t.auth.connectionError);
    } finally {
      if (!navigating) setLoading(false);
    }
  };

  // A dead challenge token can't be retried, so leave both MFA panels and show
  // the password form with the reason (#1234).
  const restartLogin = (message: string) => {
    clearMfaState();
    setError(message);
    // The focused code input is about to unmount; don't let focus fall to <body>.
    // A challenge that started from an SSO redirect points back at the SSO
    // button when one is present instead of the local username field (#2022).
    const focusSso = errorFromRedirect;
    later(() => {
      if (focusSso) {
        const ssoLink = document.querySelector<HTMLElement>(
          'a[href$="/api/auth/oidc/login"], a[href$="/api/auth/saml/login"]',
        );
        if (ssoLink) {
          ssoLink.focus();
          return;
        }
      }
      document.getElementById("username")?.focus();
    }, 100);
  };

  const mfaCodeReady = MFA_CODE_SHAPE.test(mfaCode) && mfaCode !== rejectedMfaCode;

  const handleMfaComplete = async () => {
    setMfaLoading(true);
    setError("");
    let navigating = false;
    try {
      const res = await fetch(appUrl("/api/auth/mfa/complete"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mfaToken, code: mfaCode }),
      });
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        const { message, clearCode, restart } = mfaFailureMessage(
          res.status,
          failure?.code,
          failure?.retryAfter,
          res.headers.get("Retry-After"),
          t,
          locale,
        );
        if (restart) {
          restartLogin(message);
          return;
        }
        setError(message);
        // A TOTP rotates, so clear it; a recovery code doesn't, and the user
        // needs to see what they typed to spot the character they got wrong.
        if (clearCode && !RECOVERY_CODE_SHAPE.test(mfaCode)) setMfaCode("");
        else if (clearCode) setRejectedMfaCode(mfaCode);
        return;
      }
      const data = await res.json();
      // The page is leaving: keep the buttons disabled so a second click
      // can't spend the single-use challenge again (#2053).
      navigating = true;
      completeLogin(data, username);
    } catch (err) {
      console.warn("Login request failed", err);
      setError(t.auth.connectionError);
    } finally {
      if (!navigating) setMfaLoading(false);
    }
  };

  const handleEnrollComplete = async () => {
    setEnrollmentLoading(true);
    setError("");
    let navigating = false;
    try {
      const res = await fetch(appUrl("/api/auth/mfa/enroll-complete"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enrollmentToken, code: enrollmentCode }),
      });
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        const { message, clearCode, restart } = mfaFailureMessage(
          res.status,
          failure?.code,
          failure?.retryAfter,
          res.headers.get("Retry-After"),
          t,
          locale,
          true,
        );
        if (restart) {
          restartLogin(message);
          return;
        }
        setError(message);
        if (clearCode) setEnrollmentCode("");
        return;
      }
      const data = await res.json();
      // The page is leaving: keep the buttons disabled so a second click
      // can't spend the single-use challenge again (#2053).
      navigating = true;
      completeLogin(data, username);
    } catch (err) {
      console.warn("Login request failed", err);
      setError(t.auth.connectionError);
    } finally {
      if (!navigating) setEnrollmentLoading(false);
    }
  };

  const handleCopyRecoveryCodes = async () => {
    if (enrollmentRecoveryCodes.length === 0) return;
    // Clear an earlier copy failure before the attempt so a retry that fails
    // again remounts the alert region and announces to screen readers (#1147).
    setError((e) => (e === t.settings.security.twoFactorCopyFailed ? "" : e));
    const ok = await copyToClipboard(enrollmentRecoveryCodes.join("\n"));
    if (ok) {
      setEnrollmentCodesCopied(true);
      later(() => setEnrollmentCodesCopied(false), 2000, "enrollmentCodesCopied");
    } else {
      setError(t.settings.security.twoFactorCopyFailed);
    }
  };

  return (
    <main id="main-content" tabIndex={-1} className="flex h-dvh bg-background">
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-md space-y-8">
          <div>
            <h1 className="text-3xl font-bold text-foreground">
              <span className="text-primary-ink">SnapOtter</span>
            </h1>
            <h2 className="text-2xl font-bold mt-4 text-foreground">{t.auth.login}</h2>
          </div>
          {notice === "idp_logout_failed" && (
            <p
              role="status"
              className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-foreground"
            >
              {t.auth.idpLogoutFailed}
            </p>
          )}
          {!showMfaEnrollment && !showMfaPrompt && errorFromRedirect && error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {showMfaEnrollment ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-primary"
                    role="img"
                    aria-hidden="true"
                  >
                    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {t.auth.mfaEnrollmentHeading}
                  </p>
                </div>
              </div>
              <p className="text-sm text-foreground">{t.settings.security.twoFactorScanQr}</p>
              {enrollmentUri && <QrCode uri={enrollmentUri} />}
              <div>
                <p className="text-xs text-muted-foreground mb-1">
                  {t.settings.security.twoFactorManualEntry}
                </p>
                <code className="block text-xs bg-muted rounded-md px-3 py-2 break-all">
                  {parseManualSecret(enrollmentUri)}
                </code>
              </div>
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t.settings.security.twoFactorRecoveryCodesHeading}
                </p>
                <p className="text-xs text-muted-foreground mt-1 mb-2">
                  {t.settings.security.twoFactorRecoveryCodesDescription}
                </p>
                <div className="grid grid-cols-2 gap-1 rounded-md border border-border p-3 font-mono text-xs">
                  {enrollmentRecoveryCodes.map((rc) => (
                    <span key={rc}>{rc}</span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleCopyRecoveryCodes}
                  className="mt-2 text-xs text-primary-ink hover:underline"
                >
                  {enrollmentCodesCopied
                    ? t.settings.security.twoFactorCodesCopied
                    : t.settings.security.twoFactorCopyRecoveryCodes}
                </button>
              </div>
              <div>
                <label
                  htmlFor="enrollment-code"
                  className="block text-sm font-medium mb-1 text-foreground"
                >
                  {t.settings.security.twoFactorEnterCode}
                </label>
                <input
                  id="enrollment-code"
                  ref={mfaInputRef}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={20}
                  autoComplete="one-time-code"
                  placeholder={t.settings.security.twoFactorCodePlaceholder}
                  value={enrollmentCode}
                  onChange={(e) =>
                    setEnrollmentCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !enrollmentLoading && enrollmentCode.length >= 6)
                      handleEnrollComplete();
                  }}
                  className="w-full px-4 py-3 rounded-lg border border-border bg-background text-foreground text-center text-2xl font-mono tracking-[0.5em] focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={handleEnrollComplete}
                disabled={enrollmentLoading || enrollmentCode.length < 6}
                className="w-full py-3 rounded-lg bg-primary/80 text-primary-foreground font-medium hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {enrollmentLoading ? t.auth.verifying : t.settings.security.twoFactorConfirmButton}
              </button>
            </div>
          ) : showMfaPrompt ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-primary"
                    role="img"
                    aria-hidden="true"
                  >
                    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">{t.auth.mfaRequired}</p>
                </div>
              </div>
              <input
                ref={mfaInputRef}
                type="text"
                // Room for a pasted code with a separator or a stray space: the
                // browser cuts to maxLength before onChange runs, so 8 would lose
                // the tail of "A3F9-C01B" (#2050). The server's limit is 20.
                maxLength={20}
                autoComplete="one-time-code"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="000000"
                value={mfaCode}
                aria-invalid={/[^0-9a-f]/.test(mfaCode) || undefined}
                // A TOTP is 6 digits; a recovery code is 8 lowercase hex characters,
                // so the keyboard can't be numeric. Separators and capitals are
                // forgiven; a character that can't be in a code stays visible so a
                // typo isn't silently dropped.
                onChange={(e) => setMfaCode(e.target.value.toLowerCase().replace(/[\s-]/g, ""))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !mfaLoading && mfaCodeReady) {
                    handleMfaComplete();
                  }
                }}
                className="w-full px-4 py-3 rounded-lg border border-border bg-background text-foreground text-center text-2xl font-mono tracking-[0.5em] focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={handleMfaComplete}
                disabled={mfaLoading || !mfaCodeReady}
                className="w-full py-3 rounded-lg bg-primary/80 text-primary-foreground font-medium hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {mfaLoading ? t.auth.verifying : t.auth.verify}
              </button>
              <p className="text-xs text-muted-foreground text-center">{t.auth.mfaRecoveryHint}</p>
              <button
                type="button"
                onClick={() => {
                  clearMfaState();
                  setErrorFromRedirect(false);
                  setError("");
                }}
                className="w-full text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                {t.common.back}
              </button>
            </div>
          ) : authLoading ? (
            <div
              role="status"
              className="flex flex-col items-center justify-center py-12 space-y-3"
            >
              <div
                className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin"
                aria-hidden="true"
              />
              <p className="text-sm text-muted-foreground">{t.common.loading}</p>
            </div>
          ) : (
            <>
              {ssoButtonsVisible && (
                <div className="space-y-3">
                  {oidcEnabled && (
                    <a
                      href={appUrl(oidcLoginUrl ?? "/api/auth/oidc/login")}
                      className="w-full py-3 px-4 rounded-lg bg-primary text-primary-foreground font-medium shadow-sm hover:bg-primary-light transition-colors flex items-center justify-center gap-2.5"
                    >
                      <KeyRound className="w-[18px] h-[18px]" aria-hidden="true" />
                      {format(t.auth.signInWith, { provider: oidcProviderName || "SSO" })}
                    </a>
                  )}
                  {samlEnabled && (
                    <a
                      href={appUrl(samlLoginUrl ?? "/api/auth/saml/login")}
                      className="w-full py-3 px-4 rounded-lg bg-primary text-primary-foreground font-medium shadow-sm hover:bg-primary-light transition-colors flex items-center justify-center gap-2.5"
                    >
                      <KeyRound className="w-[18px] h-[18px]" aria-hidden="true" />
                      {format(t.auth.signInWith, { provider: samlProviderName || "SSO" })}
                    </a>
                  )}
                  {ssoEnforced && (
                    <>
                      <div className="flex items-center gap-3 my-4">
                        <div className="flex-1 border-t border-border" />
                        <span className="text-sm text-muted-foreground">{t.auth.or}</span>
                        <div className="flex-1 border-t border-border" />
                      </div>
                      <p className="text-sm text-muted-foreground text-center">
                        {t.auth.ssoEnforcedLocalRestricted}
                      </p>
                    </>
                  )}
                </div>
              )}
              {ssoOnly && !(localRequested && breakGlassActive) && (
                <div className="space-y-3">
                  {breakGlassActive ? (
                    <button
                      type="button"
                      onClick={() => setSearchParams({ local: "1" })}
                      className="w-full text-sm text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {t.auth.breakGlassSignIn}
                    </button>
                  ) : (
                    <p className="text-sm text-muted-foreground text-center">
                      {t.auth.ssoOnlyLocalDisabled}
                    </p>
                  )}
                </div>
              )}
              {showLocalForm && (
                <form
                  onSubmit={handleSubmit}
                  className={`space-y-4${ssoEnforced ? " opacity-60" : ""}`}
                >
                  {ssoOnly && (
                    <p className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                      {t.auth.breakGlassHeading}
                    </p>
                  )}
                  {defaultCredentialsActive && !ssoEnforced && (
                    <p
                      data-testid="default-credentials-hint"
                      className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-muted-foreground"
                    >
                      {format(t.auth.defaultCredentialsHint, {
                        username: "admin",
                        password: "admin",
                      })}
                    </p>
                  )}
                  <div>
                    <label
                      htmlFor="username"
                      className="block text-sm font-medium mb-1 text-foreground"
                    >
                      {t.auth.username}
                    </label>
                    <input
                      id="username"
                      type="text"
                      name="username"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t.auth.enterUsername}
                      className="w-full px-4 py-3 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      required
                    />
                  </div>
                  <div className="grid grid-cols-[1fr_auto] items-center gap-y-1">
                    {/* The button comes after the input in the DOM so Tab goes username, password,
                      then this button. The grid keeps it on the label's row. */}
                    <label
                      htmlFor="password"
                      className="col-start-1 row-start-1 text-sm font-medium text-foreground"
                    >
                      {t.auth.password}
                    </label>
                    <input
                      id="password"
                      type="password"
                      name="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.auth.enterPassword}
                      className="col-span-2 row-start-2 w-full px-4 py-3 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowForgot((open) => !open)}
                      aria-expanded={showForgot}
                      aria-controls="forgot-password-help"
                      className="col-start-2 row-start-1 text-xs text-primary-ink hover:underline focus:outline-none focus-visible:underline"
                    >
                      {t.auth.forgotPassword}
                    </button>
                    {showForgot && (
                      <div
                        id="forgot-password-help"
                        className="col-span-2 mt-1 space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground"
                      >
                        <p>{t.auth.forgotPasswordHelp}</p>
                        <code
                          dir="ltr"
                          className="block break-all rounded bg-background px-2 py-1.5 font-mono text-foreground"
                        >
                          docker exec -it snapotter snapotter-admin reset-password{" "}
                          {username || "<username>"}
                        </code>
                        <a
                          href="https://docs.snapotter.com/guide/account-recovery#reset-a-forgotten-password"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-primary-ink underline"
                        >
                          {t.auth.forgotPasswordGuide}
                        </a>
                      </div>
                    )}
                  </div>
                  {!errorFromRedirect && error && (
                    <p role="alert" className="text-sm text-destructive">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={loading || !username || !password}
                    className="w-full py-3 rounded-lg bg-primary/80 text-primary-foreground font-medium hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? t.auth.loggingIn : t.auth.loginButton}
                  </button>
                </form>
              )}
              {ssoOnly && localRequested && (
                <button
                  type="button"
                  onClick={() => setSearchParams({})}
                  className="w-full text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t.auth.useSsoInstead}
                </button>
              )}
              {!ssoEnforced && !ssoOnly && (oidcEnabled || samlEnabled) && (
                <>
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 border-t border-border" />
                    <span className="text-sm text-muted-foreground">{t.auth.or}</span>
                    <div className="flex-1 border-t border-border" />
                  </div>
                  {oidcEnabled && (
                    <a
                      href={appUrl(oidcLoginUrl ?? "/api/auth/oidc/login")}
                      className="group w-full py-3 px-4 rounded-lg border border-border bg-card text-foreground font-medium shadow-sm hover:border-primary hover:bg-primary-subtle transition-colors flex items-center justify-center gap-2.5"
                    >
                      <KeyRound
                        className="w-[18px] h-[18px] text-muted-foreground group-hover:text-primary-ink transition-colors"
                        aria-hidden="true"
                      />
                      {format(t.auth.signInWith, { provider: oidcProviderName || "SSO" })}
                    </a>
                  )}
                  {samlEnabled && (
                    <a
                      href={appUrl(samlLoginUrl ?? "/api/auth/saml/login")}
                      className="group w-full mt-2 py-3 px-4 rounded-lg border border-border bg-card text-foreground font-medium shadow-sm hover:border-primary hover:bg-primary-subtle transition-colors flex items-center justify-center gap-2.5"
                    >
                      <KeyRound
                        className="w-[18px] h-[18px] text-muted-foreground group-hover:text-primary-ink transition-colors"
                        aria-hidden="true"
                      />
                      {format(t.auth.signInWith, { provider: samlProviderName || "SSO" })}
                    </a>
                  )}
                </>
              )}
            </>
          )}
          <div className="pt-2">
            <LanguageSelector />
          </div>
        </div>
      </div>
      <div className="hidden lg:flex flex-1 bg-primary/90 items-center justify-center p-12 text-primary-foreground rounded-s-3xl">
        <div className="max-w-lg space-y-4 text-center">
          <h2 className="text-4xl font-extrabold tracking-tight">{t.auth.heroTitle}</h2>
          <p className="text-lg text-primary-foreground">{t.auth.heroSubtitle}</p>
          <p className="text-xl font-medium h-8" data-testid="login-rotating-phrase">
            <RotatingPhrase />
          </p>
        </div>
      </div>
    </main>
  );
}
