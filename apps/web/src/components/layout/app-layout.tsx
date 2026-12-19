import { useEffect, useRef, useState } from "react";
import { OPEN_HELP_EVENT } from "@/hooks/use-keyboard-shortcuts";
import { useMobile } from "@/hooks/use-mobile";
import { trackFeedbackPromptDismissed, trackFeedbackPromptShown } from "@/lib/feedback";
import { cn } from "@/lib/utils";
import { useConnectionStore } from "@/stores/connection-store";
import { useSettingsStore } from "@/stores/settings-store";
import { FeedbackDialog } from "../feedback/feedback-dialog";
import { HelpDialog } from "../help/help-dialog";
import { SettingsDialog } from "../settings/settings-dialog";
import { AiInstallIndicator } from "./ai-install-indicator";
import { MobileBottomNav } from "./mobile-bottom-nav";
import { SignInDialog } from "./sign-in-dialog";
import { TopNav } from "./top-nav.js";
import { UpdateNotice } from "./update-notice";

interface AppLayoutProps {
  children?: React.ReactNode;
  breadcrumb?: { modality?: string; modalityTab?: string; toolName?: string };
  navVariant?: "light" | "dark";
}

export function AppLayout({ children, breadcrumb, navVariant }: AppLayoutProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // Distinguishes an abandoned feedback dialog (dismissed) from one that was
  // submitted, so the dismissed event does not fire after a real submission.
  const feedbackSubmittedRef = useRef(false);
  const isMobile = useMobile();
  const connectionStatus = useConnectionStore((s) => s.status);
  const bannerVisible = connectionStatus !== "connected";

  // Load global settings (disabled tools, experimental flag, default theme) on
  // every authenticated page, not just the home grid. Without this, navigating
  // directly to a tool URL leaves disabledTools empty, so an admin-disabled tool
  // renders normally instead of showing the disabled message. fetch() is a
  // no-op once loaded, so this is cheap on subsequent navigations.
  const fetchSettings = useSettingsStore((s) => s.fetch);
  const loadHideSponsor = useSettingsStore((s) => s.loadHideSponsor);
  useEffect(() => {
    fetchSettings();
    void loadHideSponsor();
  }, [fetchSettings, loadHideSponsor]);

  // The global "?" shortcut asks for the Help dialog. Claiming the event tells
  // the shortcut handler the key was used, so it stops there.
  useEffect(() => {
    const openHelp = (e: Event) => {
      e.preventDefault();
      setHelpOpen(true);
    };
    window.addEventListener(OPEN_HELP_EVENT, openHelp);
    return () => window.removeEventListener(OPEN_HELP_EVENT, openHelp);
  }, []);

  return (
    // h-dvh (dynamic viewport height), not h-screen/100vh: on mobile browsers
    // 100vh is the *tall* viewport (URL bar retracted), so with overflow-hidden
    // the fixed bottom nav and the in-flow "Process" peek bar render below the
    // visible area and can't be scrolled to after a file is uploaded. dvh tracks
    // the actual visible viewport, keeping the bottom controls reachable.
    <div
      className={cn(
        "flex flex-col h-dvh bg-background text-foreground overflow-hidden",
        bannerVisible && "pt-9",
      )}
    >
      {/* Top navigation bar */}
      <TopNav
        variant={navVariant}
        breadcrumb={breadcrumb}
        onHelpClick={() => setHelpOpen(true)}
        onFeedbackClick={() => {
          feedbackSubmittedRef.current = false;
          trackFeedbackPromptShown("global");
          setFeedbackOpen(true);
        }}
        onSettingsClick={() => setSettingsOpen(true)}
      />

      <UpdateNotice />

      {/* Main content area */}
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 overflow-y-auto"
        // The fixed bottom nav grows by the home-indicator inset on iOS
        // (its own paddingBottom is max(0.5rem, safe-area-inset-bottom)), so
        // a fixed 5rem reservation leaves the last row underneath it on
        // notched devices (#736).
        style={
          isMobile
            ? { paddingBottom: "calc(4.5rem + max(0.5rem, env(safe-area-inset-bottom)))" }
            : undefined
        }
      >
        {children}
      </main>

      {/* Mobile bottom nav */}
      {isMobile && <MobileBottomNav onSettingsClick={() => setSettingsOpen(true)} />}

      {/* In-place sign-in for optional-auth instances (#132) */}
      <SignInDialog />

      {/* Settings dialog */}
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {/* Help dialog */}
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />

      {/* Feedback dialog */}
      <FeedbackDialog
        open={feedbackOpen}
        source="global"
        onSubmitted={() => {
          feedbackSubmittedRef.current = true;
        }}
        onClose={() => {
          if (!feedbackSubmittedRef.current) trackFeedbackPromptDismissed("global", "close");
          setFeedbackOpen(false);
        }}
      />

      {/* Global AI install progress */}
      <AiInstallIndicator />
    </div>
  );
}
