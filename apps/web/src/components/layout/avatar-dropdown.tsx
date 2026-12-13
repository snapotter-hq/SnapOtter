import { ExternalLink, LogIn, LogOut, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { refreshAuth, useAuth } from "@/hooks/use-auth";
import { appUrl } from "@/lib/app-url";
import { logout } from "@/lib/logout";
import { cn } from "@/lib/utils";
import { useSignInDialogStore } from "@/stores/sign-in-dialog-store";

interface AvatarDropdownProps {
  onSettingsClick: () => void;
  variant?: "light" | "dark";
}

function readStoredUsername(): string {
  try {
    return localStorage.getItem("snapotter-username") || "";
  } catch {
    return "";
  }
}

export function AvatarDropdown({ onSettingsClick, variant = "light" }: AvatarDropdownProps) {
  const { t } = useTranslation();
  const {
    authEnabled,
    authOptional,
    isAnonymous,
    loading,
    username: sessionUsername,
    hasPermission,
  } = useAuth();
  const openSignIn = useSignInDialogStore((s) => s.openDialog);
  const [open, setOpen] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // The session is the source of truth: OIDC/SAML logins never run the login
  // form, so the localStorage copy it writes doesn't exist for them (#862).
  // localStorage only bridges the gap until the session fetch resolves, and
  // the "admin" terminal fallback (no-auth mode has no session to name) must
  // wait for that fetch; flashing it mid-load is #862's symptom again.
  const username =
    sessionUsername ||
    (authOptional && isAnonymous && !loading ? "anonymous" : "") ||
    readStoredUsername() ||
    (loading ? "" : "admin");
  const initial = username.charAt(0).toUpperCase();

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  // A reopened menu shouldn't greet the user with the last attempt's error.
  useEffect(() => {
    if (!open) setLogoutFailed(false);
  }, [open]);

  const handleLogout = async () => {
    setLogoutFailed(false);
    const destination = await logout();
    if (destination === null) {
      setLogoutFailed(true);
      return;
    }
    // Optional auth: the local logout lands back on the anonymous session in
    // place, so the page keeps its work. An IdP logout URL still navigates.
    if (authOptional && destination === appUrl("/login")) {
      setOpen(false);
      refreshAuth();
      return;
    }
    window.location.href = destination;
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-7 h-7 rounded-full bg-primary text-[#1a1814] flex items-center justify-center text-xs font-semibold hover:opacity-90 transition-opacity"
        aria-label={username}
        data-testid="user-menu"
      >
        {initial}
      </button>
      {open && (
        <div
          className={cn(
            "absolute top-full mt-1 end-0 w-56 rounded-lg border shadow-lg z-50",
            variant === "dark"
              ? "bg-[#2a2a2a] border-[#444] text-[#e0e0e0]"
              : "bg-card border-border text-foreground",
          )}
        >
          {/* User info */}
          <div
            className={cn(
              "px-3 py-2.5 text-sm font-medium truncate",
              variant === "dark" ? "text-[#e0e0e0]" : "text-foreground",
            )}
          >
            {username}
          </div>

          <div className={cn("border-t", variant === "dark" ? "border-[#444]" : "border-border")} />

          {/* Settings */}
          {hasPermission("settings:read") && (
            <button
              type="button"
              data-testid="open-settings"
              onClick={() => {
                setOpen(false);
                onSettingsClick();
              }}
              className={cn(
                "w-full text-start px-3 py-2 text-sm flex items-center gap-2 transition-colors",
                variant === "dark"
                  ? "hover:bg-[#333] text-[#e0e0e0]"
                  : "hover:bg-muted text-foreground",
              )}
            >
              <Settings className="h-4 w-4" />
              {t.common.settings}
            </button>
          )}

          {/* Docs */}
          <a
            href="https://docs.snapotter.com"
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "w-full text-start px-3 py-2 text-sm flex items-center gap-2 transition-colors",
              variant === "dark"
                ? "hover:bg-[#333] text-[#e0e0e0]"
                : "hover:bg-muted text-foreground",
            )}
          >
            <ExternalLink className="h-4 w-4" />
            {t.settings.about.docsLink}
          </a>

          {/* API Reference */}
          <a
            href={appUrl("/api/docs")}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "w-full text-start px-3 py-2 text-sm flex items-center gap-2 transition-colors",
              variant === "dark"
                ? "hover:bg-[#333] text-[#e0e0e0]"
                : "hover:bg-muted text-foreground",
            )}
          >
            <ExternalLink className="h-4 w-4" />
            {t.settings.about.apiRefLink}
          </a>

          {(authOptional && isAnonymous) || authEnabled ? (
            <>
              <div
                className={cn("border-t", variant === "dark" ? "border-[#444]" : "border-border")}
              />
              {authOptional && isAnonymous ? (
                <button
                  type="button"
                  data-testid="open-sign-in"
                  onClick={() => {
                    setOpen(false);
                    openSignIn();
                  }}
                  className={cn(
                    "w-full text-start px-3 py-2 text-sm flex items-center gap-2 transition-colors",
                    variant === "dark"
                      ? "hover:bg-[#333] text-[#e0e0e0]"
                      : "hover:bg-muted text-foreground",
                  )}
                >
                  <LogIn className="h-4 w-4" />
                  {t.auth.login}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className={cn(
                      "w-full text-start px-3 py-2 text-sm flex items-center gap-2 transition-colors",
                      variant === "dark"
                        ? "hover:bg-[#333] text-[#e0e0e0]"
                        : "hover:bg-muted text-foreground",
                    )}
                  >
                    <LogOut className="h-4 w-4" />
                    {t.auth.logout}
                  </button>
                  {logoutFailed && (
                    <p role="alert" className="px-3 pb-2 text-xs text-destructive">
                      {t.auth.logoutFailed}
                    </p>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
