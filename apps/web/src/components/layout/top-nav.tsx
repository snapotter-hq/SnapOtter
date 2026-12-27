import { ANALYTICS_EVENTS } from "@snapotter/shared";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Globe,
  Heart,
  HelpCircle,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Moon,
  Search,
  Sun,
  Workflow,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useMobile } from "@/hooks/use-mobile";
import { useTheme } from "@/hooks/use-theme";
import { withAnalytics } from "@/lib/lazy-analytics";
import { cn } from "@/lib/utils";
import { useCommandPaletteStore } from "@/stores/command-palette-store";
import { useSettingsStore } from "@/stores/settings-store";
import { ImageEditIcon } from "../common/image-edit-icon";
import { OtterLogo } from "../common/otter-logo";
import { AvatarDropdown } from "./avatar-dropdown.js";
import { JobsTray } from "./jobs-tray.js";

interface TopNavProps {
  variant?: "light" | "dark";
  breadcrumb?: { modality?: string; modalityTab?: string; toolName?: string };
  onHelpClick: () => void;
  onFeedbackClick?: () => void;
  onSettingsClick: () => void;
}

interface NavLinkItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

function useNavLinks(): NavLinkItem[] {
  const { t } = useTranslation();
  const { libraryEnabled, jobHistoryEnabled } = useAuth();
  return [
    { label: t.sidebar.tools, href: "/", icon: LayoutGrid },
    { label: t.sidebar.automate, href: "/automate", icon: Workflow },
    { label: t.sidebar.editor, href: "/editor", icon: ImageEditIcon, badge: t.sidebar.editorBadge },
    // Job history is withheld on a restricted no-login instance (#6115).
    ...(jobHistoryEnabled !== false
      ? [{ label: t.sidebar.jobs, href: "/jobs", icon: ListChecks }]
      : []),
    // A restricted no-login instance has no shared file library (#778).
    ...(libraryEnabled ? [{ label: t.sidebar.files, href: "/files", icon: FolderOpen }] : []),
  ];
}

function isLinkActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname.startsWith(href);
}

