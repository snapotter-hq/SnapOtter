import { PanelBottom } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import type { HeaderFooterSpec } from "@/lib/pdf-editor/page-marks";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  DEFAULT_MARK_FONT,
  PageMarkDialog,
  PageRangeFields,
  type RangeState,
  rangeOf,
  rangeStateOf,
  TextStyleFields,
  useOutputPageCount,
} from "./page-mark-dialog";
import { usePageMarksStore } from "./page-marks-store";
import { Section } from "./properties/controls";

const TOKENS = ["{page}", "{pages}", "{date}", "{title}"] as const;
const CELLS = ["left", "center", "right"] as const;
type Band = "header" | "footer";

function initialSpec(): HeaderFooterSpec {
  return (
    usePdfEditorStore.getState().doc.document.headerFooter ?? {
      header: { left: "", center: "", right: "" },
      footer: { left: "", center: "", right: "{page} / {pages}" },
      font: DEFAULT_MARK_FONT,
      size: 10,
      color: "#000000",
      margin: 24,
      pages: "all",
      skipFirst: false,
    }
  );
}

function HeaderFooterBody({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.pageMarks;
  const total = useOutputPageCount();
  const existing = usePdfEditorStore((s) => s.doc.document.headerFooter);
  const [spec, setSpec] = useState<HeaderFooterSpec>(initialSpec);
  const [range, setRange] = useState<RangeState>(() => rangeStateOf(spec.pages, total));
  const focused = useRef<{ band: Band; cell: (typeof CELLS)[number] } | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const pages = rangeOf(range, total);
  const draft: HeaderFooterSpec | null = pages ? { ...spec, pages } : null;

  useEffect(() => {
    usePageMarksStore.getState().setDraft("headerFooter", draft);
  });
  useEffect(() => () => usePageMarksStore.getState().setDraft("headerFooter", null), []);

  const setCell = useCallback((band: Band, cell: (typeof CELLS)[number], value: string) => {
    setSpec((s) => ({ ...s, [band]: { ...s[band], [cell]: value } }));
  }, []);

  const insertToken = (token: string) => {
    const target = focused.current ?? { band: "footer" as Band, cell: "center" as const };
    const input = inputs.current.get(`${target.band}-${target.cell}`);
    const current = spec[target.band][target.cell];
    const at = input?.selectionStart ?? current.length;
    const end = input?.selectionEnd ?? at;
    setCell(target.band, target.cell, current.slice(0, at) + token + current.slice(end));
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(at + token.length, at + token.length);
    });
  };

  const empty = [...CELLS].every(
    (cell) => spec.header[cell].trim() === "" && spec.footer[cell].trim() === "",
  );
  const apply = () => {
    if (!draft) return;
    usePdfEditorStore.getState().updateDocumentOps({ headerFooter: draft });
    onClose();
  };
  const remove = () => {
    usePdfEditorStore.getState().updateDocumentOps({ headerFooter: null });
    onClose();
  };
  const tokenLabels: Record<(typeof TOKENS)[number], string> = {
    "{page}": labels.tokenPage,
    "{pages}": labels.tokenPages,
    "{date}": labels.tokenDate,
    "{title}": labels.tokenTitle,
  };
  const cellLabels = { left: labels.left, center: labels.center, right: labels.right };

  return (
    <PageMarkDialog
      testId="pe-hf-dialog"
      title={labels.headerFooter}
      icon={PanelBottom}
      applyDisabled={!draft || empty}
      onApply={apply}
      onRemove={existing ? remove : undefined}
      removeLabel={labels.removeHeaderFooter}
      onClose={onClose}
    >
      {(["header", "footer"] as const).map((band) => (
        <Section key={band} title={band === "header" ? labels.header : labels.footer}>
          {CELLS.map((cell) => (
            <label key={cell} className="flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0 text-xs text-muted-foreground">
                {cellLabels[cell]}
              </span>
              <input
                type="text"
                ref={(node) => {
                  if (node) inputs.current.set(`${band}-${cell}`, node);
                }}
                data-testid={`pe-hf-${band}-${cell}`}
                value={spec[band][cell]}
                maxLength={500}
                onFocus={() => {
                  focused.current = { band, cell };
                }}
                onChange={(event) => setCell(band, cell, event.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm text-foreground"
              />
            </label>
          ))}
        </Section>
      ))}
      <Section title={labels.insertToken}>
        <div className="flex flex-wrap gap-1.5">
          {TOKENS.map((token) => (
            <button
              key={token}
              type="button"
              data-testid={`pe-hf-token-${token.slice(1, -1)}`}
              title={tokenLabels[token]}
              onClick={() => insertToken(token)}
              className="rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-muted"
            >
              {tokenLabels[token]}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{labels.tokenHint}</p>
      </Section>
      <TextStyleFields
        idPrefix="pe-hf"
        value={spec}
        onChange={(patch) => setSpec((s) => ({ ...s, ...patch }))}
      />
      <NumberSlider
        id="pe-hf-margin"
        label={labels.margin}
        value={spec.margin}
        min={0}
        max={200}
        unit="pt"
        onChange={(margin) => setSpec((s) => ({ ...s, margin }))}
      />
      <PageRangeFields idPrefix="pe-hf-range" state={range} onChange={setRange} total={total} />
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          data-testid="pe-hf-skip-first"
          checked={spec.skipFirst}
          onChange={(event) => setSpec((s) => ({ ...s, skipFirst: event.target.checked }))}
        />
        {labels.skipFirst}
      </label>
      <p className="text-xs text-muted-foreground">{labels.previewNote}</p>
    </PageMarkDialog>
  );
}

export function HeaderFooterDialog() {
  const open = usePageMarksStore((s) => s.open === "headerFooter");
  const close = usePageMarksStore((s) => s.closeDialog);
  return open ? <HeaderFooterBody onClose={close} /> : null;
}
