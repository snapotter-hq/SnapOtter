import {
  ChevronDown,
  Download,
  FolderUp,
  LoaderCircle,
  PackageCheck,
  Printer,
  Save,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { formatShortcut } from "@/hooks/use-keyboard-shortcuts";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useExportUi } from "./export-store";
import { type SaveAction, usePdfSave } from "./use-pdf-save";

function MenuItem({
  testId,
  icon,
  label,
  onClick,
}: {
  testId: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={onClick}
      className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-sm text-foreground hover:bg-muted"
    >
      <span className="text-muted-foreground" aria-hidden="true">
        {icon}
      </span>
      {label}
    </button>
  );
}

interface SaveMenuProps {
  /** Phone layout: one touch-sized button that opens the menu. */
  compact?: boolean;
}

/** Save (apply then download), save to library, download and print. */
export function SaveMenu({ compact = false }: SaveMenuProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.save;
  const { libraryEnabled } = useAuth();
  const saving = usePdfEditorStore((s) => s.saving);
  const { run, progress } = usePdfSave();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Ctrl/Cmd+S saves, even from a text field: the browser's own "save page" is never wanted here.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void runRef.current("save");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const choose = (action: SaveAction) => {
    setOpen(false);
    void run(action);
  };

  const busyLabel =
    progress?.percent != null
      ? format(labels.saving, { percent: Math.round(progress.percent) })
      : labels.savingStarted;

  const menu = open && (
    <div
      role="menu"
      data-testid="pe-save-menu"
      className="absolute end-0 top-full z-50 mt-1 min-w-[12rem] rounded-md border border-border bg-card py-1 shadow-lg"
    >
      {compact && (
        <MenuItem
          testId="pe-save-save"
          icon={<Save size={15} />}
          label={labels.save}
          onClick={() => choose("save")}
        />
      )}
      {libraryEnabled && (
        <MenuItem
          testId="pe-save-library"
          icon={<FolderUp size={15} />}
          label={labels.saveToLibrary}
          onClick={() => choose("library")}
        />
      )}
      <MenuItem
        testId="pe-save-download"
        icon={<Download size={15} />}
        label={labels.download}
        onClick={() => choose("download")}
      />
      <MenuItem
        testId="pe-save-export-options"
        icon={<PackageCheck size={15} />}
        label={t.pdfEditor.exportOptions.menu}
        onClick={() => {
          setOpen(false);
          useExportUi.getState().openDialog();
        }}
      />
      <MenuItem
        testId="pe-save-print"
        icon={<Printer size={15} />}
        label={labels.print}
        onClick={() => choose("print")}
      />
    </div>
  );

  if (compact) {
    return (
      <div ref={wrapRef} className="relative">
        <button
          type="button"
          data-testid="pe-save-menu-toggle"
          aria-label={saving ? busyLabel : labels.save}
          title={saving ? busyLabel : labels.save}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={saving}
          onClick={() => setOpen((v) => !v)}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-primary active:bg-muted disabled:opacity-60"
        >
          {saving ? (
            <LoaderCircle size={19} className="animate-spin" aria-hidden="true" />
          ) : (
            <Save size={19} aria-hidden="true" />
          )}
        </button>
        {menu}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="relative me-1 flex items-center">
      <button
        type="button"
        data-testid="pe-save"
        title={`${labels.save} (${formatShortcut("mod+s")})`}
        disabled={saving}
        onClick={() => void run("save")}
        aria-live="polite"
        className={cn(
          "flex h-7 items-center gap-1.5 rounded-s-md bg-primary ps-2.5 pe-2 text-xs font-medium text-primary-foreground",
          "hover:bg-primary/90 disabled:cursor-progress disabled:opacity-80",
        )}
      >
        {saving ? (
          <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
        ) : (
          <Save size={14} aria-hidden="true" />
        )}
        <span data-testid="pe-save-label" className="tabular-nums">
          {saving ? busyLabel : labels.save}
        </span>
      </button>
      <button
        type="button"
        data-testid="pe-save-menu-toggle"
        aria-label={labels.menu}
        title={labels.menu}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={saving}
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 w-6 items-center justify-center rounded-e-md border-s border-primary-foreground/20 bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-80"
      >
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {menu}
    </div>
  );
}