export function TopNav({
  variant = "light",
  breadcrumb,
  onHelpClick,
  onFeedbackClick,
  onSettingsClick,
}: TopNavProps) {
  const location = useLocation();
  const isMobile = useMobile();
  const { t } = useTranslation();
  const navLinks = useNavLinks();
  const openPalette = useCommandPaletteStore((s) => s.openPalette);
  const hideSponsor = useSettingsStore((s) => s.hideSponsor);

  const isDark = variant === "dark";

  // Mobile layout
  if (isMobile) {
    return (
      <header
        className={cn(
          "flex items-center h-12 px-4 border-b shrink-0",
          isDark ? "bg-[#222] border-[#333]" : "bg-background border-border",
        )}
      >
        {breadcrumb ? (
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <Link
              to="/"
              aria-label={t.common.goHome}
              className={cn(
                // Negative margin keeps the 40px touch target from shifting layout.
                "shrink-0 p-2.5 -m-2.5",
                isDark
                  ? "text-[#aaa] hover:text-[#e0e0e0]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ChevronLeft className="h-5 w-5" />
            </Link>
            <span className={cn("text-sm truncate", isDark ? "text-[#e0e0e0]" : "text-foreground")}>
              {breadcrumb.modality && (
                <span className={isDark ? "text-[#aaa]" : "text-muted-foreground"}>
                  {breadcrumb.modalityTab ? (
                    <Link to={`/?section=${breadcrumb.modalityTab}`} className="hover:underline">
                      {breadcrumb.modality}
                    </Link>
                  ) : (
                    breadcrumb.modality
                  )}
                  {" / "}
                </span>
              )}
              <span className="font-medium">{breadcrumb.toolName}</span>
            </span>
          </div>
        ) : (
          <Link to="/" className="shrink-0 p-1.5 -m-1.5" aria-label={t.a11y.homeLink}>
            <OtterLogo className="h-7 w-7" />
          </Link>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={openPalette}
          className={cn(
            "p-2.5 rounded-md transition-colors",
            isDark
              ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
              : "text-muted-foreground hover:text-foreground hover:bg-muted",
          )}
          aria-label={t.commandPalette.placeholder}
          data-testid="top-nav-search"
        >
          <Search className="h-5 w-5" />
        </button>

        <JobsTray isDark={isDark} />

        {onFeedbackClick && (
          <button
            type="button"
            onClick={onFeedbackClick}
            className={cn(
              "p-2.5 rounded-md transition-colors",
              isDark
                ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
                : "text-muted-foreground hover:text-foreground hover:bg-muted",
            )}
            aria-label={t.feedback.navLabel}
          >
            <MessageSquare className="h-5 w-5" />
          </button>
        )}

        {!hideSponsor && <SponsorButton isDark={isDark} compact />}

        <button
          type="button"
          onClick={onHelpClick}
          className={cn(
            "p-2.5 rounded-md transition-colors",
            isDark
              ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
              : "text-muted-foreground hover:text-foreground hover:bg-muted",
          )}
          aria-label={t.sidebar.help}
        >
          <HelpCircle className="h-5 w-5" />
        </button>
      </header>
    );
  }

  // Desktop layout
  return (
    <header
      className={cn(
        "flex items-center h-12 px-4 border-b shrink-0",
        isDark ? "bg-[#222] border-[#333]" : "bg-background border-border",
      )}
    >
      {/* Left: Logo */}
      <Link to="/" className="shrink-0 me-4" aria-label={t.a11y.homeLink}>
        <OtterLogo className="h-7 w-7" />
      </Link>

      {/* Center-left: Breadcrumb or nav links */}
      {breadcrumb ? (
        <nav className="flex items-center gap-1 text-sm min-w-0" aria-label={t.a11y.navigationMenu}>
          <Link
            to="/"
            className={cn(
              "hover:underline shrink-0",
              isDark
                ? "text-[#aaa] hover:text-[#e0e0e0]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.sidebar.tools}
          </Link>
          {breadcrumb.modality && (
            <>
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  isDark ? "text-[#8a8a8a]" : "text-muted-foreground",
                )}
              />
              {breadcrumb.modalityTab ? (
                <Link
                  to={`/?section=${breadcrumb.modalityTab}`}
                  className={cn(
                    "shrink-0 hover:underline",
                    isDark
                      ? "text-[#aaa] hover:text-[#e0e0e0]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {breadcrumb.modality}
                </Link>
              ) : (
                <span className={cn("shrink-0", isDark ? "text-[#aaa]" : "text-muted-foreground")}>
                  {breadcrumb.modality}
                </span>
              )}
            </>
          )}
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              isDark ? "text-[#8a8a8a]" : "text-muted-foreground",
            )}
          />
          <span
            className={cn("font-medium truncate", isDark ? "text-[#e0e0e0]" : "text-foreground")}
          >
            {breadcrumb.toolName}
          </span>
        </nav>
      ) : (
        <nav className="flex items-center gap-1" aria-label={t.a11y.navigationMenu}>
          {navLinks.map((link) => {
            const active = isLinkActive(location.pathname, link.href);
            return (
              <Link
                key={link.href}
                to={link.href}
                className={cn(
                  "px-3 py-1.5 rounded-md text-sm font-medium transition-colors",
                  active
                    ? isDark
                      ? "bg-[#333] text-[#e0e0e0]"
                      : "bg-muted text-foreground"
                    : isDark
                      ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted",
                )}
              >
                {link.label}
                {link.badge && (
                  <span className="ms-1.5 rounded px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide bg-primary/15 text-primary-ink-strong align-middle">
                    {link.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      )}

      {/* Spacer */}
      <div className="flex-1" />

      {/* Right: search + theme + language + help + avatar */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={openPalette}
          className={cn(
            "p-1.5 pointer-coarse:p-3 rounded-md transition-colors",
            isDark
              ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
              : "text-muted-foreground hover:text-foreground hover:bg-muted",
          )}
          aria-label={t.commandPalette.placeholder}
          data-testid="top-nav-search"
        >
          <Search className="h-4 w-4" />
        </button>

        {!isMobile && <ThemeToggle isDark={isDark} />}
        {!isMobile && <LanguageSelector isDark={isDark} />}

        <JobsTray isDark={isDark} />

        {onFeedbackClick && (
          <button
            type="button"
            onClick={onFeedbackClick}
            className={cn(
              // pointer-coarse: tablets render this desktop branch but tap it.
              "flex items-center gap-1.5 px-2.5 py-1.5 pointer-coarse:py-3 rounded-md text-sm font-medium transition-colors",
              isDark
                ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
                : "text-muted-foreground hover:text-foreground hover:bg-muted",
            )}
            aria-label={t.feedback.navLabel}
          >
            <MessageSquare className="h-4 w-4" />
            {t.feedback.navButtonLabel}
          </button>
        )}

        <button
          type="button"
          onClick={onHelpClick}
          className={cn(
            "p-1.5 pointer-coarse:p-3 rounded-md transition-colors",
            isDark
              ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
              : "text-muted-foreground hover:text-foreground hover:bg-muted",
          )}
          aria-label={t.sidebar.help}
        >
          <HelpCircle className="h-4 w-4" />
        </button>

        {!hideSponsor && <SponsorButton isDark={isDark} />}

        {!isMobile && <AvatarDropdown onSettingsClick={onSettingsClick} variant={variant} />}
      </div>
    </header>
  );
}

const SPONSOR_URL = "https://github.com/sponsors/snapotter-hq";

function SponsorButton({ isDark, compact = false }: { isDark: boolean; compact?: boolean }) {
  const { t } = useTranslation();

  const handleClick = () => {
    withAnalytics(({ track }) => {
      track(ANALYTICS_EVENTS.SPONSOR_CLICKED);
    });
  };

  if (compact) {
    return (
      <a
        href={SPONSOR_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleClick}
        aria-label={t.a11y.sponsorLink}
        title={t.a11y.sponsorLink}
        className={cn(
          "p-2.5 rounded-md transition-colors",
          isDark ? "text-pink-300 hover:bg-[#333]" : "text-pink-700 hover:bg-pink-50",
        )}
      >
        <Heart className="h-5 w-5 fill-current" />
      </a>
    );
  }

  return (
    <a
      href={SPONSOR_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      title={t.sidebar.sponsor}
      className={cn(
        "ms-1 me-2 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 xl:px-3 py-1.5 pointer-coarse:py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-700 dark:focus-visible:ring-pink-300 focus-visible:ring-offset-1",
        isDark
          ? "border-pink-800 bg-pink-950/30 text-pink-300 hover:bg-pink-950/50"
          : "border-pink-200 bg-pink-50 text-pink-700 hover:bg-pink-100",
      )}
    >
      <Heart className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      {/* Below xl the full nav leaves no room for the label in every language (#6742). */}
      <span className="sr-only xl:not-sr-only">{t.sidebar.sponsor}</span>
    </a>
  );
}

function ThemeToggle({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation();
  const { resolvedTheme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={cn(
        "p-1.5 rounded-md transition-colors",
        isDark
          ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
          : "text-muted-foreground hover:text-foreground hover:bg-muted",
      )}
      title={t.appLayout.topNav.toggleTheme}
      aria-label={t.appLayout.topNav.toggleTheme}
    >
      {resolvedTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function LanguageSelector({ isDark }: { isDark: boolean }) {
  const { t, locale, setLocale, supportedLocales } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("pointerdown", handleClickOutside);
    return () => document.removeEventListener("pointerdown", handleClickOutside);
  }, [open]);

  const current =
    supportedLocales.find((l) => l.code === locale) ??
    supportedLocales.find((l) => l.code === "en");

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex items-center gap-1 px-2 py-1.5 rounded-md text-xs transition-colors",
          isDark
            ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
            : "text-muted-foreground hover:text-foreground hover:bg-muted",
        )}
        title={t.a11y.language}
        data-testid="language-selector"
      >
        <Globe className="h-3.5 w-3.5" />
        {current?.nativeName}
      </button>
      {open && (
        <div
          className={cn(
            "absolute top-full mt-1 end-0 w-48 max-h-72 overflow-y-auto rounded-lg border shadow-lg z-50",
            isDark ? "bg-[#2a2a2a] border-[#444]" : "bg-card border-border",
          )}
        >
          {supportedLocales.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => {
                setLocale(l.code);
                setOpen(false);
              }}
              className={cn(
                "w-full text-start px-3 py-1.5 text-sm transition-colors flex items-center justify-between",
                isDark ? "hover:bg-[#333] text-[#e0e0e0]" : "hover:bg-muted text-foreground",
              )}
            >
              <span className={l.code === locale ? "font-medium" : ""}>{l.nativeName}</span>
              {l.code === locale && (
                <svg
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-primary"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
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
