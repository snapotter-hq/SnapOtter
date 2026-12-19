import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function ExtractPagesSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["extract-pages"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("extract-pages");

  const [range, setRange] = useState("");

  const presetSettings = useMemo(() => ({ range }), [range]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.range === "string") setRange(next.range);
  }, []);
  useToolPresetBridge("extract-pages", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const disabledReason = hasFile && !range.trim() ? t.toolSubmit.enterPageRange : undefined;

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
      <div>
        <label htmlFor="ep-range" className="text-xs text-muted-foreground">
          {s.range}
        </label>
        <input
          id="ep-range"
          type="text"
          value={range}
          placeholder="1-3"
          onChange={(e) => setRange(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">{s.rangeHint}</p>
      </div>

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
        <ToolSubmitButton
          type="button"
          disabled={!hasFile || processing || !range.trim()}
          disabledReason={disabledReason}
          processing={processing}
          testId="extract-pages-submit"
          onClick={handleProcess}
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </ToolSubmitButton>
      )}
    </div>
  );
}

export interface ExtractPagesControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function ExtractPagesControls({ settings: initial, onChange }: ExtractPagesControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["extract-pages"];
  const [range, setRange] = useState("");

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.range != null) setRange(String(initial.range));
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ range });
  }, [range]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="epc-range" className="text-xs text-muted-foreground">
          {s.range}
        </label>
        <input
          id="epc-range"
          type="text"
          value={range}
          onChange={(e) => setRange(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">{s.rangeHint}</p>
      </div>
    </div>
  );
}
