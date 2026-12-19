import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function CsvJsonSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["csv-json"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("csv-json");

  const [pretty, setPretty] = useState(true);
  const [typed, setTyped] = useState(false);

  const presetSettings = useMemo(() => ({ pretty, typed }), [pretty, typed]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.pretty != null) setPretty(Boolean(next.pretty));
    if (next.typed != null) setTyped(Boolean(next.typed));
  }, []);
  useToolPresetBridge("csv-json", presetSettings, applyPreset);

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
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={pretty}
          onChange={(e) => setPretty(e.target.checked)}
          className="rounded"
        />
        {s.pretty}
      </label>

      <div>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            data-testid="csv-json-typed"
            checked={typed}
            onChange={(e) => setTyped(e.target.checked)}
            className="rounded"
          />
          {s.typed}
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">{s.typedHint}</p>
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
        <button
          type="button"
          data-testid="csv-json-submit"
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
