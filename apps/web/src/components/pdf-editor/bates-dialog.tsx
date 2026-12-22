import { Hash } from "lucide-react";
import { useEffect, useState } from "react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { type BatesSpec, batesLabel } from "@/lib/pdf-editor/page-marks";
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

const POSITIONS: BatesSpec["position"][] = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

function initialSpec(): BatesSpec {
  return (
    usePdfEditorStore.getState().doc.document.bates ?? {
      prefix: "",
      suffix: "",
      start: 1,
      digits: 6,
      position: "bottom-right",
      font: DEFAULT_MARK_FONT,
      size: 10,
      color: "#000000",
      margin: 24,
      pages: "all",
    }
  );
}

function BatesBody({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.pageMarks;
  const total = useOutputPageCount();
  const existing = usePdfEditorStore((s) => s.doc.document.bates);
  const [spec, setSpec] = useState<BatesSpec>(initialSpec);
  const [range, setRange] = useState<RangeState>(() => rangeStateOf(spec.pages, total));
  const pages = rangeOf(range, total);
  const draft: BatesSpec | null = pages ? { ...spec, pages } : null;

  useEffect(() => {
    usePageMarksStore.getState().setDraft("bates", draft);
  });
  useEffect(() => () => usePageMarksStore.getState().setDraft("bates", null), []);

  const apply = () => {
    if (!draft) return;
    usePdfEditorStore.getState().updateDocumentOps({ bates: draft });
    onClose();
  };
  const remove = () => {
    usePdfEditorStore.getState().updateDocumentOps({ bates: null });
    onClose();
  };
  const positionLabels: Record<BatesSpec["position"], string> = {
    "top-left": labels.positions.topLeft,
    "top-center": labels.positions.topCenter,
    "top-right": labels.positions.topRight,
    "bottom-left": labels.positions.bottomLeft,
    "bottom-center": labels.positions.bottomCenter,
    "bottom-right": labels.positions.bottomRight,
  };
  const textInput = (field: "prefix" | "suffix", label: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <input
        type="text"
        data-testid={`pe-bates-${field}`}
        value={spec[field]}
        maxLength={50}
        onChange={(event) => setSpec((s) => ({ ...s, [field]: event.target.value }))}
        className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
      />
    </label>
  );

  return (
    <PageMarkDialog
      testId="pe-bates-dialog"
      title={labels.bates}
      icon={Hash}
      applyDisabled={!draft}
      onApply={apply}
      onRemove={existing ? remove : undefined}
      removeLabel={labels.removeBates}
      onClose={onClose}
    >
      <div className="flex gap-2">
        {textInput("prefix", labels.prefix)}
        {textInput("suffix", labels.suffix)}
      </div>
      <NumberSlider
        id="pe-bates-start"
        label={labels.start}
        value={spec.start}
        min={0}
        max={999_999_999}
        clampInput
        onChange={(start) => setSpec((s) => ({ ...s, start: Math.round(start) }))}
      />
      <NumberSlider
        id="pe-bates-digits"
        label={labels.digits}
        value={spec.digits}
        min={1}
        max={12}
        onChange={(digits) => setSpec((s) => ({ ...s, digits: Math.round(digits) }))}
      />
      <p data-testid="pe-bates-sample" className="text-xs text-muted-foreground">
        {batesLabel(spec, 0)}
      </p>
      <Section title={labels.position}>
        <select
          data-testid="pe-bates-position"
          aria-label={labels.position}
          value={spec.position}
          onChange={(event) =>
            setSpec((s) => ({ ...s, position: event.target.value as BatesSpec["position"] }))
          }
          className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
        >
          {POSITIONS.map((position) => (
            <option key={position} value={position}>
              {positionLabels[position]}
            </option>
          ))}
        </select>
      </Section>
      <TextStyleFields
        idPrefix="pe-bates"
        value={spec}
        onChange={(patch) => setSpec((s) => ({ ...s, ...patch }))}
      />
      <NumberSlider
        id="pe-bates-margin"
        label={labels.margin}
        value={spec.margin}
        min={0}
        max={200}
        unit="pt"
        onChange={(margin) => setSpec((s) => ({ ...s, margin }))}
      />
      <PageRangeFields idPrefix="pe-bates-range" state={range} onChange={setRange} total={total} />
      <p className="text-xs text-muted-foreground">{labels.previewNote}</p>
    </PageMarkDialog>
  );
}

export function BatesDialog() {
  const open = usePageMarksStore((s) => s.open === "bates");
  const close = usePageMarksStore((s) => s.closeDialog);
  return open ? <BatesBody onClose={close} /> : null;
}
