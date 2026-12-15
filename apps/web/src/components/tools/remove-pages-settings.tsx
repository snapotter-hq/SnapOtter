import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function RemovePagesSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["remove-pages"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("remove-pages");

  const [pages, setPages] = useState("");

  const presetSettings = useMemo(() => ({ pages }), [pages]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.pages === "string") setPages(next.pages);
  }, []);
  useToolPresetBridge("remove-pages", presetSettings, applyPreset);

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
        <label htmlFor="rp-pages" className="text-xs text-muted-foreground">
          {s.pages}
        </label>
        <input
          id="rp-pages"
          type="text"
          value={pages}
          placeholder="2,4-6"
          onChange={(e) => setPages(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">{s.pagesHint}</p>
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
          data-testid="remove-pages-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing || !pages.trim()}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

export interface RemovePagesControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function RemovePagesControls({ settings: initial, onChange }: RemovePagesControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["remove-pages"];
  const [pages, setPages] = useState("");

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.pages != null) setPages(String(initial.pages));
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ pages });
  }, [pages]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="rpc-pages" className="text-xs text-muted-foreground">
          {s.pages}
        </label>
        <input
          id="rpc-pages"
          type="text"
          value={pages}
          onChange={(e) => setPages(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">{s.pagesHint}</p>
      </div>
    </div>
  );
}
