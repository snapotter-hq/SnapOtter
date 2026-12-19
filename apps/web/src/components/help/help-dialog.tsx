import { APP_VERSION } from "@snapotter/shared";
import { BookOpen, ExternalLink, Github, Keyboard, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { formatShortcut, HELP_SHORTCUT } from "@/hooks/use-keyboard-shortcuts";
import { appUrl } from "@/lib/app-url";
import { format } from "@/lib/format.js";

interface HelpDialogProps {
  open: boolean;
  onClose: () => void;
}

// Labels index into t.help.keyboardShortcuts rather than carrying English text,
// which is what the rest of the app does. The translations for these already
// existed in all 21 locales and simply were not being read.
const SHORTCUTS = [
  { keys: "mod+k", labelKey: "focusSearchBar" },
  { keys: "a-z", labelKey: "typeToSearch" },
  { keys: "mod+/", labelKey: "goToTools" },
  { keys: "mod+enter", labelKey: "processFile" },
  { keys: "mod+s", labelKey: "downloadResult" },
  { keys: "mod+shift+d", labelKey: "toggleTheme" },
  { keys: HELP_SHORTCUT, labelKey: "showShortcuts" },
  { keys: "mod+alt+1", labelKey: "goToResize" },
  { keys: "mod+alt+2", labelKey: "goToCrop" },
  { keys: "mod+alt+3", labelKey: "goToCompress" },
  { keys: "mod+alt+4", labelKey: "goToConvert" },
  { keys: "mod+alt+5", labelKey: "goToRemoveBackground" },
  { keys: "mod+alt+6", labelKey: "goToWatermarkText" },
  { keys: "mod+alt+7", labelKey: "goToStripMetadata" },
  { keys: "mod+alt+8", labelKey: "goToImageInfo" },
] as const;

export function HelpDialog({ open, onClose }: HelpDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
        onClick={onClose}
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-dialog-title"
        className="relative bg-background border border-border rounded-xl shadow-2xl w-full max-w-lg max-h-[85dvh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
          <h2 id="help-dialog-title" className="text-lg font-semibold text-foreground">
            {t.help.heading}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
            aria-label={t.a11y.closeHelp}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Getting started */}
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-foreground">
              <BookOpen className="h-4 w-4" />
              <h3 className="text-sm font-semibold">{t.help.gettingStarted.heading}</h3>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {t.help.gettingStarted.description}
            </p>
          </section>

          {/* Keyboard shortcuts */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-foreground">
              <Keyboard className="h-4 w-4" />
              <h3 className="text-sm font-semibold">{t.help.keyboardShortcuts.heading}</h3>
            </div>
            <div className="rounded-lg border border-border overflow-hidden">
              {SHORTCUTS.map((s, i) => (
                <div
                  key={s.keys}
                  className={`flex items-center justify-between px-3 py-2 text-sm ${
                    i !== SHORTCUTS.length - 1 ? "border-b border-border" : ""
                  }`}
                >
                  <span className="text-muted-foreground">
                    {t.help.keyboardShortcuts[s.labelKey]}
                  </span>
                  <Kbd keys={s.keys} />
                </div>
              ))}
            </div>
          </section>

          {/* Links */}
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-foreground">
              <Github className="h-4 w-4" />
              <h3 className="text-sm font-semibold">{t.help.resources.heading}</h3>
            </div>
            <div className="flex flex-col gap-1.5">
              <a
                href="https://github.com/snapotter-hq/snapotter"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-sm text-primary-ink hover:underline"
              >
                {t.help.resources.githubLink}
                <ExternalLink className="h-3 w-3" />
              </a>
              <a
                href="https://github.com/snapotter-hq/snapotter/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-sm text-primary-ink hover:underline"
              >
                {t.help.resources.reportIssueLink}
                <ExternalLink className="h-3 w-3" />
              </a>
              <a
                href="https://docs.snapotter.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-sm text-primary-ink hover:underline"
              >
                {t.help.resources.docsLink}
                <ExternalLink className="h-3 w-3" />
              </a>
              <a
                href={appUrl("/api/docs")}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-sm text-primary-ink hover:underline"
              >
                {t.help.resources.apiRefLink}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </section>

          {/* Version */}
          <div className="text-xs text-muted-foreground pt-2 border-t border-border">
            {format(t.help.versionLabel, { version: APP_VERSION })}
          </div>
        </div>
      </div>
    </div>
  );
}

function Kbd({ keys }: { keys: string }) {
  return (
    <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border text-xs font-mono text-muted-foreground">
      {formatShortcut(keys)}
    </kbd>
  );
}
