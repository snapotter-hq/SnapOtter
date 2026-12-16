import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type EpubFormat = "pdf" | "docx" | "html" | "md";

export function EpubConvertSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["epub-convert"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("epub-convert");

  const [outFormat, setOutFormat] = useState<EpubFormat>("html");

  const presetSettings = useMemo(() => ({ format: outFormat }), [outFormat]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.format === "string") setOutFormat(next.format as EpubFormat);
  }, []);
  useToolPresetBridge("epub-convert", presetSettings, applyPreset);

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
      <div>
        <label htmlFor="ec-format" className="text-xs text-muted-foreground">
          {s.format}
        </label>
        <select
          id="ec-format"
          value={outFormat}
          onChange={(e) => setOutFormat(e.target.value as EpubFormat)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
          <option value="html">HTML</option>
          <option value="md">Markdown</option>
        </select>
      </div>

      <p className="text-[10px] text-muted-foreground">{s.hint}</p>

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
          data-testid="epub-convert-submit"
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

export interface EpubConvertControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function EpubConvertControls({ settings: initial, onChange }: EpubConvertControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["epub-convert"];
  const [outFormat, setOutFormat] = useState<EpubFormat>("pdf");

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.format != null) setOutFormat(initial.format as EpubFormat);
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ format: outFormat });
  }, [outFormat]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="ecc-format" className="text-xs text-muted-foreground">
          {s.format}
        </label>
        <select
          id="ecc-format"
          value={outFormat}
          onChange={(e) => setOutFormat(e.target.value as EpubFormat)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
          <option value="html">HTML</option>
          <option value="md">Markdown</option>
        </select>
      </div>
    </div>
  );
}
