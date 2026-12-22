import { Droplets } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { uploadEditorAsset } from "@/lib/pdf-editor/assets";
import type { WatermarkSpec } from "@/lib/pdf-editor/page-marks";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { decodeImage, IMAGE_ACCEPT, uploadableImage } from "./image-insert";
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
import { OpacityField, Section } from "./properties/controls";

function initialSpec(): WatermarkSpec {
  return (
    usePdfEditorStore.getState().doc.document.watermark ?? {
      kind: "text",
      text: "",
      font: { ...DEFAULT_MARK_FONT, bold: true },
      size: 64,
      color: "#808080",
      opacity: 0.25,
      rotation: 45,
      position: "center",
      layer: "over",
      pages: "all",
    }
  );
}

function Choice<T extends string>({
  label,
  testId,
  value,
  options,
  onChange,
}: {
  label: string;
  testId: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <Section title={label}>
      <fieldset
        aria-label={label}
        className="min-w-0 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            data-testid={`${testId}-${option.value}`}
            onClick={() => onChange(option.value)}
            className={cn(
              "rounded-md px-2 py-1.5 text-sm",
              value === option.value
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </fieldset>
    </Section>
  );
}

function WatermarkBody({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.pageMarks;
  const total = useOutputPageCount();
  const existing = usePdfEditorStore((s) => s.doc.document.watermark);
  const [spec, setSpec] = useState<WatermarkSpec>(initialSpec);
  const [range, setRange] = useState<RangeState>(() => rangeStateOf(spec.pages, total));
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pages = rangeOf(range, total);
  const ready = spec.kind === "text" ? spec.text.trim() !== "" : Boolean(spec.assetId);
  const draft: WatermarkSpec | null = pages ? { ...spec, pages } : null;

  useEffect(() => {
    usePageMarksStore.getState().setDraft("watermark", draft);
  });
  useEffect(() => () => usePageMarksStore.getState().setDraft("watermark", null), []);

  const pickImage = async (file: File) => {
    const session = usePdfEditorStore.getState().session;
    if (!session) return;
    setUploading(true);
    try {
      const img = await decodeImage(file);
      const upload = await uploadableImage(file, img, {
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
      const { assetId } = await uploadEditorAsset(session.id, upload, "image");
      setSpec((s) => ({ ...s, assetId }));
    } catch {
      toast.error(labels.imageUnreadable, { id: "pdf-editor-watermark-image" });
    } finally {
      setUploading(false);
    }
  };

  const apply = () => {
    if (!draft || !ready) return;
    const value: WatermarkSpec =
      draft.kind === "text" ? { ...draft, assetId: undefined } : { ...draft, text: "" };
    usePdfEditorStore.getState().updateDocumentOps({ watermark: value });
    onClose();
  };
  const remove = () => {
    usePdfEditorStore.getState().updateDocumentOps({ watermark: null });
    onClose();
  };

  return (
    <PageMarkDialog
      testId="pe-wm-dialog"
      title={labels.watermark}
      icon={Droplets}
      applyDisabled={!draft || !ready || uploading}
      onApply={apply}
      onRemove={existing ? remove : undefined}
      removeLabel={labels.removeWatermark}
      onClose={onClose}
    >
      <Choice
        label={labels.kind}
        testId="pe-wm-kind"
        value={spec.kind}
        options={[
          { value: "text", label: labels.kindText },
          { value: "image", label: labels.kindImage },
        ]}
        onChange={(kind) => setSpec((s) => ({ ...s, kind }))}
      />
      {spec.kind === "text" ? (
        <>
          <Section title={labels.text}>
            <input
              type="text"
              data-testid="pe-wm-text"
              aria-label={labels.text}
              value={spec.text}
              maxLength={500}
              placeholder={labels.textPlaceholder}
              onChange={(event) => setSpec((s) => ({ ...s, text: event.target.value }))}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
            />
            {!ready && <p className="text-xs text-muted-foreground">{labels.textNeeded}</p>}
          </Section>
          <TextStyleFields
            idPrefix="pe-wm"
            value={spec}
            onChange={(patch) => setSpec((s) => ({ ...s, ...patch }))}
          />
        </>
      ) : (
        <Section title={labels.image}>
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_ACCEPT}
            hidden
            tabIndex={-1}
            data-testid="pe-wm-image-input"
            aria-label={labels.chooseImage}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void pickImage(file);
            }}
          />
          <button
            type="button"
            data-testid="pe-wm-image-choose"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-60"
          >
            {spec.assetId ? labels.changeImage : labels.chooseImage}
          </button>
          {!ready && !uploading && (
            <p className="text-xs text-muted-foreground">{labels.imageNeeded}</p>
          )}
        </Section>
      )}
      <OpacityField
        id="pe-wm-opacity"
        value={spec.opacity}
        onChange={(opacity) => setSpec((s) => ({ ...s, opacity }))}
      />
      <NumberSlider
        id="pe-wm-rotation"
        label={labels.rotation}
        value={spec.rotation}
        min={-360}
        max={360}
        unit="°"
        onChange={(rotation) => setSpec((s) => ({ ...s, rotation }))}
      />
      <Choice
        label={labels.layout}
        testId="pe-wm-layout"
        value={spec.position}
        options={[
          { value: "center", label: labels.layoutCenter },
          { value: "tile", label: labels.layoutTile },
        ]}
        onChange={(position) => setSpec((s) => ({ ...s, position }))}
      />
      <Choice
        label={labels.layer}
        testId="pe-wm-layer"
        value={spec.layer}
        options={[
          { value: "over", label: labels.layerOver },
          { value: "under", label: labels.layerUnder },
        ]}
        onChange={(layer) => setSpec((s) => ({ ...s, layer }))}
      />
      <PageRangeFields idPrefix="pe-wm-range" state={range} onChange={setRange} total={total} />
      <p className="text-xs text-muted-foreground">{labels.previewNote}</p>
    </PageMarkDialog>
  );
}

export function WatermarkDialog() {
  const open = usePageMarksStore((s) => s.open === "watermark");
  const close = usePageMarksStore((s) => s.closeDialog);
  return open ? <WatermarkBody onClose={close} /> : null;
}
