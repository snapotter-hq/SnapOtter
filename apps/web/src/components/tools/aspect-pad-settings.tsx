import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Target = "16:9" | "9:16" | "1:1" | "4:5" | "4:3" | "3:4" | "custom";
type Fill = "pad" | "blur" | "crop";

interface AspectPadDraft {
  target: Target;
  ratioW: number | "";
  ratioH: number | "";
  fill: Fill;
  color: string;
  blur: number;
}

/** Only send the fields the selected fill and ratio actually use. */
function toSettings(draft: AspectPadDraft): Record<string, unknown> {
  const settings: Record<string, unknown> = {
    target: draft.target,
    fill: draft.fill,
  };
  if (draft.target === "custom") {
    settings.ratioW = draft.ratioW === "" ? 1 : draft.ratioW;
    settings.ratioH = draft.ratioH === "" ? 1 : draft.ratioH;
  }
  if (draft.fill === "pad") settings.color = draft.color;
  if (draft.fill === "blur") settings.blur = draft.blur;
  return settings;
}

const DEFAULT_DRAFT: AspectPadDraft = {
  target: "9:16",
  ratioW: 1,
  ratioH: 1,
  fill: "pad",
  color: "#000000",
  blur: 20,
};

function RatioInputs({
  draft,
  onChange,
  idPrefix,
}: {
  draft: AspectPadDraft;
  onChange: (next: Partial<AspectPadDraft>) => void;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const s = t.toolSettings["aspect-pad"];
  return (
    <div className="grid grid-cols-2 gap-2">
      <div>
        <label htmlFor={`${idPrefix}-ratio-w`} className="text-xs text-muted-foreground">
          {s.ratioW}
        </label>
        <input
          id={`${idPrefix}-ratio-w`}
          type="number"
          min={1}
          max={100}
          value={draft.ratioW}
          onChange={(e) =>
            onChange({ ratioW: e.target.value === "" ? "" : Number(e.target.value) })
          }
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-ratio-h`} className="text-xs text-muted-foreground">
          {s.ratioH}
        </label>
        <input
          id={`${idPrefix}-ratio-h`}
          type="number"
          min={1}
          max={100}
          value={draft.ratioH}
          onChange={(e) =>
            onChange({ ratioH: e.target.value === "" ? "" : Number(e.target.value) })
          }
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>
    </div>
  );
}

function TargetSelect({
  draft,
  onChange,
  idPrefix,
}: {
  draft: AspectPadDraft;
  onChange: (next: Partial<AspectPadDraft>) => void;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const s = t.toolSettings["aspect-pad"];
  return (
    <div>
      <label htmlFor={`${idPrefix}-target`} className="text-xs text-muted-foreground">
        {s.target}
      </label>
      <select
        id={`${idPrefix}-target`}
        value={draft.target}
        onChange={(e) => onChange({ target: e.target.value as Target })}
        className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
      >
        <option value="9:16">{s.presetReels}</option>
        <option value="4:5">{s.presetFeed}</option>
        <option value="1:1">{s.presetSquare}</option>
        <option value="16:9">{s.presetYoutube}</option>
        <option value="4:3">4:3</option>
        <option value="3:4">3:4</option>
        <option value="custom">{s.custom}</option>
      </select>
    </div>
  );
}

function FillSelect({
  draft,
  onChange,
  idPrefix,
}: {
  draft: AspectPadDraft;
  onChange: (next: Partial<AspectPadDraft>) => void;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const s = t.toolSettings["aspect-pad"];
  return (
    <div>
      <label htmlFor={`${idPrefix}-fill`} className="text-xs text-muted-foreground">
        {s.fill}
      </label>
      <select
        id={`${idPrefix}-fill`}
        value={draft.fill}
        onChange={(e) => onChange({ fill: e.target.value as Fill })}
        className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
      >
        <option value="pad">{s.fillPad}</option>
        <option value="blur">{s.fillBlur}</option>
        <option value="crop">{s.fillCrop}</option>
      </select>
    </div>
  );
}

export function AspectPadSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["aspect-pad"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("aspect-pad");

  const [draft, setDraft] = useState<AspectPadDraft>(DEFAULT_DRAFT);
  const update = (next: Partial<AspectPadDraft>) => setDraft((prev) => ({ ...prev, ...next }));

  const presetSettings = useMemo(() => toSettings(draft), [draft]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    setDraft((prev) => ({
      ...prev,
      ...(typeof next.target === "string" ? { target: next.target as Target } : {}),
      ...(next.ratioW != null ? { ratioW: Number(next.ratioW) } : {}),
      ...(next.ratioH != null ? { ratioH: Number(next.ratioH) } : {}),
      ...(typeof next.fill === "string" ? { fill: next.fill as Fill } : {}),
      ...(typeof next.color === "string" ? { color: next.color } : {}),
      ...(next.blur != null ? { blur: Number(next.blur) } : {}),
    }));
  }, []);
  useToolPresetBridge("aspect-pad", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <TargetSelect draft={draft} onChange={update} idPrefix="ap" />
      {draft.target === "custom" && <RatioInputs draft={draft} onChange={update} idPrefix="ap" />}
      <FillSelect draft={draft} onChange={update} idPrefix="ap" />

      {draft.fill === "pad" && (
        <div>
          <label htmlFor="ap-color" className="text-xs text-muted-foreground">
            {s.color}
          </label>
          <input
            id="ap-color"
            type="text"
            maxLength={7}
            placeholder="#RRGGBB"
            value={draft.color}
            onChange={(e) => update({ color: e.target.value })}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          />
          <p className="text-[10px] text-muted-foreground mt-0.5">{s.colorHint}</p>
        </div>
      )}

      {draft.fill === "blur" && (
        <div>
          <label htmlFor="ap-blur" className="text-xs text-muted-foreground">
            {s.blur}
          </label>
          <input
            id="ap-blur"
            type="number"
            min={2}
            max={50}
            value={draft.blur}
            onChange={(e) => update({ blur: Number(e.target.value) })}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          />
        </div>
      )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={s.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="aspect-pad-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

export interface AspectPadControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function AspectPadControls({ settings: initial, onChange }: AspectPadControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["aspect-pad"];
  const [draft, setDraft] = useState<AspectPadDraft>(DEFAULT_DRAFT);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    setDraft((prev) => ({
      ...prev,
      ...(initial.target != null ? { target: initial.target as Target } : {}),
      ...(initial.ratioW != null ? { ratioW: Number(initial.ratioW) } : {}),
      ...(initial.ratioH != null ? { ratioH: Number(initial.ratioH) } : {}),
      ...(initial.fill != null ? { fill: initial.fill as Fill } : {}),
      ...(initial.color != null ? { color: String(initial.color) } : {}),
      ...(initial.blur != null ? { blur: Number(initial.blur) } : {}),
    }));
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.(toSettings(draft));
  }, [draft]);

  const update = (next: Partial<AspectPadDraft>) => setDraft((prev) => ({ ...prev, ...next }));

  return (
    <div className="space-y-4">
      <TargetSelect draft={draft} onChange={update} idPrefix="app" />
      {draft.target === "custom" && <RatioInputs draft={draft} onChange={update} idPrefix="app" />}
      <FillSelect draft={draft} onChange={update} idPrefix="app" />

      {draft.fill === "pad" && (
        <div>
          <label htmlFor="app-color" className="text-xs text-muted-foreground">
            {s.color}
          </label>
          <input
            id="app-color"
            type="color"
            value={draft.color}
            onChange={(e) => update({ color: e.target.value })}
            className="w-full mt-0.5 h-8 rounded border border-border bg-background"
          />
        </div>
      )}

      {draft.fill === "blur" && (
        <div>
          <label htmlFor="app-blur" className="text-xs text-muted-foreground">
            {s.blur}
          </label>
          <input
            id="app-blur"
            type="number"
            min={2}
            max={50}
            value={draft.blur}
            onChange={(e) => update({ blur: Number(e.target.value) })}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          />
        </div>
      )}
    </div>
  );
}
