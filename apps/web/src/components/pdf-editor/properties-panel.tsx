import type { ReactNode } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { rotatedSize } from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { usePdfDocuments } from "./pdf-documents-context";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-end text-xs text-foreground">{children}</dd>
    </div>
  );
}

function useCurrentPageSize(): { width: number; height: number } | null {
  const documents = usePdfDocuments();
  const ref = usePdfEditorStore((s) => s.doc.pages[s.currentPage]);
  if (!ref) return null;
  let width: number;
  let height: number;
  if (ref.kind === "source") {
    const view = documents.get(ref.source)?.pages[ref.index]?.view;
    if (!view) return null;
    width = view[2] - view[0];
    height = view[3] - view[1];
  } else {
    width = ref.width;
    height = ref.height;
  }
  // The page's own rotation, not the view rotation: the size as the PDF states it.
  const rotated = rotatedSize(width, height, ref.rotate);
  return { width: Math.round(rotated.width), height: Math.round(rotated.height) };
}

/**
 * The right column. With nothing selected it describes the document; object
 * properties replace this as each object type lands.
 */
export function PropertiesPanel({ className }: { className?: string }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.properties;
  const filename = usePdfEditorStore((s) => s.session?.filename ?? "");
  const pageCount = usePdfEditorStore((s) => s.doc.pages.length);
  const currentPage = usePdfEditorStore((s) => s.currentPage);
  const selection = usePdfEditorStore((s) => s.selection);
  const flags = usePdfEditorStore((s) => s.inspect.document?.flags);
  const size = useCurrentPageSize();

  const flagLabels = flags
    ? [
        flags.encrypted && labels.flagEncrypted,
        flags.tagged && labels.flagTagged,
        flags.hasForms && labels.flagForms,
        flags.hasSignatures && labels.flagSignatures,
        flags.scanned && labels.flagScanned,
      ].filter((v): v is string => Boolean(v))
    : [];

  return (
    <aside
      aria-label={labels.title}
      data-testid="pe-properties"
      className={cn("flex min-h-0 flex-col overflow-y-auto bg-card", className)}
    >
      <h2 className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {labels.title}
      </h2>
      {selection.length > 0 ? (
        <p data-testid="pe-properties-selection" className="px-3 py-2 text-sm text-foreground">
          {format(labels.selection, { count: selection.length })}
        </p>
      ) : (
        <div className="px-3 pb-3">
          <p className="py-2 text-xs text-muted-foreground">{labels.nothingSelected}</p>
          <h3 className="pt-2 pb-1 text-xs font-medium text-foreground">{labels.document}</h3>
          <dl data-testid="pe-properties-document" className="divide-y divide-border">
            <Row label={labels.fileName}>
              <span title={filename}>{filename}</span>
            </Row>
            <Row label={labels.pageCount}>{pageCount}</Row>
            <Row label={labels.currentPage}>{currentPage + 1}</Row>
            {size && (
              <Row label={labels.pageSize}>
                {format(labels.pageSizeValue, { width: size.width, height: size.height })}
              </Row>
            )}
          </dl>
          {flagLabels.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {flagLabels.map((label) => (
                <li
                  key={label}
                  className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground"
                >
                  {label}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}
