import {
  FilePen,
  FolderOpen,
  LayoutGrid,
  LogIn,
  Settings as SettingsIcon,
  Workflow,
} from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useSignInDialogStore } from "@/stores/sign-in-dialog-store";

interface MobileBottomNavProps {
  onSettingsClick?: () => void;
}

export function MobileBottomNav({ onSettingsClick }: MobileBottomNavProps) {
  const { t } = useTranslation();
  const { authOptional, isAnonymous, hasPermission, libraryEnabled } = useAuth();
  const openSignIn = useSignInDialogStore((s) => s.openDialog);
  // Settings follows the settings:read permission, not the auth flag (#778).
  const showSettings = onSettingsClick !== undefined && hasPermission("settings:read");
  // Optional auth keeps the app usable without a session, so the way back to
  // an account has to be reachable on mobile too (#132).
  const showSignIn = authOptional && isAnonymous;

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-30 bg-background/95 backdrop-blur-sm border-t border-border flex items-center justify-around px-2 py-2"
      style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
    >
      {/* The image editor is desktop-only and shows a fallback notice on mobile (#6309). The PDF editor has its own mobile layout. */}
      <MobileNavItem icon={LayoutGrid} label={t.appLayout.mobileNavTools} href="/" />
      <MobileNavItem icon={Workflow} label={t.appLayout.mobileNavAutomate} href="/automate" />
      <MobileNavItem icon={FilePen} label={t.appLayout.mobileNavPdfEditor} href="/pdf-editor" />
      {libraryEnabled && (
        <MobileNavItem icon={FolderOpen} label={t.appLayout.mobileNavFiles} href="/files" />
      )}
      {showSignIn && (
        <button
          type="button"
          onClick={openSignIn}
          data-testid="open-sign-in"
          className="flex flex-col items-center gap-0.5 px-3 py-2 text-muted-foreground"
        >
          <LogIn className="h-6 w-6" />
          <span className="text-[10px]">{t.auth.login}</span>
        </button>
      )}
      {showSettings && (
        <button
          type="button"
          onClick={onSettingsClick}
          data-testid="open-settings"
          className="flex flex-col items-center gap-0.5 px-3 py-2 text-muted-foreground"
        >
          <SettingsIcon className="h-6 w-6" />
          <span className="text-[10px]">{t.appLayout.mobileNavSettings}</span>
        </button>
      )}
    </nav>
  );
}

function MobileNavItem({
  icon: Icon,
  label,
  href,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  href: string;
}) {
  return (
    <Link
      to={href}
      className="flex flex-col items-center gap-0.5 px-3 py-2 text-muted-foreground hover:text-foreground transition-colors"
    >
      <Icon className="h-6 w-6" />
      <span className="text-[10px]">{label}</span>
    </Link>
  );
}
