import { Droplets, Hash, PanelBottom, Stamp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import { BatesDialog } from "./bates-dialog";
import { HeaderFooterDialog } from "./header-footer-dialog";
import { type PageMarkKind, usePageMarksStore } from "./page-marks-store";
import { WatermarkDialog } from "./watermark-dialog";

/** The three page-mark dialogs; mounted once by the shell. */
export function PageMarkDialogs() {
  return (
    <>
      <HeaderFooterDialog />
      <BatesDialog />
      <WatermarkDialog />
    </>
  );
}

/**
 * Entry point for header and footer, Bates numbers and watermark. A minimal
 * menu in the top bar until the Document menu lands.
 */
export function PageMarksMenu({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.pageMarks;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const openDialog = usePageMarksStore((s) => s.openDialog);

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

  const items: Array<{ kind: PageMarkKind; label: string; icon: typeof Hash }> = [
    { kind: "headerFooter", label: labels.headerFooter, icon: PanelBottom },
    { kind: "bates", label: labels.bates, icon: Hash },
    { kind: "watermark", label: labels.watermark, icon: Droplets },
  ];

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        data-testid="pe-page-marks-menu"
        aria-label={labels.menu}
        title={labels.menu}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex shrink-0 items-center justify-center text-muted-foreground",
          compact
            ? "h-10 w-10 rounded-lg active:bg-muted"
            : "h-7 w-7 rounded transition-colors hover:bg-muted hover:text-foreground",
          open && "bg-muted text-foreground",
        )}
      >
        <Stamp size={compact ? 19 : 16} aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          data-testid="pe-page-marks-items"
          className="absolute end-0 top-full z-50 mt-1 min-w-[12rem] rounded-md border border-border bg-card py-1 shadow-lg"
        >
          {items.map(({ kind, label, icon: Icon }) => (
            <button
              key={kind}
              type="button"
              role="menuitem"
              data-testid={`pe-page-marks-${kind}`}
              onClick={() => {
                setOpen(false);
                openDialog(kind);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-sm text-foreground hover:bg-muted"
            >
              <Icon size={15} className="text-muted-foreground" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
